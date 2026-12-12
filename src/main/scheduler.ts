import type { NotificationUrgency } from '@shared/types'
import type { DeskPulseStore } from './store'

export class DeskPulseScheduler {
  private timer: NodeJS.Timeout | null = null
  private readonly store: DeskPulseStore

  constructor(store: DeskPulseStore) {
    this.store = store
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), 1000)
    this.tick()
  }

  stop(): void {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = null
  }

  private tick(): void {
    const nowMs = Date.now()

    // 1. Expire timed-out async pending notifications
    for (const notif of this.store.getPendingNotifications()) {
      if (notif.waitMode === 'async' && notif.expiresAt) {
        const expMs = new Date(notif.expiresAt).getTime()
        if (!Number.isNaN(expMs) && expMs <= nowMs) {
          this.store.resolveNotification(notif.id, 'timeout', {
            outcome: 'timeout',
            respondedAt: new Date(nowMs).toISOString()
          })
        }
      }
    }

    // 2. Trigger due Todo reminders
    for (const todo of this.store.getTodos()) {
      if (todo.completed || !todo.remindAt || todo.remindedAt) continue
      const remindMs = new Date(todo.remindAt).getTime()
      if (Number.isNaN(remindMs) || remindMs > nowMs) continue

      this.store.markTodoReminded(todo.id)

      const urgency: NotificationUrgency =
        todo.priority === 'high' ? 'urgent' : todo.priority === 'medium' ? 'high' : 'normal'

      this.store.createNotification({
        source: 'Todo 提醒',
        title: todo.title,
        message: todo.notes || '你设定的待办提醒时间已到，请及时处理。',
        urgency,
        todoId: todo.id,
        interaction: {
          type: 'single_select',
          actions: [
            { id: 'todo_complete', label: '已完成', style: 'success' },
            { id: 'snooze_10', label: '10分钟后', style: 'secondary' },
            { id: 'snooze_30', label: '30分钟后', style: 'secondary' }
          ]
        }
      })
    }
  }
}
