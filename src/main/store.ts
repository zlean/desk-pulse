import { EventEmitter } from 'events'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type {
  AppSettings,
  CallbackDelivery,
  CallbackEchoRecord,
  CreateNoteInput,
  CreateNotificationInput,
  CreateTodoInput,
  CustomModelEntry,
  CustomPetBlueprint,
  NoteItem,
  NotificationInteraction,
  NotificationItem,
  NotificationResponsePayload,
  OverlayPosition,
  RespondNotificationInput,
  ScriptRunRecord,
  TodoItem,
  TodoRepeat,
  TodoScriptConfig,
  UpdateNoteInput,
  UpdateTodoInput
} from '@shared/types'
import { DEFAULT_AI_CONFIG, DEFAULT_SETTINGS } from '@shared/constants'
import {
  computeInitialScheduleDate,
  computeNextScheduleDate,
  normalizeCronExpression
} from '@shared/schedule'

interface PersistedData {
  settings: AppSettings
  notifications: NotificationItem[]
  todos: TodoItem[]
  notes: NoteItem[]
  scriptRuns: ScriptRunRecord[]
  customModels: CustomModelEntry[]
  customBlueprints: CustomPetBlueprint[]
  channelCursors?: Record<string, string>
  seeded?: boolean
}

const MAX_NOTIFICATIONS = 200
const MAX_SCRIPT_RUNS = 100
const MAX_ECHOES = 40

function normalizeScriptConfig(raw?: TodoScriptConfig | null): TodoScriptConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const mode = raw.mode === 'inline' ? 'inline' : 'file'
  const triggerMode =
    raw.triggerMode === 'run_then_notify' || raw.triggerMode === 'script_only'
      ? raw.triggerMode
      : 'notify_and_run'
  const timeoutSeconds =
    typeof raw.timeoutSeconds === 'number' && Number.isFinite(raw.timeoutSeconds) && raw.timeoutSeconds > 0
      ? Math.min(Math.max(Math.round(raw.timeoutSeconds), 5), 3600)
      : undefined
  const env =
    raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)
      ? Object.fromEntries(
          Object.entries(raw.env)
            .filter(([k, v]) => k.trim() && typeof v === 'string')
            .map(([k, v]) => [k.trim(), v])
        )
      : undefined

  return {
    enabled: Boolean(raw.enabled),
    mode,
    scriptPath: raw.scriptPath?.trim() || undefined,
    inlineCode: raw.inlineCode ?? undefined,
    args: raw.args?.trim() || undefined,
    cwd: raw.cwd?.trim() || undefined,
    pythonPath: raw.pythonPath?.trim() || undefined,
    env: env && Object.keys(env).length > 0 ? env : undefined,
    timeoutSeconds,
    triggerMode,
    notifyOnFailure: raw.notifyOnFailure !== false,
    notifyOnComplete: Boolean(raw.notifyOnComplete)
  }
}

function inferInteraction(raw?: Partial<NotificationInteraction>): NotificationInteraction {
  const actions = raw?.actions?.filter((a) => a && a.id && a.label)
  const hasActions = Boolean(actions && actions.length > 0)
  const hasInput = Boolean(raw?.inputPlaceholder || raw?.inputRequired)

  let type = raw?.type
  if (!type) {
    if (hasActions && hasInput) type = 'actions_with_input'
    else if (hasActions) type = 'single_select'
    else if (hasInput) type = 'text_input'
    else type = 'confirm'
  }
  // Prevent un-submittable dead-end when caller specifies actions_with_input without any actions
  if (type === 'actions_with_input' && !hasActions) {
    type = 'text_input'
  }

  return {
    type,
    actions:
      actions && actions.length > 0
        ? actions
        : type === 'confirm'
          ? [{ id: 'ack', label: '知道了', style: 'primary' }]
          : undefined,
    inputPlaceholder: raw?.inputPlaceholder,
    inputRequired: raw?.inputRequired ?? false,
    defaultText: raw?.defaultText,
    submitLabel: raw?.submitLabel
  }
}

export function computeNextRepeatDate(
  baseIso: string,
  repeat: TodoRepeat,
  repeatIntervalMinutes?: number,
  cronExpression?: string
): string | undefined {
  return computeNextScheduleDate(baseIso, { repeat, repeatIntervalMinutes, cronExpression })
}

export class DeskPulseStore extends EventEmitter {
  private readonly dataDir: string
  private readonly statePath: string
  private readonly backupPath: string
  private readonly modelsDir: string
  private data: PersistedData
  private callbackEchoes: CallbackEchoRecord[] = []

  constructor(dataDir: string) {
    super()
    this.dataDir = dataDir
    this.statePath = path.join(dataDir, 'deskpulse-state.json')
    this.backupPath = path.join(dataDir, 'deskpulse-state.bak.json')
    this.modelsDir = path.join(dataDir, 'models')
    fs.mkdirSync(this.dataDir, { recursive: true })
    fs.mkdirSync(this.modelsDir, { recursive: true })
    this.data = this.load()
  }

  getDataDir(): string {
    return this.dataDir
  }

  private hydratePersistedData(parsed: Partial<PersistedData>): PersistedData {
    const rawSettings = (parsed.settings ?? {}) as Partial<AppSettings> & { hub?: unknown }
    const { hub: _legacyHub, ...cleanRest } = rawSettings
    const deviceId =
      typeof cleanRest.deviceId === 'string' && cleanRest.deviceId.trim()
        ? cleanRest.deviceId.trim()
        : `dp-${crypto.randomUUID().slice(0, 12)}`
    const remoteChannels = Array.isArray(cleanRest.remoteChannels)
      ? cleanRest.remoteChannels
          .filter((c) => c && typeof c.streamUrl === 'string')
          .map((c) => ({
            id: c.id?.trim() || `ch-${crypto.randomUUID().slice(0, 8)}`,
            name: c.name?.trim() || '远端推送源',
            enabled: c.enabled !== false,
            streamUrl: c.streamUrl.trim(),
            subscriber: c.subscriber?.trim() || '',
            topics: Array.isArray(c.topics)
              ? c.topics.map((t) => String(t).trim()).filter(Boolean)
              : [],
            authToken: c.authToken?.trim() || '',
            headers:
              c.headers && typeof c.headers === 'object' && !Array.isArray(c.headers)
                ? Object.fromEntries(
                    Object.entries(c.headers)
                      .filter(([k, v]) => k.trim() && typeof v === 'string')
                      .map(([k, v]) => [k.trim(), v.trim()])
                  )
                : undefined
          }))
      : []
    const channelCursors =
      parsed.channelCursors &&
      typeof parsed.channelCursors === 'object' &&
      !Array.isArray(parsed.channelCursors)
        ? Object.fromEntries(
            Object.entries(parsed.channelCursors)
              .filter(([k, v]) => k.trim() && (typeof v === 'string' || typeof v === 'number'))
              .map(([k, v]) => [k, String(v)])
          )
        : {}

    return {
      settings: {
        ...DEFAULT_SETTINGS,
        ...cleanRest,
        ai: {
          ...DEFAULT_AI_CONFIG,
          ...(cleanRest.ai ?? {})
        },
        dnd: {
          enabled: Boolean(cleanRest.dnd?.enabled),
          until: typeof cleanRest.dnd?.until === 'string' ? cleanRest.dnd.until : undefined,
          allowUrgent: cleanRest.dnd?.allowUrgent !== false
        },
        deviceId,
        remoteChannels
      },
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      todos: Array.isArray(parsed.todos) ? parsed.todos : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      scriptRuns: Array.isArray(parsed.scriptRuns)
        ? parsed.scriptRuns.slice(0, MAX_SCRIPT_RUNS).map((r) =>
            r.status === 'running'
              ? {
                  ...r,
                  status: 'cancelled' as const,
                  finishedAt: r.finishedAt || new Date().toISOString(),
                  error: r.error || '应用已重启，上次脚本运行中断'
                }
              : r
          )
        : [],
      customModels: Array.isArray(parsed.customModels) ? parsed.customModels : [],
      customBlueprints: Array.isArray(parsed.customBlueprints) ? parsed.customBlueprints : [],
      channelCursors,
      seeded: parsed.seeded ?? true
    }
  }

  private load(): PersistedData {
    if (fs.existsSync(this.statePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf-8')) as Partial<PersistedData>
        return this.hydratePersistedData(parsed)
      } catch (error) {
        console.error('[DeskPulseStore] State file corrupted, quarantining before recovery:', error)
        try {
          const corruptPath = path.join(
            this.dataDir,
            `deskpulse-state.corrupt.${Date.now()}.json`
          )
          fs.copyFileSync(this.statePath, corruptPath)
        } catch (quarantineErr) {
          console.error('[DeskPulseStore] Failed to quarantine corrupt state file:', quarantineErr)
        }
        // Attempt automatic recovery from rotating backup
        if (fs.existsSync(this.backupPath)) {
          try {
            const backupParsed = JSON.parse(
              fs.readFileSync(this.backupPath, 'utf-8')
            ) as Partial<PersistedData>
            const recovered = this.hydratePersistedData(backupParsed)
            this.saveData(recovered)
            console.warn('[DeskPulseStore] Recovered user state from backup file.')
            return recovered
          } catch (backupErr) {
            console.error('[DeskPulseStore] Backup state also unreadable:', backupErr)
          }
        }
      }
    } else if (fs.existsSync(this.backupPath)) {
      try {
        const backupParsed = JSON.parse(
          fs.readFileSync(this.backupPath, 'utf-8')
        ) as Partial<PersistedData>
        const recovered = this.hydratePersistedData(backupParsed)
        this.saveData(recovered)
        return recovered
      } catch {
        // fall through to fresh defaults
      }
    }

    const now = new Date()
    const inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000)
    const tomorrowMorning = new Date(now)
    tomorrowMorning.setDate(tomorrowMorning.getDate() + 1)
    tomorrowMorning.setHours(9, 30, 0, 0)

    const initial: PersistedData = {
      settings: {
        ...DEFAULT_SETTINGS,
        gatewayToken: this.createToken(),
        deviceId: `dp-${crypto.randomUUID().slice(0, 12)}`,
        remoteChannels: []
      },
      notifications: [],
      todos: [
        {
          id: crypto.randomUUID(),
          title: '在「接入与调试台」试发一条带回调的强提醒气泡',
          notes: '支持单选审批、多选、文本回复以及 Webhook 回调验证。',
          dueAt: inTwoHours.toISOString(),
          remindAt: inTwoHours.toISOString(),
          priority: 'medium',
          repeat: 'none',
          completed: false,
          tags: ['入门'],
          createdAt: now.toISOString(),
          updatedAt: now.toISOString()
        },
        {
          id: crypto.randomUUID(),
          title: '将 DeskPulse MCP 接入 Claude / Codex / T3 Code',
          notes: '复制 MCP 配置 JSON，让 AI Agent 需要你拍板时直接用桌面萌宠弹窗提问。',
          dueAt: tomorrowMorning.toISOString(),
          remindAt: tomorrowMorning.toISOString(),
          priority: 'high',
          repeat: 'none',
          completed: false,
          tags: ['集成'],
          createdAt: now.toISOString(),
          updatedAt: now.toISOString()
        }
      ],
      notes: [
        {
          id: crypto.randomUUID(),
          title: '快捷语音与自然语言录入小贴士',
          content:
            '随时按下全局快捷键 Alt+Shift+P（或点击萌宠下方的麦克风图标），直接说话或打字，例如：“明天上午 10 点提醒我同步上线清单，顺便记一下产品评审结论”，DeskPulse 会自动拆分为待办强提醒和日常随手记。',
          category: 'idea',
          tags: ['效率', 'AI助手'],
          pinned: true,
          source: 'manual',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString()
        }
      ],
      customModels: [],
      customBlueprints: [],
      scriptRuns: [],
      seeded: true
    }

    this.saveData(initial)
    return initial
  }

  private save(): void {
    this.saveData(this.data)
    this.emit('change')
  }

  private saveData(payload: PersistedData): void {
    try {
      const serialized = JSON.stringify(payload, null, 2)
      const tmpPath = `${this.statePath}.tmp`
      fs.writeFileSync(tmpPath, serialized, 'utf-8')
      // Keep a rotating backup of the last known-good state before atomic swap
      if (fs.existsSync(this.statePath)) {
        try {
          fs.copyFileSync(this.statePath, this.backupPath)
        } catch {
          // non-fatal backup failure
        }
      }
      fs.renameSync(tmpPath, this.statePath)
    } catch (error) {
      console.error('[DeskPulseStore] Failed to persist state:', error)
    }
  }

  getChannelCursor(channelId: string): string | undefined {
    return this.data.channelCursors?.[channelId]
  }

  setChannelCursor(channelId: string, cursor: string): void {
    if (!this.data.channelCursors) this.data.channelCursors = {}
    if (this.data.channelCursors[channelId] === cursor) return
    this.data.channelCursors[channelId] = cursor
    this.saveData(this.data)
  }

  deleteChannelCursor(channelId: string): void {
    if (this.data.channelCursors && channelId in this.data.channelCursors) {
      delete this.data.channelCursors[channelId]
      this.saveData(this.data)
    }
  }

  private createToken(): string {
    return `dp_${crypto.randomBytes(18).toString('hex')}`
  }

  getSettings(): AppSettings {
    return {
      ...this.data.settings,
      ai: { ...DEFAULT_AI_CONFIG, ...(this.data.settings.ai ?? {}) },
      dnd: {
        enabled: Boolean(this.data.settings.dnd?.enabled),
        until: this.data.settings.dnd?.until,
        allowUrgent: this.data.settings.dnd?.allowUrgent !== false
      }
    }
  }

  isDndActive(urgency?: NotificationItem['urgency'], nowMs = Date.now()): boolean {
    const dnd = this.data.settings.dnd
    if (!dnd?.enabled) return false
    if (dnd.until) {
      const untilMs = new Date(dnd.until).getTime()
      if (!Number.isNaN(untilMs) && untilMs <= nowMs) {
        return false
      }
    }
    if (urgency === 'urgent' && dnd.allowUrgent !== false) {
      return false
    }
    return true
  }

  expireDndIfNeeded(nowMs = Date.now()): boolean {
    const dnd = this.data.settings.dnd
    if (!dnd?.enabled || !dnd.until) return false
    const untilMs = new Date(dnd.until).getTime()
    if (!Number.isNaN(untilMs) && untilMs <= nowMs) {
      this.data.settings = {
        ...this.data.settings,
        dnd: { ...dnd, enabled: false, until: undefined }
      }
      this.save()
      return true
    }
    return false
  }

  exportBackupPayload(): Record<string, unknown> {
    return {
      format: 'deskpulse-backup-v1',
      exportedAt: new Date().toISOString(),
      todos: this.data.todos,
      notes: this.data.notes,
      customBlueprints: this.data.customBlueprints,
      settings: {
        ...this.getSettings(),
        ai: { ...this.getSettings().ai, llmApiKey: '' },
        gatewayToken: ''
      }
    }
  }

  importBackupPayload(raw: unknown): { todos: number; notes: number; blueprints: number } {
    if (!raw || typeof raw !== 'object') {
      throw new Error('备份文件格式无效')
    }
    const obj = raw as Record<string, unknown>
    let todosAdded = 0
    let notesAdded = 0
    let blueprintsAdded = 0

    if (Array.isArray(obj.todos)) {
      const existingIds = new Set(this.data.todos.map((t) => t.id))
      for (const item of obj.todos) {
        if (item && typeof item === 'object' && typeof (item as TodoItem).title === 'string') {
          const t = item as TodoItem
          const id = t.id && !existingIds.has(t.id) ? t.id : crypto.randomUUID()
          existingIds.add(id)
          this.data.todos.push({ ...t, id })
          todosAdded++
        }
      }
    }
    if (Array.isArray(obj.notes)) {
      const existingIds = new Set(this.data.notes.map((n) => n.id))
      for (const item of obj.notes) {
        if (item && typeof item === 'object' && typeof (item as NoteItem).content === 'string') {
          const n = item as NoteItem
          const id = n.id && !existingIds.has(n.id) ? n.id : crypto.randomUUID()
          existingIds.add(id)
          this.data.notes.push({ ...n, id })
          notesAdded++
        }
      }
    }
    if (Array.isArray(obj.customBlueprints)) {
      const existingIds = new Set(this.data.customBlueprints.map((b) => b.id))
      for (const item of obj.customBlueprints) {
        if (item && typeof item === 'object' && typeof (item as CustomPetBlueprint).name === 'string') {
          const b = item as CustomPetBlueprint
          const id = b.id && !existingIds.has(b.id) ? b.id : crypto.randomUUID()
          existingIds.add(id)
          this.data.customBlueprints.push({ ...b, id })
          blueprintsAdded++
        }
      }
    }
    this.save()
    return { todos: todosAdded, notes: notesAdded, blueprints: blueprintsAdded }
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const nextAi = patch.ai
      ? { ...DEFAULT_AI_CONFIG, ...(this.data.settings.ai ?? {}), ...patch.ai }
      : { ...DEFAULT_AI_CONFIG, ...(this.data.settings.ai ?? {}) }
    const nextDeviceId =
      patch.deviceId?.trim() ||
      this.data.settings.deviceId?.trim() ||
      `dp-${crypto.randomUUID().slice(0, 12)}`
    const nextChannels = Array.isArray(patch.remoteChannels)
      ? patch.remoteChannels.map((c) => ({
          id: c.id?.trim() || `ch-${crypto.randomUUID().slice(0, 8)}`,
          name: c.name?.trim() || '远端推送源',
          enabled: c.enabled !== false,
          streamUrl: String(c.streamUrl || '').trim(),
          subscriber: c.subscriber?.trim() || '',
          topics: Array.isArray(c.topics)
            ? c.topics.map((t) => String(t).trim()).filter(Boolean)
            : [],
          authToken: c.authToken?.trim() || '',
          headers:
            c.headers && typeof c.headers === 'object' && !Array.isArray(c.headers)
              ? Object.fromEntries(
                  Object.entries(c.headers)
                    .filter(([k, v]) => k.trim() && typeof v === 'string')
                    .map(([k, v]) => [k.trim(), v.trim()])
                )
              : undefined
        }))
      : (this.data.settings.remoteChannels ?? [])
    const nextDnd = patch.dnd
      ? {
          enabled: Boolean(patch.dnd.enabled),
          until: patch.dnd.until,
          allowUrgent:
            patch.dnd.allowUrgent !== undefined
              ? Boolean(patch.dnd.allowUrgent)
              : this.data.settings.dnd?.allowUrgent !== false
        }
      : this.data.settings.dnd
    this.data.settings = {
      ...this.data.settings,
      ...patch,
      ai: nextAi,
      dnd: nextDnd,
      deviceId: nextDeviceId,
      remoteChannels: nextChannels
    }
    this.save()
    return this.getSettings()
  }

  setOverlayPosition(position: OverlayPosition): void {
    this.data.settings = {
      ...this.data.settings,
      overlayPosition: position
    }
    this.save()
  }

  regenerateToken(): AppSettings {
    this.data.settings = {
      ...this.data.settings,
      gatewayToken: this.createToken()
    }
    this.save()
    return this.getSettings()
  }

  getNotifications(): NotificationItem[] {
    return this.data.notifications
  }

  getNotification(id: string): NotificationItem | undefined {
    return this.data.notifications.find((n) => n.id === id)
  }

  getPendingNotifications(nowMs = Date.now()): NotificationItem[] {
    return this.data.notifications.filter((n) => {
      if (n.status !== 'pending') return false
      if (n.snoozeUntil) {
        const untilMs = new Date(n.snoozeUntil).getTime()
        if (!Number.isNaN(untilMs) && untilMs > nowMs) return false
      }
      return true
    })
  }

  wakeSnoozedNotifications(nowMs = Date.now()): NotificationItem[] {
    const woken: NotificationItem[] = []
    for (const item of this.data.notifications) {
      if (item.status === 'pending' && item.snoozeUntil) {
        const untilMs = new Date(item.snoozeUntil).getTime()
        if (Number.isNaN(untilMs) || untilMs <= nowMs) {
          item.snoozeUntil = undefined
          woken.push(item)
        }
      }
    }
    if (woken.length > 0) {
      this.save()
      for (const item of woken) {
        this.emit('notification:created', item)
      }
    }
    return woken
  }

  createNotification(input: CreateNotificationInput): NotificationItem {
    const now = new Date()
    const timeoutSeconds =
      typeof input.timeoutSeconds === 'number' && input.timeoutSeconds > 0
        ? Math.min(Math.max(input.timeoutSeconds, 5), 86400)
        : undefined
    const expiresAt = timeoutSeconds
      ? new Date(now.getTime() + timeoutSeconds * 1000).toISOString()
      : undefined

    const links = Array.isArray(input.links)
      ? input.links
          .filter((l) => l && typeof l.url === 'string' && /^https?:\/\//i.test(l.url.trim()))
          .map((l) => ({
            label: l.label?.trim().slice(0, 60) || undefined,
            url: l.url.trim()
          }))
          .slice(0, 5)
      : undefined

    const validCallbackUrl =
      input.callback?.url && /^https?:\/\//i.test(input.callback.url.trim())
        ? input.callback.url.trim()
        : undefined

    const item: NotificationItem = {
      id: crypto.randomUUID(),
      source: (input.source?.trim() || 'External App').slice(0, 60),
      title: input.title.trim().slice(0, 140),
      message: input.message.trim().slice(0, 2000),
      links: links && links.length > 0 ? links : undefined,
      urgency: input.urgency ?? 'normal',
      interaction: inferInteraction(input.interaction),
      callback: validCallbackUrl
        ? {
            url: validCallbackUrl,
            method: input.callback?.method ?? 'POST',
            headers: input.callback?.headers,
            secret: input.callback?.secret?.trim() || undefined,
            metadata: input.callback?.metadata
          }
        : undefined,
      metadata: input.metadata ?? input.callback?.metadata,
      todoId: input.todoId,
      scriptRunId: input.scriptRunId,
      waitMode: input.waitForResponse ? 'sync' : 'async',
      status: 'pending',
      createdAt: now.toISOString(),
      expiresAt,
      callbackDelivery: {
        status: validCallbackUrl ? 'pending' : 'none',
        attempts: 0
      }
    }

    this.data.notifications.unshift(item)
    if (this.data.notifications.length > MAX_NOTIFICATIONS) {
      this.data.notifications = this.data.notifications.slice(0, MAX_NOTIFICATIONS)
    }

    this.save()
    this.emit('notification:created', item)
    return item
  }

  resolveNotification(
    id: string,
    status: NotificationItem['status'],
    response: NotificationResponsePayload
  ): NotificationItem | undefined {
    const item = this.data.notifications.find((n) => n.id === id)
    if (!item || item.status !== 'pending') return item

    item.status = status
    item.response = response

    if (item.todoId) {
      this.applyTodoActionFromNotification(item.todoId, response)
    }

    this.save()
    this.emit('notification:resolved', item)
    return item
  }

  respondNotification(input: RespondNotificationInput): NotificationItem | undefined {
    const existing = this.data.notifications.find((n) => n.id === input.id)
    if (!existing || existing.status !== 'pending') return existing

    // Universal snooze for non-Todo notifications: hide until snoozeUntil, then re-pop automatically!
    if (!existing.todoId && (input.outcome === 'snoozed' || input.actionId?.startsWith('snooze_'))) {
      const minutes =
        input.snoozeMinutes ??
        (input.actionId ? Number.parseInt(input.actionId.replace('snooze_', ''), 10) : 10)
      const safeMinutes = Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 1440) : 10
      existing.snoozeUntil = new Date(Date.now() + safeMinutes * 60_000).toISOString()
      this.save()
      return existing
    }

    const response: NotificationResponsePayload = {
      outcome: input.outcome,
      actionId: input.actionId,
      selectedIds: input.selectedIds,
      text: input.text,
      snoozeMinutes: input.snoozeMinutes,
      respondedAt: new Date().toISOString()
    }
    const status: NotificationItem['status'] =
      input.outcome === 'dismissed' ? 'dismissed' : 'responded'
    return this.resolveNotification(input.id, status, response)
  }

  updateCallbackDelivery(id: string, patch: Partial<CallbackDelivery>): NotificationItem | undefined {
    const item = this.data.notifications.find((n) => n.id === id)
    if (!item) return undefined
    item.callbackDelivery = {
      ...item.callbackDelivery,
      ...patch
    }
    this.save()
    return item
  }

  deleteNotification(id: string): boolean {
    const before = this.data.notifications.length
    this.data.notifications = this.data.notifications.filter((n) => n.id !== id)
    if (this.data.notifications.length !== before) {
      this.save()
      return true
    }
    return false
  }

  clearNotifications(onlyResolved = false): void {
    if (onlyResolved) {
      this.data.notifications = this.data.notifications.filter((n) => n.status === 'pending')
    } else {
      this.data.notifications = []
    }
    this.save()
  }

  private applyTodoActionFromNotification(
    todoId: string,
    response: NotificationResponsePayload
  ): void {
    const todo = this.data.todos.find((t) => t.id === todoId)
    if (!todo) return

    const nowIso = new Date().toISOString()
    if (response.actionId === 'todo_complete') {
      this.completeTodoInternal(todo, nowIso)
    } else if (response.outcome === 'snoozed' || response.actionId?.startsWith('snooze_')) {
      const minutes =
        response.snoozeMinutes ??
        (response.actionId ? Number.parseInt(response.actionId.replace('snooze_', ''), 10) : 10)
      const safeMinutes = Number.isFinite(minutes) && minutes > 0 ? minutes : 10
      const snoozedIso = new Date(Date.now() + safeMinutes * 60 * 1000).toISOString()
      todo.remindAt = snoozedIso
      todo.remindedAt = undefined
      todo.updatedAt = nowIso
    }
  }

  private completeTodoInternal(todo: TodoItem, nowIso: string): void {
    if (todo.repeat !== 'none') {
      const nextIso = computeNextScheduleDate(todo.dueAt ?? todo.remindAt ?? nowIso, {
        repeat: todo.repeat,
        repeatIntervalMinutes: todo.repeatIntervalMinutes,
        cronExpression: todo.cronExpression
      })
      if (nextIso) {
        todo.dueAt = nextIso
        todo.remindAt = nextIso
        todo.remindedAt = undefined
        todo.completed = false
        todo.updatedAt = nowIso
        return
      }
    }
    todo.completed = true
    todo.completedAt = nowIso
    todo.updatedAt = nowIso
  }

  getTodos(): TodoItem[] {
    return this.data.todos
  }

  getTodo(id: string): TodoItem | undefined {
    return this.data.todos.find((t) => t.id === id)
  }

  createTodo(input: CreateTodoInput): TodoItem {
    const nowIso = new Date().toISOString()
    const repeat: TodoRepeat = input.repeat ?? 'none'
    const repeatIntervalMinutes =
      repeat === 'interval'
        ? Math.max(1, Math.min(10080, Math.round(input.repeatIntervalMinutes || 30)))
        : undefined
    const cronExpression =
      repeat === 'cron' && input.cronExpression?.trim()
        ? normalizeCronExpression(input.cronExpression)
        : undefined

    const initialAutoIso =
      !input.remindAt && !input.dueAt
        ? computeInitialScheduleDate({ repeat, repeatIntervalMinutes, cronExpression })
        : undefined
    const dueAt = input.dueAt || initialAutoIso || undefined
    const remindAt = input.remindAt || dueAt

    const item: TodoItem = {
      id: crypto.randomUUID(),
      title: input.title.trim().slice(0, 200),
      notes: input.notes?.trim() || undefined,
      dueAt,
      remindAt,
      priority: input.priority ?? 'medium',
      repeat,
      repeatIntervalMinutes,
      cronExpression,
      paused: Boolean(input.paused),
      completed: false,
      script: normalizeScriptConfig(input.script),
      tags: Array.isArray(input.tags) ? input.tags.filter(Boolean).slice(0, 6) : [],
      createdAt: nowIso,
      updatedAt: nowIso
    }
    this.data.todos.unshift(item)
    this.save()
    return item
  }

  updateTodo(input: UpdateTodoInput): TodoItem | undefined {
    const todo = this.data.todos.find((t) => t.id === input.id)
    if (!todo) return undefined
    const nowIso = new Date().toISOString()

    if (typeof input.title === 'string') todo.title = input.title.trim().slice(0, 200)
    if (input.notes !== undefined) todo.notes = input.notes.trim() || undefined
    if (input.dueAt !== undefined) {
      todo.dueAt = input.dueAt ?? undefined
      if (input.remindAt === undefined) {
        todo.remindAt = input.dueAt ?? undefined
        todo.remindedAt = undefined
      }
    }
    if (input.remindAt !== undefined) {
      todo.remindAt = input.remindAt ?? undefined
      todo.remindedAt = undefined
    }
    if (input.priority !== undefined) todo.priority = input.priority
    if (input.paused !== undefined) todo.paused = Boolean(input.paused)
    if (input.repeat !== undefined) todo.repeat = input.repeat
    if (input.repeatIntervalMinutes !== undefined) {
      todo.repeatIntervalMinutes =
        input.repeatIntervalMinutes === null
          ? undefined
          : Math.max(1, Math.min(10080, Math.round(input.repeatIntervalMinutes)))
    }
    if (input.cronExpression !== undefined) {
      todo.cronExpression = input.cronExpression?.trim()
        ? normalizeCronExpression(input.cronExpression)
        : undefined
    }
    if (todo.repeat !== 'interval') {
      todo.repeatIntervalMinutes = undefined
    } else if (!todo.repeatIntervalMinutes) {
      todo.repeatIntervalMinutes = 30
    }
    if (todo.repeat !== 'cron') {
      todo.cronExpression = undefined
    }
    // Auto-compute next trigger time when switching to any repeating mode without explicit remindAt
    if (!todo.remindAt && todo.repeat !== 'none') {
      const computed = computeInitialScheduleDate({
        repeat: todo.repeat,
        repeatIntervalMinutes: todo.repeatIntervalMinutes,
        cronExpression: todo.cronExpression
      })
      if (computed) {
        todo.dueAt = computed
        todo.remindAt = computed
        todo.remindedAt = undefined
      }
    } else if (
      todo.repeat === 'cron' &&
      input.cronExpression !== undefined &&
      input.remindAt === undefined &&
      input.dueAt === undefined
    ) {
      const computed = computeInitialScheduleDate({
        repeat: 'cron',
        cronExpression: todo.cronExpression
      })
      if (computed) {
        todo.dueAt = computed
        todo.remindAt = computed
        todo.remindedAt = undefined
      }
    }

    if (input.script !== undefined) {
      todo.script = input.script === null ? undefined : normalizeScriptConfig(input.script)
    }
    if (input.tags !== undefined) todo.tags = input.tags.filter(Boolean).slice(0, 6)

    if (input.completed !== undefined) {
      if (input.completed && !todo.completed) {
        this.completeTodoInternal(todo, nowIso)
      } else if (!input.completed) {
        todo.completed = false
        todo.completedAt = undefined
      }
    }

    todo.updatedAt = nowIso
    this.save()
    return todo
  }

  markTodoReminded(id: string): void {
    const todo = this.data.todos.find((t) => t.id === id)
    if (!todo) return
    const nowIso = new Date().toISOString()
    todo.remindedAt = nowIso
    todo.lastTriggeredAt = nowIso
    this.save()
  }

  supersedePendingTodoReminders(todoId: string): void {
    const nowIso = new Date().toISOString()
    let changed = false
    for (const item of this.data.notifications) {
      if (item.status === 'pending' && item.todoId === todoId && !item.scriptRunId) {
        item.status = 'dismissed'
        item.response = {
          outcome: 'dismissed',
          respondedAt: nowIso
        }
        changed = true
      }
    }
    if (changed) {
      this.save()
    }
  }

  advanceScheduledTodo(id: string): TodoItem | undefined {
    const todo = this.data.todos.find((t) => t.id === id)
    if (!todo) return undefined
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    todo.lastTriggeredAt = nowIso
    if (todo.repeat !== 'none') {
      // If this trigger came from a snooze while the next regular occurrence (`dueAt`) is still in the future,
      // restore `remindAt` to that upcoming occurrence instead of advancing past it.
      if (todo.dueAt && todo.remindAt && todo.dueAt !== todo.remindAt) {
        const dueMs = new Date(todo.dueAt).getTime()
        if (!Number.isNaN(dueMs) && dueMs > nowMs) {
          todo.remindAt = todo.dueAt
          todo.remindedAt = undefined
          todo.updatedAt = nowIso
          this.save()
          return todo
        }
      }
      const nextIso = computeNextScheduleDate(
        todo.dueAt ?? todo.remindAt ?? nowIso,
        {
          repeat: todo.repeat,
          repeatIntervalMinutes: todo.repeatIntervalMinutes,
          cronExpression: todo.cronExpression
        },
        nowMs
      )
      if (nextIso) {
        todo.dueAt = nextIso
        todo.remindAt = nextIso
        todo.remindedAt = undefined
        todo.updatedAt = nowIso
        this.save()
        return todo
      }
    }
    todo.remindedAt = nowIso
    todo.updatedAt = nowIso
    this.save()
    return todo
  }

  getScriptRuns(todoId?: string): ScriptRunRecord[] {
    if (!todoId) return this.data.scriptRuns
    return this.data.scriptRuns.filter((r) => r.todoId === todoId)
  }

  getScriptRun(id: string): ScriptRunRecord | undefined {
    return this.data.scriptRuns.find((r) => r.id === id)
  }

  addScriptRun(run: ScriptRunRecord): ScriptRunRecord {
    this.data.scriptRuns.unshift(run)
    if (this.data.scriptRuns.length > MAX_SCRIPT_RUNS) {
      this.data.scriptRuns = this.data.scriptRuns.slice(0, MAX_SCRIPT_RUNS)
    }
    this.save()
    return run
  }

  updateScriptRun(id: string, patch: Partial<ScriptRunRecord>): ScriptRunRecord | undefined {
    const idx = this.data.scriptRuns.findIndex((r) => r.id === id)
    if (idx < 0) return undefined
    const updated: ScriptRunRecord = {
      ...this.data.scriptRuns[idx],
      ...patch
    }
    this.data.scriptRuns[idx] = updated
    this.save()
    return updated
  }

  clearScriptRuns(todoId?: string): void {
    if (todoId) {
      this.data.scriptRuns = this.data.scriptRuns.filter(
        (r) => r.todoId !== todoId || r.status === 'running'
      )
    } else {
      this.data.scriptRuns = this.data.scriptRuns.filter((r) => r.status === 'running')
    }
    this.save()
  }

  deleteTodo(id: string): boolean {
    const before = this.data.todos.length
    this.data.todos = this.data.todos.filter((t) => t.id !== id)
    if (this.data.todos.length !== before) {
      const nowIso = new Date().toISOString()
      for (const notif of this.data.notifications) {
        if (notif.status === 'pending' && notif.todoId === id && !notif.scriptRunId) {
          notif.status = 'dismissed'
          notif.response = { outcome: 'dismissed', respondedAt: nowIso }
        }
      }
      this.save()
      return true
    }
    return false
  }

  getNotes(): NoteItem[] {
    return this.data.notes
  }

  createNote(input: CreateNoteInput): NoteItem {
    const nowIso = new Date().toISOString()
    const item: NoteItem = {
      id: crypto.randomUUID(),
      title: input.title?.trim().slice(0, 120) || undefined,
      content: input.content.trim().slice(0, 6000),
      category: input.category ?? 'daily',
      tags: Array.isArray(input.tags) ? input.tags.filter(Boolean).slice(0, 8) : [],
      pinned: Boolean(input.pinned),
      source: input.source ?? 'manual',
      createdAt: nowIso,
      updatedAt: nowIso
    }
    this.data.notes.unshift(item)
    this.save()
    return item
  }

  updateNote(input: UpdateNoteInput): NoteItem | undefined {
    const note = this.data.notes.find((n) => n.id === input.id)
    if (!note) return undefined
    if (input.title !== undefined) note.title = input.title.trim().slice(0, 120) || undefined
    if (input.content !== undefined) note.content = input.content.trim().slice(0, 6000)
    if (input.category !== undefined) note.category = input.category
    if (input.tags !== undefined) note.tags = input.tags.filter(Boolean).slice(0, 8)
    if (input.pinned !== undefined) note.pinned = input.pinned
    note.updatedAt = new Date().toISOString()
    this.save()
    return note
  }

  deleteNote(id: string): boolean {
    const before = this.data.notes.length
    this.data.notes = this.data.notes.filter((n) => n.id !== id)
    if (this.data.notes.length !== before) {
      this.save()
      return true
    }
    return false
  }

  getCustomModels(): CustomModelEntry[] {
    return this.data.customModels.filter((m) => fs.existsSync(m.filePath))
  }

  saveModelBuffer(
    buffer: Buffer,
    meta: { name: string; ext?: string }
  ): CustomModelEntry {
    const id = crypto.randomUUID()
    const ext = meta.ext && meta.ext.startsWith('.') ? meta.ext : '.glb'
    const fileName = `${id}${ext}`
    const destPath = path.join(this.modelsDir, fileName)
    fs.writeFileSync(destPath, buffer)

    const entry: CustomModelEntry = {
      id,
      name: meta.name.trim().slice(0, 40) || '自定义 3D 萌宠',
      filePath: destPath,
      fileName,
      addedAt: new Date().toISOString()
    }
    this.data.customModels.unshift(entry)
    this.data.settings = {
      ...this.data.settings,
      petPreset: 'custom',
      customModelId: entry.id,
      displayMode: this.data.settings.displayMode === 'widget' ? 'pet' : this.data.settings.displayMode
    }
    this.save()
    return entry
  }

  importCustomModel(sourcePath: string): CustomModelEntry {
    const ext = path.extname(sourcePath).toLowerCase()
    if (ext !== '.glb' && ext !== '.gltf') {
      throw new Error('仅支持 .glb 或 .gltf 格式的 3D 模型文件')
    }
    const baseName = path.basename(sourcePath, ext)
    const buffer = fs.readFileSync(sourcePath)
    if (ext === '.gltf') {
      try {
        const parsed = JSON.parse(buffer.toString('utf-8')) as {
          buffers?: Array<{ uri?: string }>
          images?: Array<{ uri?: string }>
        }
        const hasExternalDeps = [...(parsed.buffers ?? []), ...(parsed.images ?? [])].some(
          (entry) => entry?.uri && !entry.uri.startsWith('data:')
        )
        if (hasExternalDeps) {
          throw new Error(
            '该 .gltf 文件依赖外部 .bin 或贴图资源，无法单文件加载。请导出为自包含的单文件 .glb 格式后再导入。'
          )
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('.glb')) throw err
        throw new Error('无法解析该 .gltf 文件，请确认文件完整或改用 .glb 格式')
      }
    }
    return this.saveModelBuffer(buffer, { name: baseName, ext })
  }

  getCustomBlueprints(): CustomPetBlueprint[] {
    return this.data.customBlueprints
  }

  saveCustomBlueprint(blueprint: CustomPetBlueprint, activate = true): CustomPetBlueprint {
    const existingIdx = this.data.customBlueprints.findIndex((b) => b.id === blueprint.id)
    if (existingIdx >= 0) {
      this.data.customBlueprints[existingIdx] = blueprint
    } else {
      this.data.customBlueprints.unshift(blueprint)
    }
    if (activate) {
      this.data.settings = {
        ...this.data.settings,
        petPreset: 'blueprint',
        customBlueprintId: blueprint.id,
        displayMode:
          this.data.settings.displayMode === 'widget' ? 'pet' : this.data.settings.displayMode
      }
    }
    this.save()
    return blueprint
  }

  deleteCustomBlueprint(id: string): boolean {
    const before = this.data.customBlueprints.length
    this.data.customBlueprints = this.data.customBlueprints.filter((b) => b.id !== id)
    if (this.data.customBlueprints.length !== before) {
      if (this.data.settings.customBlueprintId === id) {
        this.data.settings.customBlueprintId = this.data.customBlueprints[0]?.id
        if (!this.data.settings.customBlueprintId && this.data.settings.petPreset === 'blueprint') {
          this.data.settings.petPreset = 'mochi'
        }
      }
      this.save()
      return true
    }
    return false
  }

  deleteCustomModel(id: string): boolean {
    const target = this.data.customModels.find((m) => m.id === id)
    if (!target) return false
    try {
      if (fs.existsSync(target.filePath)) {
        fs.unlinkSync(target.filePath)
      }
    } catch {
      // ignore fs cleanup error
    }
    this.data.customModels = this.data.customModels.filter((m) => m.id !== id)
    if (this.data.settings.customModelId === id) {
      this.data.settings.customModelId = this.data.customModels[0]?.id
      if (!this.data.settings.customModelId && this.data.settings.petPreset === 'custom') {
        this.data.settings.petPreset = 'mochi'
      }
    }
    this.save()
    return true
  }

  readCustomModelBytes(id: string): Uint8Array | null {
    const target = this.data.customModels.find((m) => m.id === id)
    if (!target || !fs.existsSync(target.filePath)) return null
    const buffer = fs.readFileSync(target.filePath)
    return new Uint8Array(buffer)
  }

  getCallbackEchoes(): CallbackEchoRecord[] {
    return this.callbackEchoes
  }

  addCallbackEcho(record: Omit<CallbackEchoRecord, 'id' | 'receivedAt'>): CallbackEchoRecord {
    const full: CallbackEchoRecord = {
      id: crypto.randomUUID(),
      receivedAt: new Date().toISOString(),
      ...record
    }
    this.callbackEchoes.unshift(full)
    if (this.callbackEchoes.length > MAX_ECHOES) {
      this.callbackEchoes = this.callbackEchoes.slice(0, MAX_ECHOES)
    }
    this.emit('change')
    return full
  }

  clearCallbackEchoes(): void {
    this.callbackEchoes = []
    this.emit('change')
  }
}
