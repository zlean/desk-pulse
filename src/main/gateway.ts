import http, { IncomingMessage, ServerResponse } from 'http'
import os from 'os'
import { URL } from 'url'
import type {
  CreateNoteInput,
  CreateNotificationInput,
  CreateTodoInput,
  GatewayStatus,
  NotificationItem,
  NotificationResponsePayload,
  RespondNotificationInput,
  TriggerTodoOptions,
  TriggerTodoResult,
  UpdateNoteInput,
  UpdateTodoInput
} from '@shared/types'
import { APP_VERSION } from '@shared/constants'
import type { DeskPulseStore } from './store'

export type TodoTriggerHandler = (
  todoId: string,
  options?: TriggerTodoOptions
) => Promise<TriggerTodoResult>

interface SyncWaiter {
  resolve: (item: NotificationItem) => void
  timer: NodeJS.Timeout
}

const MAX_BODY_BYTES = 1024 * 1024 // 1 MB
const RETRY_DELAYS_MS = [0, 2000, 6000]

export type LayoutDebugHandler = (body: {
  x?: number
  y?: number
  displayMode?: 'pet' | 'widget' | 'ghost'
  widgetPreset?: 'pulse-pill' | 'zen-clock' | 'ambient-orb'
  captureBubblePath?: string
  capturePetPath?: string
}) => Promise<unknown>

function lanPriority(ip: string): number {
  if (ip.startsWith('192.168.')) return 0
  if (ip.startsWith('10.')) return 1
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2
  if (ip.startsWith('100.')) return 3 // Tailscale / CGNAT
  if (ip.startsWith('198.18.')) return 9 // Proxy TUN virtual adapter
  return 5
}

export function detectLanUrls(port: number): string[] {
  const ips: string[] = []
  const nets = os.networkInterfaces()
  for (const entries of Object.values(nets)) {
    if (!entries) continue
    for (const net of entries) {
      if (
        net.family === 'IPv4' &&
        !net.internal &&
        net.address &&
        !net.address.startsWith('169.254.')
      ) {
        ips.push(net.address)
      }
    }
  }
  return Array.from(new Set(ips))
    .sort((a, b) => lanPriority(a) - lanPriority(b))
    .map((ip) => `http://${ip}:${port}`)
}

export class GatewayServer {
  private server: http.Server | null = null
  private status: GatewayStatus
  private syncWaiters = new Map<string, SyncWaiter>()
  private readonly store: DeskPulseStore
  private readonly onStatusChange: () => void
  private readonly layoutDebugHandler?: LayoutDebugHandler
  private readonly todoTriggerHandler?: TodoTriggerHandler

  constructor(
    store: DeskPulseStore,
    onStatusChange: () => void,
    layoutDebugHandler?: LayoutDebugHandler,
    todoTriggerHandler?: TodoTriggerHandler
  ) {
    this.store = store
    this.onStatusChange = onStatusChange
    this.layoutDebugHandler = layoutDebugHandler
    this.todoTriggerHandler = todoTriggerHandler
    const settings = store.getSettings()
    const port = settings.gatewayPort
    const host = settings.gatewayHost ?? '0.0.0.0'
    this.status = {
      running: false,
      host,
      port,
      baseUrl: `http://127.0.0.1:${port}`,
      lanUrls: host === '0.0.0.0' ? detectLanUrls(port) : []
    }

    this.store.on('notification:resolved', (item: NotificationItem) => {
      this.settleSyncWaiter(item)
      if (item.callback?.url) {
        void this.deliverCallback(item.id)
      }
    })
  }

  refreshLanUrls(): string[] {
    const nextLanUrls = this.status.host === '0.0.0.0' ? detectLanUrls(this.status.port) : []
    const changed = nextLanUrls.join(',') !== (this.status.lanUrls || []).join(',')
    this.status = {
      ...this.status,
      lanUrls: nextLanUrls
    }
    if (changed) {
      this.onStatusChange()
    }
    return nextLanUrls
  }

  getStatus(): GatewayStatus {
    return { ...this.status }
  }

  async start(port?: number, host?: '0.0.0.0' | '127.0.0.1'): Promise<GatewayStatus> {
    const settings = this.store.getSettings()
    const targetPort = port ?? settings.gatewayPort
    const targetHost = host ?? settings.gatewayHost ?? '0.0.0.0'
    await this.stop()

    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res)
      })

      server.on('error', (err: NodeJS.ErrnoException) => {
        this.server = null
        this.status = {
          running: false,
          host: targetHost,
          port: targetPort,
          baseUrl: `http://127.0.0.1:${targetPort}`,
          lanUrls: [],
          error:
            err.code === 'EADDRINUSE'
              ? `端口 ${targetPort} 已被占用，请在设置中更换端口`
              : err.message
        }
        this.onStatusChange()
        resolve(this.getStatus())
      })

      server.listen(targetPort, targetHost, () => {
        this.server = server
        this.status = {
          running: true,
          host: targetHost,
          port: targetPort,
          baseUrl: `http://127.0.0.1:${targetPort}`,
          lanUrls: targetHost === '0.0.0.0' ? detectLanUrls(targetPort) : []
        }
        this.onStatusChange()
        resolve(this.getStatus())
      })
    })
  }

  async stop(): Promise<void> {
    for (const [id, waiter] of this.syncWaiters.entries()) {
      clearTimeout(waiter.timer)
      const item = this.store.getNotification(id)
      if (item) waiter.resolve(item)
    }
    this.syncWaiters.clear()

    if (!this.server) return
    const current = this.server
    this.server = null
    await new Promise<void>((resolve) => {
      current.close(() => resolve())
    })
    this.status = {
      ...this.status,
      running: false
    }
  }

  private settleSyncWaiter(item: NotificationItem): void {
    const waiter = this.syncWaiters.get(item.id)
    if (!waiter) return
    clearTimeout(waiter.timer)
    this.syncWaiters.delete(item.id)
    waiter.resolve(item)
  }

  private waitForNotification(item: NotificationItem, timeoutSeconds: number): Promise<NotificationItem> {
    return new Promise((resolve) => {
      const ms = Math.min(Math.max(timeoutSeconds, 5), 3600) * 1000
      const timer = setTimeout(() => {
        this.syncWaiters.delete(item.id)
        const expired = this.store.resolveNotification(item.id, 'timeout', {
          outcome: 'timeout',
          respondedAt: new Date().toISOString()
        })
        resolve(expired ?? item)
      }, ms)

      this.syncWaiters.set(item.id, { resolve, timer })
    })
  }

  async deliverCallback(notificationId: string): Promise<void> {
    const item = this.store.getNotification(notificationId)
    if (!item || !item.callback?.url || !item.response) return

    const payload = {
      event: 'deskpulse.notification.response',
      notificationId: item.id,
      source: item.source,
      title: item.title,
      status: item.status,
      response: item.response,
      metadata: item.callback.metadata ?? item.metadata ?? {},
      timestamp: new Date().toISOString()
    }

    const method = item.callback.method ?? 'POST'
    const customHeaders = item.callback.headers ?? {}

    for (let i = 0; i < RETRY_DELAYS_MS.length; i++) {
      const delay = RETRY_DELAYS_MS[i]
      if (delay > 0) {
        await new Promise((r) => setTimeout(r, delay))
      }

      const attemptNum = (this.store.getNotification(notificationId)?.callbackDelivery.attempts ?? 0) + 1
      this.store.updateCallbackDelivery(notificationId, {
        status: 'pending',
        attempts: attemptNum,
        lastAttemptAt: new Date().toISOString()
      })

      try {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 12000)

        const resp = await fetch(item.callback.url, {
          method,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': `DeskPulse/${APP_VERSION}`,
            'X-DeskPulse-Event': 'notification.response',
            'X-DeskPulse-Notification-Id': item.id,
            ...customHeaders
          },
          body: JSON.stringify(payload),
          signal: controller.signal
        })
        clearTimeout(timeout)

        const text = (await resp.text()).slice(0, 300)
        if (resp.ok) {
          this.store.updateCallbackDelivery(notificationId, {
            status: 'delivered',
            lastStatusCode: resp.status,
            lastError: undefined,
            deliveredAt: new Date().toISOString(),
            responsePreview: text || `${resp.status} OK`
          })
          return
        }

        this.store.updateCallbackDelivery(notificationId, {
          status: i === RETRY_DELAYS_MS.length - 1 ? 'failed' : 'pending',
          lastStatusCode: resp.status,
          lastError: `HTTP ${resp.status}${text ? `: ${text}` : ''}`,
          responsePreview: text
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.store.updateCallbackDelivery(notificationId, {
          status: i === RETRY_DELAYS_MS.length - 1 ? 'failed' : 'pending',
          lastError: message
        })
      }
    }
  }

  private setCorsHeaders(res: ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-DeskPulse-Token')
  }

  private sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
    if (res.writableEnded) return
    this.setCorsHeaders(res)
    res.statusCode = statusCode
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(data))
  }

  private checkAuth(req: IncomingMessage, pathname: string): boolean {
    if (pathname === '/api/v1/health' || pathname === '/api/v1/debug/callback-echo') {
      return true
    }
    const settings = this.store.getSettings()
    if (!settings.gatewayAuthEnabled || !settings.gatewayToken) {
      return true
    }
    const authHeader = req.headers.authorization ?? ''
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    const customToken =
      typeof req.headers['x-deskpulse-token'] === 'string'
        ? req.headers['x-deskpulse-token'].trim()
        : ''
    return bearer === settings.gatewayToken || customToken === settings.gatewayToken
  }

  private readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let total = 0

      req.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > MAX_BODY_BYTES) {
          reject(new Error('Request body too large'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (chunks.length === 0) {
          resolve({} as T)
          return
        }
        try {
          const text = Buffer.concat(chunks).toString('utf-8')
          resolve(JSON.parse(text) as T)
        } catch {
          reject(new Error('Invalid JSON request body'))
        }
      })
      req.on('error', reject)
    })
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.setCorsHeaders(res)
    const method = (req.method ?? 'GET').toUpperCase()
    if (method === 'OPTIONS') {
      res.statusCode = 204
      res.end()
      return
    }

    const url = new URL(req.url ?? '/', this.status.baseUrl)
    const pathname = url.pathname.replace(/\/+$/, '') || '/'

    if (!this.checkAuth(req, pathname)) {
      this.sendJson(res, 401, {
        ok: false,
        error: 'Unauthorized: missing or invalid DeskPulse API token'
      })
      return
    }

    try {
      // Health
      if (method === 'GET' && pathname === '/api/v1/health') {
        const settings = this.store.getSettings()
        this.refreshLanUrls()
        this.sendJson(res, 200, {
          ok: true,
          name: 'DeskPulse',
          version: APP_VERSION,
          host: this.status.host,
          port: this.status.port,
          lanUrls: this.status.lanUrls,
          displayMode: settings.displayMode,
          authEnabled: settings.gatewayAuthEnabled,
          pendingNotifications: this.store.getPendingNotifications().length,
          activeTodos: this.store.getTodos().filter((t) => !t.completed).length,
          scriptTasks: this.store.getTodos().filter((t) => !t.completed && t.script?.enabled).length,
          notesCount: this.store.getNotes().length
        })
        return
      }

      // Env-gated automated layout test hook (strictly disabled in normal runs)
      if (
        method === 'POST' &&
        pathname === '/api/v1/debug/layout' &&
        this.layoutDebugHandler
      ) {
        const body = await this.readJsonBody<Parameters<LayoutDebugHandler>[0]>(req)
        const result = await this.layoutDebugHandler(body)
        this.sendJson(res, 200, { ok: true, ...(result as Record<string, unknown>) })
        return
      }

      // Debug callback echo receiver
      if (
        (method === 'POST' || method === 'PUT' || method === 'PATCH') &&
        pathname === '/api/v1/debug/callback-echo'
      ) {
        const body = await this.readJsonBody(req)
        const headers: Record<string, string> = {}
        for (const [key, val] of Object.entries(req.headers)) {
          if (typeof val === 'string') headers[key] = val
        }
        const record = this.store.addCallbackEcho({
          method,
          path: pathname,
          headers,
          body
        })
        this.sendJson(res, 200, {
          ok: true,
          echoed: true,
          echoId: record.id,
          receivedAt: record.receivedAt
        })
        return
      }

      // Notify endpoint (supports async callback & sync blocking wait)
      if (method === 'POST' && pathname === '/api/v1/notify') {
        const body = await this.readJsonBody<CreateNotificationInput>(req)
        if (!body.title || typeof body.title !== 'string' || !body.title.trim()) {
          this.sendJson(res, 400, { ok: false, error: '`title` is required' })
          return
        }
        if (!body.message || typeof body.message !== 'string' || !body.message.trim()) {
          this.sendJson(res, 400, { ok: false, error: '`message` is required' })
          return
        }

        const waitForResponse = Boolean(body.waitForResponse)
        const timeoutSeconds =
          typeof body.timeoutSeconds === 'number' && body.timeoutSeconds > 0
            ? body.timeoutSeconds
            : waitForResponse
              ? 300
              : undefined

        const item = this.store.createNotification({
          ...body,
          waitForResponse,
          timeoutSeconds
        })

        if (!waitForResponse) {
          this.sendJson(res, 202, {
            ok: true,
            id: item.id,
            status: item.status,
            createdAt: item.createdAt,
            expiresAt: item.expiresAt,
            pollUrl: `${this.status.baseUrl}/api/v1/notifications/${item.id}`
          })
          return
        }

        const onClose = (): void => {
          if (res.writableEnded) return
          const waiter = this.syncWaiters.get(item.id)
          if (waiter) {
            clearTimeout(waiter.timer)
            this.syncWaiters.delete(item.id)
          }
        }
        res.once('close', onClose)

        const settled = await this.waitForNotification(item, timeoutSeconds ?? 300)
        res.off('close', onClose)

        this.sendJson(res, 200, {
          ok: true,
          id: settled.id,
          status: settled.status,
          response: settled.response ?? null,
          metadata: settled.metadata ?? {}
        })
        return
      }

      // List notifications
      if (method === 'GET' && pathname === '/api/v1/notifications') {
        const statusFilter = url.searchParams.get('status')
        const limit = Math.min(Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 200)
        let list = this.store.getNotifications()
        if (statusFilter) {
          list = list.filter((n) => n.status === statusFilter)
        }
        this.sendJson(res, 200, { ok: true, items: list.slice(0, limit) })
        return
      }

      // Single notification routes
      const notifMatch = pathname.match(/^\/api\/v1\/notifications\/([^/]+)(?:\/(respond|cancel))?$/)
      if (notifMatch) {
        const [, id, subAction] = notifMatch
        if (method === 'GET' && !subAction) {
          const item = this.store.getNotification(id)
          if (!item) {
            this.sendJson(res, 404, { ok: false, error: 'Notification not found' })
            return
          }
          this.sendJson(res, 200, { ok: true, item })
          return
        }

        if (method === 'POST' && subAction === 'respond') {
          const existing = this.store.getNotification(id)
          if (!existing) {
            this.sendJson(res, 404, { ok: false, error: 'Notification not found' })
            return
          }
          if (existing.status !== 'pending') {
            this.sendJson(res, 409, {
              ok: false,
              error: `Notification already resolved with status "${existing.status}"`,
              item: existing
            })
            return
          }
          const body = await this.readJsonBody<Omit<RespondNotificationInput, 'id'>>(req)
          const item = this.store.respondNotification({
            id,
            outcome: body.outcome ?? 'responded',
            actionId: body.actionId,
            selectedIds: body.selectedIds,
            text: body.text,
            snoozeMinutes: body.snoozeMinutes
          })
          this.sendJson(res, 200, { ok: true, item })
          return
        }

        if (method === 'POST' && subAction === 'cancel') {
          const cancelResponse: NotificationResponsePayload = {
            outcome: 'cancelled',
            respondedAt: new Date().toISOString()
          }
          const item = this.store.resolveNotification(id, 'cancelled', cancelResponse)
          if (!item) {
            this.sendJson(res, 404, { ok: false, error: 'Notification not found' })
            return
          }
          this.sendJson(res, 200, { ok: true, item })
          return
        }
      }

      // Todos API
      if (method === 'GET' && pathname === '/api/v1/todos') {
        const completedParam = url.searchParams.get('completed')
        let todos = this.store.getTodos()
        if (completedParam === 'true') todos = todos.filter((t) => t.completed)
        if (completedParam === 'false') todos = todos.filter((t) => !t.completed)
        this.sendJson(res, 200, { ok: true, items: todos })
        return
      }

      if (method === 'POST' && pathname === '/api/v1/todos') {
        const body = await this.readJsonBody<CreateTodoInput>(req)
        if (!body.title || typeof body.title !== 'string' || !body.title.trim()) {
          this.sendJson(res, 400, { ok: false, error: '`title` is required' })
          return
        }
        const item = this.store.createTodo(body)
        this.sendJson(res, 201, { ok: true, item })
        return
      }

      const todoRunMatch = pathname.match(/^\/api\/v1\/todos\/([^/]+)\/run$/)
      if (todoRunMatch && method === 'POST') {
        const [, id] = todoRunMatch
        if (!this.todoTriggerHandler) {
          this.sendJson(res, 503, { ok: false, error: 'Scheduler not ready' })
          return
        }
        const body = await this.readJsonBody<{
          mode?: 'full' | 'script_only'
          wait?: boolean
        }>(req)
        const modeParam = url.searchParams.get('mode')
        const waitParam = url.searchParams.get('wait')
        const mode =
          body.mode === 'script_only' || modeParam === 'script_only' || modeParam === 'script'
            ? 'script_only'
            : 'full'
        const wait = Boolean(body.wait ?? (waitParam === 'true' || waitParam === '1'))
        const result = await this.todoTriggerHandler(id, {
          mode,
          triggerSource: 'api',
          wait
        })
        if (!result.ok && result.error === '未找到指定任务') {
          this.sendJson(res, 404, result)
          return
        }
        this.sendJson(res, wait ? 200 : 202, result)
        return
      }

      const todoMatch = pathname.match(/^\/api\/v1\/todos\/([^/]+)$/)
      if (todoMatch) {
        const [, id] = todoMatch
        if (method === 'GET') {
          const item = this.store.getTodo(id)
          if (!item) {
            this.sendJson(res, 404, { ok: false, error: 'Todo not found' })
            return
          }
          this.sendJson(res, 200, { ok: true, item })
          return
        }
        if (method === 'PATCH') {
          const body = await this.readJsonBody<Omit<UpdateTodoInput, 'id'>>(req)
          const item = this.store.updateTodo({ ...body, id })
          if (!item) {
            this.sendJson(res, 404, { ok: false, error: 'Todo not found' })
            return
          }
          this.sendJson(res, 200, { ok: true, item })
          return
        }
        if (method === 'DELETE') {
          const deleted = this.store.deleteTodo(id)
          this.sendJson(res, deleted ? 200 : 404, { ok: deleted })
          return
        }
      }

      // Script Runs Audit API
      if (method === 'GET' && pathname === '/api/v1/script-runs') {
        const todoId = url.searchParams.get('todoId') || undefined
        const limit = Math.min(Number.parseInt(url.searchParams.get('limit') ?? '30', 10) || 30, 100)
        const items = this.store.getScriptRuns(todoId).slice(0, limit)
        this.sendJson(res, 200, { ok: true, items })
        return
      }

      // Notes / Daily Journal API
      if (method === 'GET' && pathname === '/api/v1/notes') {
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
        const category = url.searchParams.get('category')
        let notes = this.store.getNotes()
        if (category) notes = notes.filter((n) => n.category === category)
        if (q) {
          notes = notes.filter(
            (n) =>
              n.content.toLowerCase().includes(q) ||
              (n.title ?? '').toLowerCase().includes(q) ||
              n.tags.some((t) => t.toLowerCase().includes(q))
          )
        }
        this.sendJson(res, 200, { ok: true, items: notes })
        return
      }

      if (method === 'POST' && pathname === '/api/v1/notes') {
        const body = await this.readJsonBody<CreateNoteInput>(req)
        if (!body.content || typeof body.content !== 'string' || !body.content.trim()) {
          this.sendJson(res, 400, { ok: false, error: '`content` is required' })
          return
        }
        const item = this.store.createNote({
          ...body,
          source: body.source ?? 'api'
        })
        this.sendJson(res, 201, { ok: true, item })
        return
      }

      const noteMatch = pathname.match(/^\/api\/v1\/notes\/([^/]+)$/)
      if (noteMatch) {
        const [, id] = noteMatch
        if (method === 'PATCH') {
          const body = await this.readJsonBody<Omit<UpdateNoteInput, 'id'>>(req)
          const item = this.store.updateNote({ ...body, id })
          if (!item) {
            this.sendJson(res, 404, { ok: false, error: 'Note not found' })
            return
          }
          this.sendJson(res, 200, { ok: true, item })
          return
        }
        if (method === 'DELETE') {
          const deleted = this.store.deleteNote(id)
          this.sendJson(res, deleted ? 200 : 404, { ok: deleted })
          return
        }
      }

      this.sendJson(res, 404, { ok: false, error: `Route not found: ${method} ${pathname}` })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error'
      this.sendJson(res, 400, { ok: false, error: message })
    }
  }
}
