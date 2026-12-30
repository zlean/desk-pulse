import { powerMonitor } from 'electron'
import type {
  NotificationAction,
  NotificationItem,
  NotificationUrgency,
  ScriptRunRecord,
  TodoItem,
  TriggerTodoOptions,
  TriggerTodoResult
} from '@shared/types'
import type { DeskPulseStore } from './store'
import type { PythonScriptRunner } from './pythonRunner'

function formatDuration(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`
}

function clipForNotification(text: string, maxLen = 1100): string {
  const clean = text.trim()
  if (!clean) return ''
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, maxLen)}…（完整输出请在「待办与定时任务」日志中查看）`
}

function buildScriptSummaryMessage(todo: TodoItem, run: ScriptRunRecord, includeNotes = true): string {
  const parts: string[] = []
  if (includeNotes && todo.notes?.trim()) {
    parts.push(todo.notes.trim())
  }

  const dur = formatDuration(run.durationMs)
  if (run.status === 'success') {
    parts.push(`Python 脚本「${run.scriptLabel}」执行成功${dur ? `（耗时 ${dur}）` : ''}`)
    const out = clipForNotification(run.stdout)
    if (out) parts.push(out)
  } else if (run.status === 'timeout') {
    parts.push(`Python 脚本「${run.scriptLabel}」执行超时${dur ? `（${dur}）` : ''}`)
    if (run.error) parts.push(run.error)
    const errOut = clipForNotification(run.stderr || run.stdout, 700)
    if (errOut) parts.push(errOut)
  } else if (run.status === 'cancelled') {
    parts.push(`Python 脚本「${run.scriptLabel}」已手动停止`)
  } else {
    parts.push(
      `Python 脚本「${run.scriptLabel}」执行失败${
        run.exitCode !== undefined && run.exitCode !== null ? `（exit ${run.exitCode}）` : ''
      }${dur ? ` · 耗时 ${dur}` : ''}`
    )
    if (run.error) parts.push(run.error)
    const errOut = clipForNotification(run.stderr || run.stdout, 700)
    if (errOut) parts.push(errOut)
  }

  return parts.join('\n\n')
}

export class DeskPulseScheduler {
  private timer: NodeJS.Timeout | null = null
  private readonly store: DeskPulseStore
  private readonly pythonRunner: PythonScriptRunner
  private readonly getGatewayBaseUrl: () => string
  private readonly onDndExpired?: () => void
  private readonly handleSystemResume = (): void => {
    // After long sleep/hibernation, fast-forward stale (>15 min overdue) repeating pure reminders
    // so waking the laptop at night doesn't fire a burst of outdated reminders.
    const nowMs = Date.now()
    const STALE_MISFIRE_MS = 15 * 60_000
    for (const todo of this.store.getTodos()) {
      if (todo.completed || todo.paused || todo.repeat === 'none' || todo.script?.enabled) continue
      if (!todo.remindAt || todo.remindedAt) continue
      const remindMs = new Date(todo.remindAt).getTime()
      if (!Number.isNaN(remindMs) && nowMs - remindMs > STALE_MISFIRE_MS) {
        this.store.advanceScheduledTodo(todo.id)
      }
    }
  }

  constructor(
    store: DeskPulseStore,
    pythonRunner: PythonScriptRunner,
    getGatewayBaseUrl: () => string,
    onDndExpired?: () => void
  ) {
    this.store = store
    this.pythonRunner = pythonRunner
    this.getGatewayBaseUrl = getGatewayBaseUrl
    this.onDndExpired = onDndExpired

    this.store.on('notification:resolved', (item: NotificationItem) => {
      if (item.todoId && item.response?.actionId === 'rerun_script') {
        void this.triggerTodo(item.todoId, {
          mode: 'script_only',
          triggerSource: 'retry'
        })
      }
    })
  }

  start(): void {
    if (this.timer) return
    try {
      powerMonitor.on('resume', this.handleSystemResume)
    } catch {}
    this.timer = setInterval(() => this.tick(), 1000)
    this.tick()
  }

  stop(): void {
    if (!this.timer) return
    try {
      powerMonitor.removeListener('resume', this.handleSystemResume)
    } catch {}
    clearInterval(this.timer)
    this.timer = null
  }

  private getTodoUrgency(todo: TodoItem): NotificationUrgency {
    return todo.priority === 'high' ? 'urgent' : todo.priority === 'medium' ? 'high' : 'normal'
  }

  private buildTodoActions(todo: TodoItem, autoAdvanced: boolean, hasScript: boolean): NotificationAction[] {
    if (autoAdvanced && hasScript) {
      return [
        { id: 'ack', label: '知道了', style: 'primary' },
        { id: 'rerun_script', label: '重跑脚本', style: 'secondary' }
      ]
    }
    if (hasScript) {
      return [
        { id: 'todo_complete', label: '已完成', style: 'success' },
        { id: 'snooze_10', label: '10分钟后', style: 'secondary' },
        { id: 'rerun_script', label: '重跑脚本', style: 'secondary' }
      ]
    }
    if (autoAdvanced || todo.repeat !== 'none') {
      return [
        { id: 'ack', label: '知道了', style: 'success' },
        { id: 'snooze_10', label: '10分钟后', style: 'secondary' },
        { id: 'snooze_30', label: '30分钟后', style: 'secondary' }
      ]
    }
    return [
      { id: 'todo_complete', label: '已完成', style: 'success' },
      { id: 'snooze_10', label: '10分钟后', style: 'secondary' },
      { id: 'snooze_30', label: '30分钟后', style: 'secondary' }
    ]
  }

  private handlePostScriptNotifications(
    todo: TodoItem,
    finalRun: ScriptRunRecord,
    alreadyNotifiedMain: boolean
  ): void {
    const script = todo.script
    if (!script) return

    if (
      (finalRun.status === 'failed' || finalRun.status === 'timeout') &&
      script.notifyOnFailure !== false
    ) {
      this.store.createNotification({
        source: 'Python 脚本告警',
        title: `${todo.title} · 脚本执行失败`,
        message: buildScriptSummaryMessage(todo, finalRun, false),
        urgency: 'urgent',
        todoId: todo.id,
        scriptRunId: finalRun.id,
        interaction: {
          type: 'single_select',
          actions: [
            { id: 'ack', label: '知道了', style: 'primary' },
            { id: 'rerun_script', label: '重试脚本', style: 'secondary' }
          ]
        }
      })
      return
    }

    if (finalRun.status === 'success' && script.notifyOnComplete && alreadyNotifiedMain) {
      this.store.createNotification({
        source: 'Python 脚本完成',
        title: `${todo.title} · 脚本执行完成`,
        message: buildScriptSummaryMessage(todo, finalRun, false),
        urgency: 'normal',
        todoId: todo.id,
        scriptRunId: finalRun.id,
        interaction: {
          type: 'single_select',
          actions: [
            { id: 'ack', label: '知道了', style: 'primary' },
            { id: 'rerun_script', label: '再次运行', style: 'secondary' }
          ]
        }
      })
    } else if (finalRun.status === 'success' && script.notifyOnComplete && !alreadyNotifiedMain) {
      this.store.createNotification({
        source: 'Python 脚本完成',
        title: todo.title,
        message: buildScriptSummaryMessage(todo, finalRun, true),
        urgency: this.getTodoUrgency(todo),
        todoId: todo.id,
        scriptRunId: finalRun.id,
        interaction: {
          type: 'single_select',
          actions: [
            { id: 'ack', label: '知道了', style: 'primary' },
            { id: 'rerun_script', label: '再次运行', style: 'secondary' }
          ]
        }
      })
    }
  }

  /**
   * Manually or programmatically triggers a Todo task without altering its upcoming schedule.
   */
  async triggerTodo(
    todoId: string,
    options: TriggerTodoOptions = {}
  ): Promise<TriggerTodoResult> {
    const todo = this.store.getTodo(todoId)
    if (!todo) {
      return { ok: false, todoId, error: '未找到指定任务' }
    }

    const mode = options.mode ?? 'full'
    const triggerSource = options.triggerSource ?? 'manual'
    const wait = Boolean(options.wait)

    if (mode === 'script_only') {
      if (!todo.script?.enabled) {
        return { ok: false, todoId, error: '该任务尚未开启 Python 脚本' }
      }
      const started = this.pythonRunner.startTodoScript(
        todo,
        triggerSource,
        this.getGatewayBaseUrl()
      )
      if (triggerSource === 'retry') {
        void started.completion.then((finalRun) => {
          this.handlePostScriptNotifications(todo, finalRun, false)
        })
      }
      const scriptRun = wait ? await started.completion : started.run
      return {
        ok: scriptRun.status !== 'failed' && scriptRun.status !== 'timeout',
        todoId: todo.id,
        scriptRun,
        error: scriptRun.error
      }
    }

    return this.executeTodo(todo, triggerSource, false, wait)
  }

  private async executeTodo(
    todo: TodoItem,
    triggerSource: 'schedule' | 'manual' | 'retry' | 'api',
    isScheduledTick: boolean,
    wait: boolean
  ): Promise<TriggerTodoResult> {
    const hasScript = Boolean(todo.script?.enabled)
    const urgency = this.getTodoUrgency(todo)

    if (!hasScript) {
      const autoAdvanced = isScheduledTick && todo.repeat !== 'none'
      if (isScheduledTick) {
        if (autoAdvanced) {
          this.store.advanceScheduledTodo(todo.id)
          this.store.supersedePendingTodoReminders(todo.id)
        } else {
          this.store.markTodoReminded(todo.id)
        }
      }
      const notif = this.store.createNotification({
        source: todo.repeat !== 'none' ? '周期提醒' : 'Todo 提醒',
        title: todo.title,
        message: todo.notes || '你设定的待办提醒时间已到，请及时处理。',
        urgency,
        todoId: todo.id,
        interaction: {
          type: 'single_select',
          actions: this.buildTodoActions(todo, autoAdvanced, false)
        }
      })
      return { ok: true, todoId: todo.id, notificationId: notif.id }
    }

    // Advance repeating script tasks immediately on scheduled trigger so unattended cycles keep running
    const autoAdvanced = isScheduledTick && todo.repeat !== 'none'
    if (isScheduledTick) {
      this.store.advanceScheduledTodo(todo.id)
    }

    const script = todo.script!
    const triggerMode = script.triggerMode ?? 'notify_and_run'
    const started = this.pythonRunner.startTodoScript(
      todo,
      triggerSource,
      this.getGatewayBaseUrl()
    )

    if (triggerMode === 'notify_and_run') {
      const baseNote = todo.notes?.trim()
      const scriptHint = `已同步触发 Python 脚本：${started.run.scriptLabel}`
      const notif = this.store.createNotification({
        source: '定时任务',
        title: todo.title,
        message: baseNote ? `${baseNote}\n\n${scriptHint}` : scriptHint,
        urgency,
        todoId: todo.id,
        scriptRunId: started.run.id,
        interaction: {
          type: 'single_select',
          actions: this.buildTodoActions(todo, autoAdvanced, true)
        }
      })

      const settledPromise = started.completion.then((finalRun) => {
        this.handlePostScriptNotifications(todo, finalRun, true)
        return finalRun
      })

      const scriptRun = wait ? await settledPromise : started.run
      return {
        ok: wait ? scriptRun.status === 'success' : true,
        todoId: todo.id,
        notificationId: notif.id,
        scriptRun,
        error: wait ? scriptRun.error : undefined
      }
    }

    if (triggerMode === 'run_then_notify') {
      const runAndNotify = started.completion.then((finalRun) => {
        const notif = this.store.createNotification({
          source: '定时任务',
          title: todo.title,
          message: buildScriptSummaryMessage(todo, finalRun, true),
          urgency: finalRun.status === 'success' ? urgency : 'urgent',
          todoId: todo.id,
          scriptRunId: finalRun.id,
          interaction: {
            type: 'single_select',
            actions: this.buildTodoActions(todo, autoAdvanced, true)
          }
        })
        return { finalRun, notificationId: notif.id }
      })

      if (wait) {
        const { finalRun, notificationId } = await runAndNotify
        return {
          ok: finalRun.status === 'success',
          todoId: todo.id,
          notificationId,
          scriptRun: finalRun,
          error: finalRun.error
        }
      }

      void runAndNotify
      return {
        ok: true,
        todoId: todo.id,
        scriptRun: started.run
      }
    }

    // script_only mode
    const settledPromise = started.completion.then((finalRun) => {
      this.handlePostScriptNotifications(todo, finalRun, false)
      return finalRun
    })

    const scriptRun = wait ? await settledPromise : started.run
    return {
      ok: scriptRun.status !== 'failed' && scriptRun.status !== 'timeout',
      todoId: todo.id,
      scriptRun,
      error: scriptRun.error
    }
  }

  private tick(): void {
    const nowMs = Date.now()

    // 0. Auto-expire timed DND & wake snoozed notifications
    if (this.store.expireDndIfNeeded(nowMs)) {
      this.onDndExpired?.()
    }
    this.store.wakeSnoozedNotifications(nowMs)

    // 1. Expire timed-out pending notifications (both async and orphaned sync notifications)
    for (const notif of this.store.getPendingNotifications(nowMs)) {
      if (notif.expiresAt) {
        const expMs = new Date(notif.expiresAt).getTime()
        if (!Number.isNaN(expMs) && expMs <= nowMs) {
          this.store.resolveNotification(notif.id, 'timeout', {
            outcome: 'timeout',
            respondedAt: new Date(nowMs).toISOString()
          })
        }
      }
    }

    // 2. Trigger due Todo reminders & scheduled Python script tasks
    for (const todo of this.store.getTodos()) {
      if (todo.completed || todo.paused || !todo.remindAt || todo.remindedAt) continue
      const remindMs = new Date(todo.remindAt).getTime()
      if (Number.isNaN(remindMs) || remindMs > nowMs) continue

      void this.executeTodo(todo, 'schedule', true, false)
    }
  }
}
