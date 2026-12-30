import { app, BrowserWindow, dialog, globalShortcut, ipcMain, shell } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type {
  AiConfig,
  AiParsedItem,
  AppSettings,
  AppStateSnapshot,
  AppUpdateInfo,
  CreateNoteInput,
  CreateNotificationInput,
  CreateTodoInput,
  CustomPetBlueprint,
  DashboardTab,
  NotificationItem,
  RespondNotificationInput,
  TriggerTodoOptions,
  UpdateNoteInput,
  UpdateTodoInput
} from '@shared/types'
import { APP_VERSION, IPC_CHANNELS } from '@shared/constants'
import { DeskPulseStore } from './store'
import { GatewayServer } from './gateway'
import { RemoteChannelManager } from './remoteChannels'
import { DeskPulseScheduler } from './scheduler'
import { PythonScriptRunner } from './pythonRunner'
import { WindowManager } from './windows'
import { DeskPulseTray } from './tray'
import { parseNaturalCapture, testLlmConnection, transcribeAudioBuffer } from './aiService'
import { generatePetBlueprint } from './ai3dService'

let store: DeskPulseStore
let gateway: GatewayServer
let remoteChannels: RemoteChannelManager
let pythonRunner: PythonScriptRunner
let scheduler: DeskPulseScheduler
let windows: WindowManager
let tray: DeskPulseTray
let activeShortcut: string | null = null
let shortcutError: string | undefined

if (process.platform === 'linux') {
  // Ensure X11/Wayland compositors allocate RGBA visuals for transparent pet & bubble overlays
  app.commandLine.appendSwitch('enable-transparent-visuals')
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.exit(0)
}

function applyLaunchAtLogin(enabled: boolean): void {
  if (!app.isPackaged) return
  try {
    if (process.platform === 'linux') {
      const autostartDir = path.join(
        process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
        'autostart'
      )
      const desktopFile = path.join(autostartDir, 'deskpulse.desktop')
      if (enabled) {
        fs.mkdirSync(autostartDir, { recursive: true })
        const execTarget = process.env.APPIMAGE || process.execPath
        const escapedExec = execTarget.includes(' ') ? `"${execTarget}"` : execTarget
        const content = [
          '[Desktop Entry]',
          'Type=Application',
          'Name=DeskPulse',
          'Comment=Cross-platform 3D desktop companion & strong notification gateway',
          `Exec=${escapedExec} --background`,
          'Terminal=false',
          'X-GNOME-Autostart-enabled=true',
          ''
        ].join('\n')
        fs.writeFileSync(desktopFile, content, 'utf8')
      } else if (fs.existsSync(desktopFile)) {
        fs.unlinkSync(desktopFile)
      }
      return
    }
    app.setLoginItemSettings({
      openAtLogin: enabled,
      openAsHidden: true,
      args: enabled ? ['--background'] : []
    })
  } catch (err) {
    console.warn('[DeskPulse] Failed to update launch-at-login:', err)
  }
}

const RUNTIME_META_DIR = path.join(os.homedir(), '.deskpulse')
const RUNTIME_META_PATH = path.join(RUNTIME_META_DIR, 'runtime.json')

function writeRuntimeDiscoveryFile(): void {
  if (!store || !gateway) return
  try {
    const settings = store.getSettings()
    const gw = gateway.getStatus()
    fs.mkdirSync(RUNTIME_META_DIR, { recursive: true, mode: 0o700 })
    const payload = {
      url: gw.baseUrl,
      host: gw.host,
      port: gw.port,
      authEnabled: settings.gatewayAuthEnabled,
      token: settings.gatewayAuthEnabled ? settings.gatewayToken : '',
      mcpHttpUrl: `${gw.baseUrl}/mcp`,
      pid: process.pid,
      version: APP_VERSION,
      updatedAt: new Date().toISOString()
    }
    const tmp = `${RUNTIME_META_PATH}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, RUNTIME_META_PATH)
  } catch (err) {
    console.warn('[DeskPulse] Failed to write runtime discovery file:', err)
  }
}

function removeRuntimeDiscoveryFile(): void {
  try {
    if (fs.existsSync(RUNTIME_META_PATH)) fs.unlinkSync(RUNTIME_META_PATH)
  } catch {
    // ignore
  }
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

async function checkLatestGithubRelease(): Promise<AppUpdateInfo> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch('https://api.github.com/repos/zlean/desk-pulse/releases/latest', {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `DeskPulse/${APP_VERSION}`
      },
      signal: controller.signal
    })
    if (!res.ok) {
      return {
        currentVersion: APP_VERSION,
        hasUpdate: false,
        error: `检查更新失败 (HTTP ${res.status})`
      }
    }
    const json = (await res.json()) as {
      tag_name?: string
      html_url?: string
      body?: string
      published_at?: string
    }
    const latestVersion = (json.tag_name || '').replace(/^v/i, '').trim()
    if (!latestVersion) {
      return { currentVersion: APP_VERSION, hasUpdate: false, error: '未解析到最新版本号' }
    }
    return {
      currentVersion: APP_VERSION,
      latestVersion,
      hasUpdate: compareSemver(latestVersion, APP_VERSION) > 0,
      releaseUrl: json.html_url || 'https://github.com/zlean/desk-pulse/releases',
      releaseNotes: (json.body || '').slice(0, 800),
      publishedAt: json.published_at
    }
  } catch (err) {
    return {
      currentVersion: APP_VERSION,
      hasUpdate: false,
      error: `无法连接 GitHub：${err instanceof Error ? err.message : String(err)}`
    }
  } finally {
    clearTimeout(timeout)
  }
}

function resolveMcpServerPath(): string {
  const base = app.getAppPath().replace(/app\.asar$/i, 'app.asar.unpacked')
  const bundled = path.join(base, 'out', 'mcp', 'server.mjs')
  if (app.isPackaged || fs.existsSync(bundled)) {
    return bundled.replace(/\\/g, '/')
  }
  return path.join(base, 'mcp', 'server.mjs').replace(/\\/g, '/')
}

function resolveCliPath(): string {
  const base = app.getAppPath().replace(/app\.asar$/i, 'app.asar.unpacked')
  return path.join(base, 'cli', 'deskpulse.mjs').replace(/\\/g, '/')
}

function buildSnapshot(): AppStateSnapshot {
  return {
    settings: store.getSettings(),
    notifications: store.getNotifications(),
    todos: store.getTodos(),
    notes: store.getNotes(),
    scriptRuns: store.getScriptRuns(),
    customModels: store.getCustomModels(),
    customBlueprints: store.getCustomBlueprints(),
    callbackEchoes: store.getCallbackEchoes(),
    gateway: gateway.getStatus(),
    remoteChannelStatuses: remoteChannels ? remoteChannels.getStatuses() : [],
    quadrant: windows.getQuadrant(),
    bubbleCollapsed: windows.isBubbleCollapsed(),
    bubblePlacement: windows.getBubblePlacement(),
    shortcutError,
    mcpServerPath: resolveMcpServerPath(),
    cliPath: resolveCliPath(),
    platform: process.platform,
    dataDir: store.getDataDir(),
    version: APP_VERSION
  }
}

function broadcastState(): void {
  if (!windows || !store || !gateway) return
  windows.broadcast(IPC_CHANNELS.STATE_UPDATED, buildSnapshot())
  tray?.refresh()
}

function registerAppShortcut(shortcut: string): boolean {
  if (activeShortcut) {
    globalShortcut.unregister(activeShortcut)
    activeShortcut = null
  }
  shortcutError = undefined
  const clean = shortcut.trim()
  if (!clean) return true
  try {
    const ok = globalShortcut.register(clean, () => {
      windows.toggleCaptureWindow()
    })
    if (ok) {
      activeShortcut = clean
      return true
    }
    shortcutError = `快捷键「${clean}」注册失败，可能格式无效或已被其他程序占用`
    return false
  } catch (err) {
    shortcutError = `快捷键「${clean}」格式无效：${err instanceof Error ? err.message : String(err)}`
    console.warn('[DeskPulse] Failed to register global shortcut:', clean, err)
    return false
  }
}

function triggerSampleNotification(): void {
  const baseUrl = gateway.getStatus().baseUrl
  store.createNotification({
    source: 'DeskPulse 演示',
    title: '生产环境发布审批 · api-gateway',
    message: [
      '服务 **`api-gateway` v2.4.0** 构建与回归验证已全部通过：',
      '- [x] 单元测试与集成测试 `128 / 128` 通过',
      '- [x] 灰度镜像构建完成，详见 [发布变更清单](https://github.com)',
      '- [ ] 等待你确认是否立即执行灰度发布',
      '',
      '> 变更亮点：优化连接池回收策略，P99 延迟下降 **23%**。'
    ].join('\n'),
    links: [{ label: '打开部署流水线', url: 'https://github.com' }],
    urgency: 'high',
    interaction: {
      type: 'actions_with_input',
      inputPlaceholder: '可选：补充发布说明或回滚备注...',
      actions: [
        { id: 'approve', label: '批准发布', style: 'primary', shortcut: '1' },
        { id: 'schedule', label: '今晚 22:00', style: 'secondary', shortcut: '2' },
        { id: 'reject', label: '暂缓发布', style: 'danger', shortcut: '3' }
      ]
    },
    callback: {
      url: `${baseUrl}/api/v1/debug/callback-echo`,
      method: 'POST',
      metadata: {
        pipeline: 'release-prod',
        version: 'v2.4.0'
      }
    }
  })
}

function setupIpc(): void {
  ipcMain.handle(IPC_CHANNELS.GET_STATE, () => buildSnapshot())

  ipcMain.handle(IPC_CHANNELS.UPDATE_SETTINGS, async (_e, patch: Partial<AppSettings>) => {
    const prev = store.getSettings()
    const next = store.updateSettings(patch)
    let needsExtraBroadcast = false

    if (patch.alwaysOnTop !== undefined || patch.displayMode !== undefined) {
      windows.syncOverlaySettings()
    }
    if (patch.launchAtLogin !== undefined) {
      applyLaunchAtLogin(next.launchAtLogin)
    }
    if (patch.globalShortcut !== undefined && patch.globalShortcut !== prev.globalShortcut) {
      const ok = registerAppShortcut(next.globalShortcut)
      needsExtraBroadcast = true
      if (!ok) {
        // Restore previous valid shortcut in storage & OS while keeping shortcutError visible to user
        store.updateSettings({ globalShortcut: prev.globalShortcut })
        if (prev.globalShortcut) {
          const savedErr = shortcutError
          registerAppShortcut(prev.globalShortcut)
          shortcutError = savedErr
        }
      }
    }
    if (
      (patch.gatewayPort !== undefined && patch.gatewayPort !== prev.gatewayPort) ||
      (patch.gatewayHost !== undefined && patch.gatewayHost !== prev.gatewayHost)
    ) {
      await gateway.start(next.gatewayPort, next.gatewayHost)
      writeRuntimeDiscoveryFile()
      needsExtraBroadcast = true
    } else if (patch.gatewayAuthEnabled !== undefined) {
      writeRuntimeDiscoveryFile()
    }
    if (patch.dnd !== undefined) {
      windows.syncOverlayVisibility()
    }
    if (
      patch.remoteChannels !== undefined ||
      patch.deviceId !== undefined ||
      (patch.gatewayPort !== undefined && patch.gatewayPort !== prev.gatewayPort)
    ) {
      remoteChannels?.syncFromSettings()
      needsExtraBroadcast = true
    }

    if (needsExtraBroadcast) {
      broadcastState()
    }
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.REGENERATE_TOKEN, () => {
    store.regenerateToken()
    writeRuntimeDiscoveryFile()
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.CREATE_NOTIFICATION, (_e, input: CreateNotificationInput) => {
    const item = store.createNotification(input)
    windows.syncOverlayVisibility()
    return item
  })

  ipcMain.handle(IPC_CHANNELS.RESPOND_NOTIFICATION, (_e, input: RespondNotificationInput) => {
    const item = store.respondNotification(input)
    windows.syncOverlayVisibility()
    return item
  })

  ipcMain.handle(IPC_CHANNELS.RETRY_CALLBACK, async (_e, id: string) => {
    await gateway.deliverCallback(id)
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.DELETE_NOTIFICATION, (_e, id: string) => {
    store.deleteNotification(id)
    windows.syncOverlayVisibility()
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.CLEAR_NOTIFICATIONS, (_e, onlyResolved: boolean) => {
    store.clearNotifications(onlyResolved)
    windows.syncOverlayVisibility()
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.CREATE_TODO, (_e, input: CreateTodoInput) => {
    return store.createTodo(input)
  })

  ipcMain.handle(IPC_CHANNELS.UPDATE_TODO, (_e, input: UpdateTodoInput) => {
    return store.updateTodo(input)
  })

  ipcMain.handle(IPC_CHANNELS.DELETE_TODO, (_e, id: string) => {
    pythonRunner.cancelTodoRuns(id)
    const deleted = store.deleteTodo(id)
    if (deleted) windows.syncOverlayVisibility()
    return deleted
  })

  ipcMain.handle(
    IPC_CHANNELS.TRIGGER_TODO,
    async (_e, payload: { id: string; options?: TriggerTodoOptions }) => {
      const res = await scheduler.triggerTodo(payload.id, payload.options)
      windows.syncOverlayVisibility()
      return res
    }
  )

  ipcMain.handle(IPC_CHANNELS.CANCEL_SCRIPT_RUN, (_e, runId: string) => {
    return pythonRunner.cancelRun(runId)
  })

  ipcMain.handle(IPC_CHANNELS.CLEAR_SCRIPT_RUNS, (_e, todoId?: string) => {
    store.clearScriptRuns(todoId)
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.DETECT_PYTHON, async (_e, preferredPath?: string) => {
    return pythonRunner.detectPython(preferredPath)
  })

  ipcMain.handle(IPC_CHANNELS.PICK_PYTHON_FILE, async () => {
    const parent = windows.getDashboardWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择 Python 脚本文件 (.py)',
      filters: [
        { name: 'Python 脚本', extensions: ['py', 'pyw'] },
        { name: '所有文件', extensions: ['*'] }
      ],
      properties: ['openFile']
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle(IPC_CHANNELS.PICK_PYTHON_INTERPRETER, async () => {
    const parent = windows.getDashboardWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择 Python 解释器可执行文件',
      filters:
        process.platform === 'win32'
          ? [
              { name: '可执行文件', extensions: ['exe', 'bat', 'cmd'] },
              { name: '所有文件', extensions: ['*'] }
            ]
          : [{ name: '所有文件', extensions: ['*'] }],
      properties: ['openFile']
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle(IPC_CHANNELS.PICK_DIRECTORY, async () => {
    const parent = windows.getDashboardWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择脚本工作目录',
      properties: ['openDirectory']
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  // Notes / Daily Journal IPC
  ipcMain.handle(IPC_CHANNELS.CREATE_NOTE, (_e, input: CreateNoteInput) => {
    return store.createNote(input)
  })

  ipcMain.handle(IPC_CHANNELS.UPDATE_NOTE, (_e, input: UpdateNoteInput) => {
    return store.updateNote(input)
  })

  ipcMain.handle(IPC_CHANNELS.DELETE_NOTE, (_e, id: string) => {
    return store.deleteNote(id)
  })

  // AI Natural Language, Voice STT & 3D Studio IPC
  ipcMain.handle(
    IPC_CHANNELS.AI_PARSE_CAPTURE,
    async (_e, payload: { text: string; hint?: 'auto' | 'todo' | 'note' }) => {
      return parseNaturalCapture(store.getSettings().ai, payload.text, payload.hint)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.AI_COMMIT_PARSED,
    (_e, items: AiParsedItem[]) => {
      let todosCreated = 0
      let notesCreated = 0
      for (const item of items) {
        if (item.kind === 'todo') {
          store.createTodo({
            title: item.title,
            notes: item.content,
            dueAt: item.remindAt,
            remindAt: item.remindAt,
            priority: item.priority ?? 'medium',
            repeat: item.repeat ?? 'none',
            repeatIntervalMinutes: item.repeatIntervalMinutes,
            cronExpression: item.cronExpression,
            tags: item.tags ?? []
          })
          todosCreated++
        } else {
          store.createNote({
            title: item.title,
            content: item.content || item.title,
            category: item.category ?? 'daily',
            tags: item.tags ?? [],
            source: 'ai'
          })
          notesCreated++
        }
      }
      return { todosCreated, notesCreated }
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.AI_TRANSCRIBE_AUDIO,
    async (_e, payload: { bytes: Uint8Array; mimeType?: string }) => {
      return transcribeAudioBuffer(store.getSettings().ai, payload.bytes, payload.mimeType)
    }
  )

  ipcMain.handle(IPC_CHANNELS.AI_TEST_LLM, async (_e, override?: Partial<AiConfig>) => {
    const merged: AiConfig = {
      ...store.getSettings().ai,
      ...(override ?? {})
    }
    return testLlmConnection(merged)
  })

  ipcMain.handle(IPC_CHANNELS.AI_GENERATE_BLUEPRINT, async (_e, prompt: string) => {
    return generatePetBlueprint(store.getSettings().ai, prompt)
  })

  ipcMain.handle(
    IPC_CHANNELS.AI_SAVE_BLUEPRINT,
    (_e, payload: { blueprint: CustomPetBlueprint; activate?: boolean }) => {
      const saved = store.saveCustomBlueprint(payload.blueprint, payload.activate ?? true)
      windows.syncOverlayVisibility()
      return saved
    }
  )

  ipcMain.handle(IPC_CHANNELS.AI_DELETE_BLUEPRINT, (_e, id: string) => {
    store.deleteCustomBlueprint(id)
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.IMPORT_MODEL_PATH, (_e, filePath: string) => {
    const entry = store.importCustomModel(filePath)
    windows.syncOverlayVisibility()
    return entry
  })

  ipcMain.handle(IPC_CHANNELS.OPEN_CAPTURE, () => {
    windows.openCaptureWindow()
  })

  ipcMain.handle(IPC_CHANNELS.CLOSE_CAPTURE, () => {
    windows.closeCaptureWindow()
  })

  ipcMain.on(IPC_CHANNELS.CAPTURE_SET_PINNED, (_e, pinned: boolean) => {
    windows.setCapturePinned(Boolean(pinned))
  })

  ipcMain.handle(IPC_CHANNELS.IMPORT_MODEL, async () => {
    const parent = windows.getDashboardWindow()
    const result = parent
      ? await dialog.showOpenDialog(parent, {
          title: '导入自定义 3D 模型 (.glb / .gltf)',
          filters: [{ name: '3D 模型文件', extensions: ['glb', 'gltf'] }],
          properties: ['openFile']
        })
      : await dialog.showOpenDialog({
          title: '导入自定义 3D 模型 (.glb / .gltf)',
          filters: [{ name: '3D 模型文件', extensions: ['glb', 'gltf'] }],
          properties: ['openFile']
        })

    if (result.canceled || result.filePaths.length === 0) return null
    const entry = store.importCustomModel(result.filePaths[0])
    windows.syncOverlayVisibility()
    return entry
  })

  ipcMain.handle(IPC_CHANNELS.DELETE_MODEL, (_e, id: string) => {
    store.deleteCustomModel(id)
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.READ_MODEL_BYTES, (_e, id: string) => {
    return store.readCustomModelBytes(id)
  })

  ipcMain.handle(IPC_CHANNELS.CLEAR_CALLBACK_ECHOES, () => {
    store.clearCallbackEchoes()
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.OPEN_DASHBOARD, (_e, tab?: DashboardTab) => {
    windows.openDashboard(tab)
  })

  ipcMain.handle(IPC_CHANNELS.OPEN_DATA_DIR, async () => {
    await shell.openPath(store.getDataDir())
  })

  ipcMain.handle(IPC_CHANNELS.OPEN_EXTERNAL, async (_e, rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
        await shell.openExternal(parsed.toString())
        return true
      }
      return false
    } catch {
      return false
    }
  })

  ipcMain.handle(IPC_CHANNELS.TRIGGER_TEST_NOTIFICATION, () => {
    triggerSampleNotification()
  })

  ipcMain.handle(IPC_CHANNELS.CHANNELS_RECONNECT, (_e, channelId?: string) => {
    remoteChannels?.reconnect(channelId)
    return buildSnapshot()
  })

  ipcMain.handle(IPC_CHANNELS.CHECK_UPDATES, async () => {
    return checkLatestGithubRelease()
  })

  ipcMain.handle(IPC_CHANNELS.EXPORT_BACKUP, async () => {
    const parent = windows.getDashboardWindow()
    const defaultName = `deskpulse-backup-${new Date().toISOString().slice(0, 10)}.json`
    const options: Electron.SaveDialogOptions = {
      title: '导出 DeskPulse 数据备份',
      defaultPath: path.join(os.homedir(), 'Downloads', defaultName),
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }]
    }
    const result = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { ok: false }
    try {
      fs.writeFileSync(
        result.filePath,
        JSON.stringify(store.exportBackupPayload(), null, 2),
        'utf-8'
      )
      return { ok: true, filePath: result.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.IMPORT_BACKUP, async () => {
    const parent = windows.getDashboardWindow()
    const options: Electron.OpenDialogOptions = {
      title: '导入 DeskPulse 数据备份',
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      properties: ['openFile']
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { ok: false }
    try {
      const parsed = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf-8'))
      const counts = store.importBackupPayload(parsed)
      return {
        ok: true,
        summary: `已导入 ${counts.todos} 条待办、${counts.notes} 条随手记、${counts.blueprints} 个 3D 形象`
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.on(IPC_CHANNELS.OVERLAY_SET_INTERACTIVE, (_e, interactive: boolean) => {
    windows.setOverlayInteractive(Boolean(interactive))
  })

  ipcMain.on(IPC_CHANNELS.BUBBLE_SET_INTERACTIVE, (_e, interactive: boolean) => {
    windows.setBubbleInteractive(Boolean(interactive))
  })

  ipcMain.on(
    IPC_CHANNELS.BUBBLE_RESIZE,
    (_e, size: { width: number; height: number }) => {
      if (size && typeof size.width === 'number' && typeof size.height === 'number') {
        windows.updateBubbleSize(size.width, size.height)
      }
    }
  )

  ipcMain.on(IPC_CHANNELS.BUBBLE_SET_COLLAPSED, (_e, collapsed: boolean) => {
    windows.setBubbleCollapsed(Boolean(collapsed))
  })

  ipcMain.on(IPC_CHANNELS.OVERLAY_DRAG_START, () => {
    windows.startOverlayDrag()
  })

  ipcMain.on(IPC_CHANNELS.OVERLAY_DRAG_MOVE, () => {
    windows.moveOverlayDrag()
  })

  ipcMain.on(IPC_CHANNELS.OVERLAY_DRAG_END, () => {
    windows.endOverlayDrag()
  })

  ipcMain.on(IPC_CHANNELS.WINDOW_MINIMIZE, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })

  ipcMain.on(IPC_CHANNELS.WINDOW_MAXIMIZE, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })

  ipcMain.on(IPC_CHANNELS.WINDOW_CLOSE, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
}

app.on('second-instance', () => {
  windows?.openDashboard()
})

if (gotLock) {
  app.whenReady().then(async () => {
  const dataDir = process.env.DESKPULSE_DATA_DIR || path.join(app.getPath('userData'), 'data')
  store = new DeskPulseStore(dataDir)
  windows = new WindowManager(store, () => broadcastState())
  const layoutDebugHandler =
    process.env.DESKPULSE_TEST_LAYOUT === '1'
      ? async (body: {
          x?: number
          y?: number
          displayMode?: 'pet' | 'widget' | 'ghost'
          widgetPreset?: 'pulse-pill' | 'zen-clock' | 'ambient-orb'
          captureBubblePath?: string
          capturePetPath?: string
        }) => {
          if (body.displayMode || body.widgetPreset) {
            store.updateSettings({
              ...(body.displayMode ? { displayMode: body.displayMode } : {}),
              ...(body.widgetPreset ? { widgetPreset: body.widgetPreset } : {})
            })
            windows.syncOverlaySettings()
          }
          const layout =
            typeof body.x === 'number' && typeof body.y === 'number'
              ? windows.setPetPosition({ x: body.x, y: body.y })
              : windows.setPetPosition(
                  store.getSettings().overlayPosition ?? { x: 0, y: 0 }
                )

          const petWin = windows.getOverlayWindow()
          const bubbleWin = windows.getBubbleWindow()

          if (body.captureBubblePath && bubbleWin && !bubbleWin.isDestroyed()) {
            const img = await bubbleWin.webContents.capturePage()
            fs.writeFileSync(body.captureBubblePath, img.toPNG())
          }
          if (body.capturePetPath && petWin && !petWin.isDestroyed()) {
            const img = await petWin.webContents.capturePage()
            fs.writeFileSync(body.capturePetPath, img.toPNG())
          }

          return {
            ...layout,
            petVisible: Boolean(petWin && !petWin.isDestroyed() && petWin.isVisible()),
            bubbleVisible: Boolean(bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible())
          }
        }
      : undefined

  pythonRunner = new PythonScriptRunner(store)
  let resolveGatewayUrl = (): string => `http://127.0.0.1:${store.getSettings().gatewayPort}`
  scheduler = new DeskPulseScheduler(
    store,
    pythonRunner,
    () => resolveGatewayUrl(),
    () => windows.onDndEnded()
  )
  gateway = new GatewayServer(
    store,
    () => broadcastState(),
    layoutDebugHandler,
    (todoId, opts) => scheduler.triggerTodo(todoId, opts),
    (runId) => pythonRunner.cancelRun(runId),
    async (text, hint, commit) => {
      const res = await parseNaturalCapture(store.getSettings().ai, text, hint)
      if (commit && res.items.length > 0) {
        for (const item of res.items) {
          if (item.kind === 'todo') {
            store.createTodo({
              title: item.title,
              notes: item.content,
              dueAt: item.remindAt,
              remindAt: item.remindAt,
              priority: item.priority ?? 'medium',
              repeat: item.repeat ?? 'none',
              repeatIntervalMinutes: item.repeatIntervalMinutes,
              cronExpression: item.cronExpression,
              tags: item.tags ?? []
            })
          } else {
            store.createNote({
              title: item.title,
              content: item.content || item.title,
              category: item.category ?? 'daily',
              tags: item.tags ?? [],
              source: 'ai'
            })
          }
        }
      }
      return res
    },
    () => windows.syncOverlayVisibility()
  )
  resolveGatewayUrl = () => gateway.getStatus().baseUrl
  remoteChannels = new RemoteChannelManager(store, gateway, () => broadcastState())
  tray = new DeskPulseTray(store, {
    openDashboard: (tab) => windows.openDashboard(tab),
    openCapture: () => windows.openCaptureWindow(),
    setDisplayMode: (mode) => {
      store.updateSettings({ displayMode: mode })
      windows.syncOverlaySettings()
    },
    triggerTestNotification: () => triggerSampleNotification(),
    toggleSound: () => {
      const cur = store.getSettings().soundEnabled
      store.updateSettings({ soundEnabled: !cur })
    },
    toggleAlwaysOnTop: () => {
      const cur = store.getSettings().alwaysOnTop
      store.updateSettings({ alwaysOnTop: !cur })
      windows.syncOverlaySettings()
    },
    setDndMinutes: (minutes) => {
      const prevDnd = store.getSettings().dnd
      if (minutes === null) {
        store.updateSettings({ dnd: { ...prevDnd, enabled: false, until: undefined } })
        windows.onDndEnded()
      } else if (minutes === 0) {
        store.updateSettings({ dnd: { ...prevDnd, enabled: true, until: undefined } })
        windows.syncOverlayVisibility()
      } else {
        const until = new Date(Date.now() + minutes * 60_000).toISOString()
        store.updateSettings({ dnd: { ...prevDnd, enabled: true, until } })
        windows.syncOverlayVisibility()
      }
    },
    resetOverlayPosition: () => windows.resetOverlayPosition(),
    quit: () => {
      windows.setQuitting(true)
      app.quit()
    }
  })

  store.on('change', () => broadcastState())
  store.on('notification:created', (item: NotificationItem) => windows.onNotificationCreated(item))
  store.on('notification:resolved', () => windows.syncOverlayVisibility())

  setupIpc()
  await gateway.start()
  writeRuntimeDiscoveryFile()
  remoteChannels.start()
  scheduler.start()
  tray.init()
  registerAppShortcut(store.getSettings().globalShortcut)

  windows.attachScreenListeners()
  if (process.platform === 'linux') {
    // Give Linux X11/Wayland compositor a brief moment to initialize RGBA visuals before showing transparent overlays
    setTimeout(() => {
      windows.createOverlayWindows()
    }, 250)
  } else {
    windows.createOverlayWindows()
  }
  // Open dashboard on startup unless --background flag is passed
  if (!process.argv.includes('--background')) {
    windows.openDashboard('notifications')
  }
  })
}

app.on('activate', () => {
  windows?.openDashboard()
})

app.on('before-quit', async () => {
  windows?.setQuitting(true)
  windows?.detachScreenListeners()
  globalShortcut.unregisterAll()
  remoteChannels?.stop()
  scheduler?.stop()
  pythonRunner?.stopAll()
  tray?.destroy()
  removeRuntimeDiscoveryFile()
  await gateway?.stop()
})

app.on('window-all-closed', () => {
  // Keep running in system tray across Windows, macOS & Linux
})
