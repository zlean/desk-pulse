import crypto from 'crypto'
import http, { IncomingMessage, ServerResponse } from 'http'
import os from 'os'
import { URL } from 'url'
import type {
  AiParseResult,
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
import { parseCronExpression } from '@shared/schedule'
import type { DeskPulseStore } from './store'

export type TodoTriggerHandler = (
  todoId: string,
  options?: TriggerTodoOptions
) => Promise<TriggerTodoResult>

export type ScriptCancelHandler = (runId: string) => boolean

export type AiCaptureHandler = (
  text: string,
  hint?: 'auto' | 'todo' | 'note',
  commit?: boolean
) => Promise<AiParseResult>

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

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function isLoopbackRemote(req: IncomingMessage): boolean {
  const addr = req.socket?.remoteAddress || ''
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

function isAllowedCorsOrigin(origin: string): boolean {
  const clean = origin.trim()
  if (!clean) return false
  if (clean === 'null' || clean.startsWith('file://') || clean.startsWith('app://')) {
    return true
  }
  try {
    const parsed = new URL(clean)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '::1' ||
        parsed.hostname === '[::1]')
    )
  } catch {
    return false
  }
}

class HttpPayloadTooLargeError extends Error {
  constructor() {
    super('Request body too large')
  }
}

export class GatewayServer {
  private server: http.Server | null = null
  private status: GatewayStatus
  private syncWaiters = new Map<string, SyncWaiter>()
  private deliveringCallbacks = new Set<string>()
  private readonly store: DeskPulseStore
  private readonly onStatusChange: () => void
  private readonly layoutDebugHandler?: LayoutDebugHandler
  private readonly todoTriggerHandler?: TodoTriggerHandler
  private readonly scriptCancelHandler?: ScriptCancelHandler
  private readonly aiCaptureHandler?: AiCaptureHandler
  private readonly onDndChanged?: () => void

  constructor(
    store: DeskPulseStore,
    onStatusChange: () => void,
    layoutDebugHandler?: LayoutDebugHandler,
    todoTriggerHandler?: TodoTriggerHandler,
    scriptCancelHandler?: ScriptCancelHandler,
    aiCaptureHandler?: AiCaptureHandler,
    onDndChanged?: () => void
  ) {
    this.store = store
    this.onStatusChange = onStatusChange
    this.layoutDebugHandler = layoutDebugHandler
    this.todoTriggerHandler = todoTriggerHandler
    this.scriptCancelHandler = scriptCancelHandler
    this.aiCaptureHandler = aiCaptureHandler
    this.onDndChanged = onDndChanged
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
      if (typeof current.closeAllConnections === 'function') {
        current.closeAllConnections()
      }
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
    if (this.deliveringCallbacks.has(notificationId)) return
    const item = this.store.getNotification(notificationId)
    if (!item || !item.callback?.url || !item.response) return

    if (!/^https?:\/\//i.test(item.callback.url.trim())) {
      this.store.updateCallbackDelivery(notificationId, {
        status: 'failed',
        lastError: '无效的回调地址（仅支持 http:// 或 https://）'
      })
      return
    }

    this.deliveringCallbacks.add(notificationId)
    try {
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
      const bodyJson = JSON.stringify(payload)
      const sigHeaders: Record<string, string> = {}
      if (item.callback.secret?.trim()) {
        const ts = String(Math.floor(Date.now() / 1000))
        const hmac = crypto
          .createHmac('sha256', item.callback.secret.trim())
          .update(`${ts}.${bodyJson}`)
          .digest('hex')
        sigHeaders['X-DeskPulse-Timestamp'] = ts
        sigHeaders['X-DeskPulse-Signature'] = `sha256=${hmac}`
      }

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

        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 12000)
        try {
          const resp = await fetch(item.callback.url, {
            method,
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': `DeskPulse/${APP_VERSION}`,
              'X-DeskPulse-Event': 'notification.response',
              'X-DeskPulse-Notification-Id': item.id,
              ...sigHeaders,
              ...customHeaders
            },
            body: bodyJson,
            signal: controller.signal
          })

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

          const isTerminal4xx =
            resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429
          this.store.updateCallbackDelivery(notificationId, {
            status: isTerminal4xx || i === RETRY_DELAYS_MS.length - 1 ? 'failed' : 'pending',
            lastStatusCode: resp.status,
            lastError: `HTTP ${resp.status}${text ? `: ${text}` : ''}`,
            responsePreview: text
          })
          if (isTerminal4xx) return
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          this.store.updateCallbackDelivery(notificationId, {
            status: i === RETRY_DELAYS_MS.length - 1 ? 'failed' : 'pending',
            lastError: message
          })
        } finally {
          clearTimeout(timeout)
        }
      }
    } finally {
      this.deliveringCallbacks.delete(notificationId)
    }
  }

  private setCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : ''
    if (origin && isAllowedCorsOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-DeskPulse-Token')
  }

  private sendJson(req: IncomingMessage, res: ServerResponse, statusCode: number, data: unknown): void {
    if (res.writableEnded) return
    this.setCorsHeaders(req, res)
    res.statusCode = statusCode
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(data))
  }

  private hasValidToken(req: IncomingMessage): boolean {
    const settings = this.store.getSettings()
    const expected = settings.gatewayToken?.trim()
    if (!expected) return false
    const authHeader = req.headers.authorization ?? ''
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    const customToken =
      typeof req.headers['x-deskpulse-token'] === 'string'
        ? req.headers['x-deskpulse-token'].trim()
        : ''
    return (
      (Boolean(bearer) && timingSafeEqualStr(bearer, expected)) ||
      (Boolean(customToken) && timingSafeEqualStr(customToken, expected))
    )
  }

  private checkAuth(req: IncomingMessage, pathname: string): boolean {
    if (pathname === '/api/v1/health' || pathname === '/api/v1/debug/callback-echo') {
      return true
    }
    const settings = this.store.getSettings()
    if (!settings.gatewayAuthEnabled || !settings.gatewayToken) {
      return true
    }
    return this.hasValidToken(req)
  }

  private readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let total = 0
      let tooLarge = false

      req.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > MAX_BODY_BYTES) {
          if (!tooLarge) {
            tooLarge = true
            reject(new HttpPayloadTooLargeError())
          }
          req.resume()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (tooLarge) return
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
      req.on('error', (err) => {
        if (!tooLarge) reject(err)
      })
    })
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.setCorsHeaders(req, res)
    const method = (req.method ?? 'GET').toUpperCase()
    if (method === 'OPTIONS') {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : ''
      res.statusCode = !origin || isAllowedCorsOrigin(origin) ? 204 : 403
      res.end()
      return
    }

    try {
      // Block cross-origin browser state-mutating requests from non-local websites unless authenticated
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : ''
      if (
        origin &&
        !isAllowedCorsOrigin(origin) &&
        method !== 'GET' &&
        method !== 'HEAD' &&
        !this.hasValidToken(req)
      ) {
        this.sendJson(req, res, 403, {
          ok: false,
          error: 'Forbidden: cross-origin browser request blocked (provide valid Bearer token)'
        })
        return
      }

      const url = new URL(req.url ?? '/', this.status.baseUrl)
      const pathname = url.pathname.replace(/\/+$/, '') || '/'
      const requestOriginBase =
        typeof req.headers.host === 'string' && req.headers.host.trim()
          ? `http://${req.headers.host.trim()}`
          : this.status.baseUrl

      if (!this.checkAuth(req, pathname)) {
        this.sendJson(req, res, 401, {
          ok: false,
          error: 'Unauthorized: missing or invalid DeskPulse API token'
        })
        return
      }

      // Health
      if (method === 'GET' && pathname === '/api/v1/health') {
        const settings = this.store.getSettings()
        this.refreshLanUrls()
        this.sendJson(req, res, 200, {
          ok: true,
          name: 'DeskPulse',
          version: APP_VERSION,
          host: this.status.host,
          port: this.status.port,
          lanUrls: this.status.lanUrls,
          mcpHttpUrl: `${requestOriginBase}/mcp`,
          displayMode: settings.displayMode,
          authEnabled: settings.gatewayAuthEnabled,
          dnd: {
            active: this.store.isDndActive(),
            enabled: Boolean(settings.dnd?.enabled),
            until: settings.dnd?.until ?? null,
            allowUrgent: settings.dnd?.allowUrgent !== false
          },
          pendingNotifications: this.store.getPendingNotifications().length,
          activeTodos: this.store.getTodos().filter((t) => !t.completed).length,
          scriptTasks: this.store.getTodos().filter((t) => !t.completed && t.script?.enabled).length,
          notesCount: this.store.getNotes().length
        })
        return
      }

      // Embedded Streamable HTTP MCP endpoint (/mcp) — zero Node.js required on client!
      if (pathname === '/mcp') {
        await this.handleHttpMcp(req, res, method)
        return
      }

      // Do Not Disturb (DND) control API
      if (pathname === '/api/v1/dnd') {
        if (method === 'GET') {
          const dnd = this.store.getSettings().dnd
          this.sendJson(req, res, 200, {
            ok: true,
            active: this.store.isDndActive(),
            enabled: Boolean(dnd?.enabled),
            until: dnd?.until ?? null,
            allowUrgent: dnd?.allowUrgent !== false
          })
          return
        }
        if (method === 'POST') {
          const body = await this.readJsonBody<{
            enabled?: boolean
            minutes?: number
            until?: string | null
            allowUrgent?: boolean
          }>(req)
          const prev = this.store.getSettings().dnd
          const enabled = body.enabled !== undefined ? Boolean(body.enabled) : true
          let until: string | undefined = prev?.until
          if (!enabled) {
            until = undefined
          } else if (typeof body.minutes === 'number' && Number.isFinite(body.minutes)) {
            until =
              body.minutes > 0
                ? new Date(Date.now() + Math.min(body.minutes, 1440) * 60_000).toISOString()
                : undefined
          } else if (body.until !== undefined) {
            until = body.until || undefined
          }
          const allowUrgent =
            body.allowUrgent !== undefined ? Boolean(body.allowUrgent) : prev?.allowUrgent !== false
          this.store.updateSettings({ dnd: { enabled, until, allowUrgent } })
          this.onDndChanged?.()
          this.sendJson(req, res, 200, {
            ok: true,
            active: this.store.isDndActive(),
            enabled,
            until: until ?? null,
            allowUrgent
          })
          return
        }
      }

      // AI Natural-Language Capture API
      if (method === 'POST' && pathname === '/api/v1/capture') {
        if (!this.aiCaptureHandler) {
          this.sendJson(req, res, 503, { ok: false, error: 'AI capture engine not ready' })
          return
        }
        const body = await this.readJsonBody<{
          text?: string
          hint?: 'auto' | 'todo' | 'note'
          commit?: boolean
        }>(req)
        if (!body.text || typeof body.text !== 'string' || !body.text.trim()) {
          this.sendJson(req, res, 400, { ok: false, error: '`text` is required' })
          return
        }
        const result = await this.aiCaptureHandler(
          body.text.trim(),
          body.hint === 'todo' || body.hint === 'note' ? body.hint : 'auto',
          Boolean(body.commit)
        )
        this.sendJson(req, res, 200, { ok: true, committed: Boolean(body.commit), ...result })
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
        this.sendJson(req, res, 200, { ok: true, ...(result as Record<string, unknown>) })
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
        this.sendJson(req, res, 200, {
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
          this.sendJson(req, res, 400, { ok: false, error: '`title` is required' })
          return
        }
        if (!body.message || typeof body.message !== 'string' || !body.message.trim()) {
          this.sendJson(req, res, 400, { ok: false, error: '`message` is required' })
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
          this.sendJson(req, res, 202, {
            ok: true,
            id: item.id,
            status: item.status,
            createdAt: item.createdAt,
            expiresAt: item.expiresAt,
            pollUrl: `${requestOriginBase}/api/v1/notifications/${item.id}`
          })
          return
        }

        const onClose = (): void => {
          if (res.writableEnded) return
          const waiter = this.syncWaiters.get(item.id)
          if (waiter) {
            clearTimeout(waiter.timer)
            this.syncWaiters.delete(item.id)
            waiter.resolve(this.store.getNotification(item.id) ?? item)
          }
        }
        res.once('close', onClose)

        const settled = await this.waitForNotification(item, timeoutSeconds ?? 300)
        res.off('close', onClose)
        if (res.writableEnded || res.destroyed) return

        this.sendJson(req, res, 200, {
          ok: true,
          id: settled.id,
          status: settled.status,
          response: settled.response ?? null,
          metadata: settled.metadata ?? {}
        })
        return
      }

      // List notifications (supports status, urgency, and text search)
      if (method === 'GET' && pathname === '/api/v1/notifications') {
        const statusFilter = url.searchParams.get('status')
        const urgencyFilter = url.searchParams.get('urgency')
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
        const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10)
        const limit = Math.max(1, Math.min(Number.isFinite(rawLimit) ? rawLimit : 50, 200))
        let list = this.store.getNotifications()
        if (statusFilter) {
          list = list.filter((n) => n.status === statusFilter)
        }
        if (urgencyFilter) {
          list = list.filter((n) => n.urgency === urgencyFilter)
        }
        if (q) {
          list = list.filter(
            (n) =>
              n.title.toLowerCase().includes(q) ||
              n.message.toLowerCase().includes(q) ||
              n.source.toLowerCase().includes(q)
          )
        }
        this.sendJson(req, res, 200, { ok: true, items: list.slice(0, limit) })
        return
      }

      // Single notification routes
      const notifMatch = pathname.match(
        /^\/api\/v1\/notifications\/([^/]+)(?:\/(respond|cancel|retry-callback))?$/
      )
      if (notifMatch) {
        const id = decodeURIComponent(notifMatch[1])
        const subAction = notifMatch[2]
        if (method === 'GET' && !subAction) {
          const item = this.store.getNotification(id)
          if (!item) {
            this.sendJson(req, res, 404, { ok: false, error: 'Notification not found' })
            return
          }
          this.sendJson(req, res, 200, { ok: true, item })
          return
        }

        if (method === 'POST' && subAction === 'retry-callback') {
          const item = this.store.getNotification(id)
          if (!item) {
            this.sendJson(req, res, 404, { ok: false, error: 'Notification not found' })
            return
          }
          if (!item.callback?.url) {
            this.sendJson(req, res, 400, { ok: false, error: 'Notification has no callback configured' })
            return
          }
          await this.deliverCallback(id)
          this.sendJson(req, res, 200, { ok: true, item: this.store.getNotification(id) })
          return
        }

        if (method === 'POST' && subAction === 'respond') {
          const existing = this.store.getNotification(id)
          if (!existing) {
            this.sendJson(req, res, 404, { ok: false, error: 'Notification not found' })
            return
          }
          if (existing.status !== 'pending') {
            this.sendJson(req, res, 409, {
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
          this.sendJson(req, res, 200, { ok: true, item })
          return
        }

        if (method === 'POST' && subAction === 'cancel') {
          const cancelResponse: NotificationResponsePayload = {
            outcome: 'cancelled',
            respondedAt: new Date().toISOString()
          }
          const item = this.store.resolveNotification(id, 'cancelled', cancelResponse)
          if (!item) {
            this.sendJson(req, res, 404, { ok: false, error: 'Notification not found' })
            return
          }
          this.sendJson(req, res, 200, { ok: true, item })
          return
        }
      }

      // Todos API
      if (method === 'GET' && pathname === '/api/v1/todos') {
        const completedParam = url.searchParams.get('completed')
        const pausedParam = url.searchParams.get('paused')
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
        let todos = this.store.getTodos()
        if (completedParam === 'true') todos = todos.filter((t) => t.completed)
        if (completedParam === 'false') todos = todos.filter((t) => !t.completed)
        if (pausedParam === 'true') todos = todos.filter((t) => Boolean(t.paused))
        if (pausedParam === 'false') todos = todos.filter((t) => !t.paused)
        if (q) {
          todos = todos.filter(
            (t) =>
              t.title.toLowerCase().includes(q) ||
              (t.notes ?? '').toLowerCase().includes(q) ||
              t.tags.some((tag) => tag.toLowerCase().includes(q))
          )
        }
        this.sendJson(req, res, 200, { ok: true, items: todos })
        return
      }

      if (method === 'POST' && pathname === '/api/v1/todos') {
        const body = await this.readJsonBody<CreateTodoInput>(req)
        if (!body.title || typeof body.title !== 'string' || !body.title.trim()) {
          this.sendJson(req, res, 400, { ok: false, error: '`title` is required' })
          return
        }
        if (body.repeat === 'cron') {
          const cronRes = parseCronExpression(body.cronExpression || '')
          if (!cronRes.valid) {
            this.sendJson(req, res, 400, { ok: false, error: cronRes.error || 'Invalid cronExpression' })
            return
          }
        }
        // Protect non-loopback LAN requests from injecting Python scripts without a valid token
        if (body.script && !isLoopbackRemote(req) && !this.hasValidToken(req)) {
          this.sendJson(req, res, 401, {
            ok: false,
            error: 'Unauthorized: remote Python script task creation requires Bearer token'
          })
          return
        }
        const item = this.store.createTodo(body)
        this.sendJson(req, res, 201, { ok: true, item })
        return
      }

      const todoRunMatch = pathname.match(/^\/api\/v1\/todos\/([^/]+)\/run$/)
      if (todoRunMatch && method === 'POST') {
        const id = decodeURIComponent(todoRunMatch[1])
        if (!this.todoTriggerHandler) {
          this.sendJson(req, res, 503, { ok: false, error: 'Scheduler not ready' })
          return
        }
        const targetTodo = this.store.getTodo(id)
        if (!targetTodo) {
          this.sendJson(req, res, 404, { ok: false, todoId: id, error: '未找到指定任务' })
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
        if (
          (targetTodo.script?.enabled || mode === 'script_only') &&
          !isLoopbackRemote(req) &&
          !this.hasValidToken(req)
        ) {
          this.sendJson(req, res, 401, {
            ok: false,
            error: 'Unauthorized: remote Python script execution requires Bearer token'
          })
          return
        }
        const wait = Boolean(body.wait ?? (waitParam === 'true' || waitParam === '1'))
        const result = await this.todoTriggerHandler(id, {
          mode,
          triggerSource: 'api',
          wait
        })
        this.sendJson(req, res, wait ? 200 : 202, result)
        return
      }

      const todoMatch = pathname.match(/^\/api\/v1\/todos\/([^/]+)$/)
      if (todoMatch) {
        const id = decodeURIComponent(todoMatch[1])
        if (method === 'GET') {
          const item = this.store.getTodo(id)
          if (!item) {
            this.sendJson(req, res, 404, { ok: false, error: 'Todo not found' })
            return
          }
          this.sendJson(req, res, 200, { ok: true, item })
          return
        }
        if (method === 'PATCH') {
          const body = await this.readJsonBody<Omit<UpdateTodoInput, 'id'>>(req)
          if (body.script && !isLoopbackRemote(req) && !this.hasValidToken(req)) {
            this.sendJson(req, res, 401, {
              ok: false,
              error: 'Unauthorized: remote Python script modification requires Bearer token'
            })
            return
          }
          const item = this.store.updateTodo({ ...body, id })
          if (!item) {
            this.sendJson(req, res, 404, { ok: false, error: 'Todo not found' })
            return
          }
          this.sendJson(req, res, 200, { ok: true, item })
          return
        }
        if (method === 'DELETE') {
          const deleted = this.store.deleteTodo(id)
          this.sendJson(req, res, deleted ? 200 : 404, { ok: deleted })
          return
        }
      }

      // Script Runs Audit & Cancel API
      if (method === 'GET' && pathname === '/api/v1/script-runs') {
        const todoId = url.searchParams.get('todoId') || undefined
        const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '30', 10)
        const limit = Math.max(1, Math.min(Number.isFinite(rawLimit) ? rawLimit : 30, 100))
        const items = this.store.getScriptRuns(todoId).slice(0, limit)
        this.sendJson(req, res, 200, { ok: true, items })
        return
      }

      const scriptRunMatch = pathname.match(/^\/api\/v1\/script-runs\/([^/]+)(?:\/(cancel))?$/)
      if (scriptRunMatch) {
        const runId = decodeURIComponent(scriptRunMatch[1])
        const sub = scriptRunMatch[2]
        if (method === 'GET' && !sub) {
          const item = this.store.getScriptRun(runId)
          if (!item) {
            this.sendJson(req, res, 404, { ok: false, error: 'Script run not found' })
            return
          }
          this.sendJson(req, res, 200, { ok: true, item })
          return
        }
        if (method === 'POST' && sub === 'cancel') {
          if (!this.scriptCancelHandler) {
            this.sendJson(req, res, 503, { ok: false, error: 'Script runner not ready' })
            return
          }
          const cancelled = this.scriptCancelHandler(runId)
          this.sendJson(req, res, cancelled ? 200 : 404, {
            ok: cancelled,
            runId,
            error: cancelled ? undefined : 'Running script not found or already finished'
          })
          return
        }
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
        this.sendJson(req, res, 200, { ok: true, items: notes })
        return
      }

      if (method === 'POST' && pathname === '/api/v1/notes') {
        const body = await this.readJsonBody<CreateNoteInput>(req)
        if (!body.content || typeof body.content !== 'string' || !body.content.trim()) {
          this.sendJson(req, res, 400, { ok: false, error: '`content` is required' })
          return
        }
        const item = this.store.createNote({
          ...body,
          source: body.source ?? 'api'
        })
        this.sendJson(req, res, 201, { ok: true, item })
        return
      }

      const noteMatch = pathname.match(/^\/api\/v1\/notes\/([^/]+)$/)
      if (noteMatch) {
        const id = decodeURIComponent(noteMatch[1])
        if (method === 'PATCH') {
          const body = await this.readJsonBody<Omit<UpdateNoteInput, 'id'>>(req)
          const item = this.store.updateNote({ ...body, id })
          if (!item) {
            this.sendJson(req, res, 404, { ok: false, error: 'Note not found' })
            return
          }
          this.sendJson(req, res, 200, { ok: true, item })
          return
        }
        if (method === 'DELETE') {
          const deleted = this.store.deleteNote(id)
          this.sendJson(req, res, deleted ? 200 : 404, { ok: deleted })
          return
        }
      }

      this.sendJson(req, res, 404, { ok: false, error: `Route not found: ${method} ${pathname}` })
    } catch (err) {
      if (err instanceof HttpPayloadTooLargeError) {
        this.sendJson(req, res, 413, { ok: false, error: err.message })
        return
      }
      const message = err instanceof Error ? err.message : 'Internal server error'
      this.sendJson(req, res, 400, { ok: false, error: message })
    }
  }

  private async handleHttpMcp(
    req: IncomingMessage,
    res: ServerResponse,
    method: string
  ): Promise<void> {
    if (method === 'GET') {
      this.sendJson(req, res, 200, {
        name: 'deskpulse',
        version: APP_VERSION,
        protocol: 'mcp-streamable-http',
        endpoint: '/mcp'
      })
      return
    }
    if (method !== 'POST') {
      this.sendJson(req, res, 405, { ok: false, error: 'Method Not Allowed' })
      return
    }

    const rpc = await this.readJsonBody<{
      jsonrpc?: string
      id?: string | number | null
      method?: string
      params?: Record<string, unknown>
    }>(req)

    const id = rpc.id ?? null
    const rpcMethod = rpc.method || ''
    const params = rpc.params ?? {}

    // JSON-RPC notifications (no id) require 202 Accepted with empty body
    if (rpc.id === undefined) {
      this.setCorsHeaders(req, res)
      res.statusCode = 202
      res.end()
      return
    }

    const sendRpcResult = (result: unknown): void => {
      this.sendJson(req, res, 200, { jsonrpc: '2.0', id, result })
    }
    const sendRpcError = (code: number, message: string): void => {
      this.sendJson(req, res, 200, { jsonrpc: '2.0', id, error: { code, message } })
    }

    if (rpcMethod === 'initialize') {
      sendRpcResult({
        protocolVersion:
          typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false }
        },
        serverInfo: { name: 'deskpulse', version: APP_VERSION }
      })
      return
    }

    if (rpcMethod === 'ping') {
      sendRpcResult({})
      return
    }

    if (rpcMethod === 'resources/list') {
      sendRpcResult({
        resources: [
          { uri: 'deskpulse://health', name: 'DeskPulse Health & Status', mimeType: 'application/json' },
          { uri: 'deskpulse://notifications/pending', name: 'Pending Notifications', mimeType: 'application/json' },
          { uri: 'deskpulse://todos', name: 'Active Todos & Schedules', mimeType: 'application/json' },
          { uri: 'deskpulse://notes', name: 'Recent Notes', mimeType: 'application/json' }
        ]
      })
      return
    }

    if (rpcMethod === 'resources/read') {
      const uri = String(params.uri || '')
      let payload: unknown
      if (uri === 'deskpulse://health') {
        payload = {
          version: APP_VERSION,
          dndActive: this.store.isDndActive(),
          pendingNotifications: this.store.getPendingNotifications().length,
          activeTodos: this.store.getTodos().filter((t) => !t.completed).length,
          notesCount: this.store.getNotes().length
        }
      } else if (uri === 'deskpulse://notifications/pending') {
        payload = this.store.getPendingNotifications()
      } else if (uri === 'deskpulse://todos') {
        payload = this.store.getTodos().filter((t) => !t.completed)
      } else if (uri === 'deskpulse://notes') {
        payload = this.store.getNotes().slice(0, 50)
      } else {
        sendRpcError(-32602, `Unknown resource URI: ${uri}`)
        return
      }
      sendRpcResult({
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) }]
      })
      return
    }

    if (rpcMethod === 'tools/list') {
      sendRpcResult({ tools: EMBEDDED_MCP_TOOLS })
      return
    }

    if (rpcMethod === 'tools/call') {
      const toolName = String(params.name || '')
      const args = (params.arguments ?? {}) as Record<string, unknown>
      try {
        const result = await this.executeMcpTool(req, toolName, args)
        sendRpcResult({
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
        })
      } catch (err) {
        sendRpcResult({
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }]
        })
      }
      return
    }

    sendRpcError(-32601, `Method not found: ${rpcMethod}`)
  }

  private async executeMcpTool(
    req: IncomingMessage,
    name: string,
    args: Record<string, unknown>
  ): Promise<unknown> {
    switch (name) {
      case 'desk_status': {
        const settings = this.store.getSettings()
        return {
          ok: true,
          version: APP_VERSION,
          displayMode: settings.displayMode,
          dnd: {
            active: this.store.isDndActive(),
            enabled: Boolean(settings.dnd?.enabled),
            until: settings.dnd?.until ?? null,
            allowUrgent: settings.dnd?.allowUrgent !== false
          },
          pendingNotifications: this.store.getPendingNotifications().length,
          activeTodos: this.store.getTodos().filter((t) => !t.completed).length,
          notesCount: this.store.getNotes().length
        }
      }
      case 'desk_notify': {
        const title = String(args.title || '').trim()
        const message = String(args.message || '').trim()
        if (!title || !message) throw new Error('`title` and `message` are required')
        const item = this.store.createNotification({
          source: typeof args.source === 'string' ? args.source : 'AI Agent (MCP)',
          title,
          message,
          urgency: (args.urgency as CreateNotificationInput['urgency']) || 'normal',
          links: Array.isArray(args.links) ? (args.links as CreateNotificationInput['links']) : undefined,
          callback:
            typeof args.callbackUrl === 'string' && args.callbackUrl.trim()
              ? {
                  url: args.callbackUrl.trim(),
                  secret: typeof args.callbackSecret === 'string' ? args.callbackSecret : undefined,
                  metadata:
                    args.metadata && typeof args.metadata === 'object'
                      ? (args.metadata as Record<string, unknown>)
                      : undefined
                }
              : undefined,
          metadata:
            args.metadata && typeof args.metadata === 'object'
              ? (args.metadata as Record<string, unknown>)
              : undefined
        })
        return { ok: true, id: item.id, status: item.status, createdAt: item.createdAt }
      }
      case 'desk_ask_user': {
        const title = String(args.title || '').trim()
        const message = String(args.message || '').trim()
        if (!title || !message) throw new Error('`title` and `message` are required')
        const rawActions = Array.isArray(args.actions) ? args.actions : undefined
        const allowInput = Boolean(args.allowInput)
        const multiSelect = Boolean(args.multiSelect)
        const type = multiSelect
          ? 'multi_select'
          : rawActions && rawActions.length > 0 && allowInput
            ? 'actions_with_input'
            : rawActions && rawActions.length > 0
              ? 'single_select'
              : allowInput
                ? 'text_input'
                : 'confirm'
        const timeoutSeconds =
          typeof args.timeoutSeconds === 'number' && args.timeoutSeconds > 0
            ? Math.min(Math.max(Math.round(args.timeoutSeconds), 10), 1800)
            : 300
        const item = this.store.createNotification({
          source: typeof args.source === 'string' ? args.source : 'AI Agent (MCP)',
          title,
          message,
          urgency: (args.urgency as CreateNotificationInput['urgency']) || 'high',
          links: Array.isArray(args.links) ? (args.links as CreateNotificationInput['links']) : undefined,
          waitForResponse: true,
          timeoutSeconds,
          interaction: {
            type,
            actions: rawActions as CreateNotificationInput['interaction'] extends { actions?: infer A } ? A : never,
            inputPlaceholder: typeof args.inputPlaceholder === 'string' ? args.inputPlaceholder : undefined,
            inputRequired: Boolean(args.inputRequired),
            defaultText: typeof args.defaultText === 'string' ? args.defaultText : undefined,
            submitLabel: typeof args.submitLabel === 'string' ? args.submitLabel : undefined
          }
        })
        const settled = await this.waitForNotification(item, timeoutSeconds)
        return { ok: true, id: settled.id, status: settled.status, response: settled.response ?? null }
      }
      case 'desk_list_notifications': {
        const status = typeof args.status === 'string' ? args.status : undefined
        const limit =
          typeof args.limit === 'number' ? Math.max(1, Math.min(Math.round(args.limit), 100)) : 20
        let list = this.store.getNotifications()
        if (status) list = list.filter((n) => n.status === status)
        return { ok: true, items: list.slice(0, limit) }
      }
      case 'desk_cancel_notification': {
        const id = String(args.id || '').trim()
        const item = this.store.resolveNotification(id, 'cancelled', {
          outcome: 'cancelled',
          respondedAt: new Date().toISOString()
        })
        if (!item) throw new Error('Notification not found')
        return { ok: true, item }
      }
      case 'desk_set_dnd': {
        const enabled = args.enabled !== undefined ? Boolean(args.enabled) : true
        const prev = this.store.getSettings().dnd
        const until =
          enabled && typeof args.minutes === 'number' && args.minutes > 0
            ? new Date(Date.now() + Math.min(args.minutes, 1440) * 60_000).toISOString()
            : undefined
        const allowUrgent =
          args.allowUrgent !== undefined ? Boolean(args.allowUrgent) : prev?.allowUrgent !== false
        this.store.updateSettings({ dnd: { enabled, until, allowUrgent } })
        this.onDndChanged?.()
        return { ok: true, active: this.store.isDndActive(), enabled, until: until ?? null, allowUrgent }
      }
      case 'desk_capture': {
        if (!this.aiCaptureHandler) throw new Error('AI capture engine not ready')
        const text = String(args.text || '').trim()
        if (!text) throw new Error('`text` is required')
        const hint = args.hint === 'todo' || args.hint === 'note' ? args.hint : 'auto'
        const commit = args.commit !== false
        return this.aiCaptureHandler(text, hint, commit)
      }
      case 'desk_add_todo': {
        const input = args as unknown as CreateTodoInput
        if (!input.title?.trim()) throw new Error('`title` is required')
        if (input.repeat === 'cron') {
          const check = parseCronExpression(input.cronExpression || '')
          if (!check.valid) throw new Error(check.error || 'Invalid cronExpression')
        }
        if (input.script && !isLoopbackRemote(req) && !this.hasValidToken(req)) {
          throw new Error('Unauthorized: remote Python script creation requires Bearer token')
        }
        return { ok: true, item: this.store.createTodo(input) }
      }
      case 'desk_update_todo': {
        const input = args as unknown as UpdateTodoInput
        if (!input.id) throw new Error('`id` is required')
        if (input.script && !isLoopbackRemote(req) && !this.hasValidToken(req)) {
          throw new Error('Unauthorized: remote Python script modification requires Bearer token')
        }
        const item = this.store.updateTodo(input)
        if (!item) throw new Error('Todo not found')
        return { ok: true, item }
      }
      case 'desk_delete_todo': {
        const id = String(args.id || '').trim()
        return { ok: this.store.deleteTodo(id) }
      }
      case 'desk_list_todos': {
        const includeCompleted = Boolean(args.includeCompleted)
        const list = includeCompleted
          ? this.store.getTodos()
          : this.store.getTodos().filter((t) => !t.completed)
        return { ok: true, items: list }
      }
      case 'desk_run_todo': {
        if (!this.todoTriggerHandler) throw new Error('Scheduler not ready')
        const todoId = String(args.todoId || '').trim()
        const target = this.store.getTodo(todoId)
        if (!target) throw new Error('Todo not found')
        const mode = args.mode === 'script_only' ? 'script_only' : 'full'
        if ((target.script?.enabled || mode === 'script_only') && !isLoopbackRemote(req) && !this.hasValidToken(req)) {
          throw new Error('Unauthorized: remote Python script execution requires Bearer token')
        }
        return this.todoTriggerHandler(todoId, { mode, triggerSource: 'api', wait: Boolean(args.wait) })
      }
      case 'desk_list_script_runs': {
        const todoId = typeof args.todoId === 'string' ? args.todoId : undefined
        const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(Math.round(args.limit), 50)) : 15
        return { ok: true, items: this.store.getScriptRuns(todoId).slice(0, limit) }
      }
      case 'desk_cancel_script_run': {
        if (!this.scriptCancelHandler) throw new Error('Script runner not ready')
        const runId = String(args.runId || '').trim()
        return { ok: this.scriptCancelHandler(runId), runId }
      }
      case 'desk_add_note': {
        const content = String(args.content || '').trim()
        if (!content) throw new Error('`content` is required')
        return {
          ok: true,
          item: this.store.createNote({
            title: typeof args.title === 'string' ? args.title : undefined,
            content,
            category: args.category as CreateNoteInput['category'],
            tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
            pinned: Boolean(args.pinned),
            source: 'api'
          })
        }
      }
      case 'desk_update_note': {
        const input = args as unknown as UpdateNoteInput
        if (!input.id) throw new Error('`id` is required')
        const item = this.store.updateNote(input)
        if (!item) throw new Error('Note not found')
        return { ok: true, item }
      }
      case 'desk_delete_note': {
        const id = String(args.id || '').trim()
        return { ok: this.store.deleteNote(id) }
      }
      case 'desk_list_notes': {
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
        const category = typeof args.category === 'string' ? args.category : ''
        let notes = this.store.getNotes()
        if (category) notes = notes.filter((n) => n.category === category)
        if (query) {
          notes = notes.filter(
            (n) =>
              n.content.toLowerCase().includes(query) ||
              (n.title ?? '').toLowerCase().includes(query) ||
              n.tags.some((t) => t.toLowerCase().includes(query))
          )
        }
        return { ok: true, items: notes }
      }
      default:
        throw new Error(`Unknown tool: ${name}`)
    }
  }
}

const EMBEDDED_MCP_TOOLS = [
  {
    name: 'desk_status',
    description: 'Check DeskPulse desktop gateway health, DND state, pending notifications, and active todos.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'desk_notify',
    description: 'Send a desktop strong notification bubble. Message supports full GitHub-Flavored Markdown (headings, lists, checklists, tables, code blocks, quotes, links).',
    inputSchema: {
      type: 'object',
      required: ['title', 'message'],
      properties: {
        title: { type: 'string' },
        message: { type: 'string' },
        source: { type: 'string' },
        urgency: { type: 'string', enum: ['normal', 'high', 'urgent'] },
        links: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, url: { type: 'string' } }, required: ['url'] } },
        callbackUrl: { type: 'string' },
        callbackSecret: { type: 'string' },
        metadata: { type: 'object' }
      }
    }
  },
  {
    name: 'desk_ask_user',
    description: 'Ask the user an interactive question via the desktop bubble (supports Markdown) and wait synchronously for their selection/text reply.',
    inputSchema: {
      type: 'object',
      required: ['title', 'message'],
      properties: {
        title: { type: 'string' },
        message: { type: 'string' },
        source: { type: 'string' },
        urgency: { type: 'string', enum: ['normal', 'high', 'urgent'] },
        actions: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' }, style: { type: 'string' }, shortcut: { type: 'string' } }, required: ['id', 'label'] } },
        multiSelect: { type: 'boolean' },
        allowInput: { type: 'boolean' },
        inputPlaceholder: { type: 'string' },
        inputRequired: { type: 'boolean' },
        defaultText: { type: 'string' },
        submitLabel: { type: 'string' },
        timeoutSeconds: { type: 'number' }
      }
    }
  },
  {
    name: 'desk_list_notifications',
    description: 'List recent or pending DeskPulse notifications.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['pending', 'responded', 'dismissed', 'timeout', 'cancelled'] },
        limit: { type: 'number' }
      }
    }
  },
  {
    name: 'desk_cancel_notification',
    description: 'Cancel a pending notification bubble by ID.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }
  },
  {
    name: 'desk_set_dnd',
    description: 'Enable or disable Do Not Disturb (Focus Mode), optionally for N minutes.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        minutes: { type: 'number' },
        allowUrgent: { type: 'boolean' }
      }
    }
  },
  {
    name: 'desk_capture',
    description: 'Parse natural language (e.g. Chinese schedule sentences) with DeskPulse AI engine into structured Todos (including multi-segment Cron) and Notes, optionally committing them immediately.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string' },
        hint: { type: 'string', enum: ['auto', 'todo', 'note'] },
        commit: { type: 'boolean' }
      }
    }
  },
  {
    name: 'desk_add_todo',
    description: 'Create a scheduled Todo reminder (supports single, daily, weekdays, weekly, hourly, interval, 5-field or `;`-combined multi-segment cron, and optional Python script automation).',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        notes: { type: 'string' },
        remindAt: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        repeat: { type: 'string', enum: ['none', 'hourly', 'daily', 'weekdays', 'weekly', 'interval', 'cron'] },
        repeatIntervalMinutes: { type: 'number' },
        cronExpression: { type: 'string' },
        paused: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } },
        script: { type: 'object' }
      }
    }
  },
  {
    name: 'desk_update_todo',
    description: 'Update, pause/resume, or mark a Todo as completed by ID.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        notes: { type: 'string' },
        remindAt: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        repeat: { type: 'string', enum: ['none', 'hourly', 'daily', 'weekdays', 'weekly', 'interval', 'cron'] },
        repeatIntervalMinutes: { type: 'number' },
        cronExpression: { type: 'string' },
        paused: { type: 'boolean' },
        completed: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } }
      }
    }
  },
  {
    name: 'desk_delete_todo',
    description: 'Delete a Todo task by ID.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }
  },
  {
    name: 'desk_list_todos',
    description: 'List active or all Todo reminders and scheduled Python tasks.',
    inputSchema: { type: 'object', properties: { includeCompleted: { type: 'boolean' } } }
  },
  {
    name: 'desk_run_todo',
    description: 'Immediately trigger a Todo reminder and/or its attached Python script.',
    inputSchema: {
      type: 'object',
      required: ['todoId'],
      properties: {
        todoId: { type: 'string' },
        mode: { type: 'string', enum: ['full', 'script_only'] },
        wait: { type: 'boolean' }
      }
    }
  },
  {
    name: 'desk_list_script_runs',
    description: 'Inspect recent Python script execution history, exit codes, and stdout/stderr.',
    inputSchema: {
      type: 'object',
      properties: { todoId: { type: 'string' }, limit: { type: 'number' } }
    }
  },
  {
    name: 'desk_cancel_script_run',
    description: 'Cancel a currently running Python script execution by runId.',
    inputSchema: { type: 'object', required: ['runId'], properties: { runId: { type: 'string' } } }
  },
  {
    name: 'desk_add_note',
    description: 'Save a quick note / idea / meeting summary to DeskPulse Daily Notes.',
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
        category: { type: 'string', enum: ['daily', 'idea', 'meeting', 'memo', 'link'] },
        tags: { type: 'array', items: { type: 'string' } },
        pinned: { type: 'boolean' }
      }
    }
  },
  {
    name: 'desk_update_note',
    description: 'Update an existing note (title, content, category, tags, pinned) by ID.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        content: { type: 'string' },
        category: { type: 'string', enum: ['daily', 'idea', 'meeting', 'memo', 'link'] },
        tags: { type: 'array', items: { type: 'string' } },
        pinned: { type: 'boolean' }
      }
    }
  },
  {
    name: 'desk_delete_note',
    description: 'Delete a note by ID.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }
  },
  {
    name: 'desk_list_notes',
    description: 'Search or list saved Daily Notes.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        category: { type: 'string', enum: ['daily', 'idea', 'meeting', 'memo', 'link'] }
      }
    }
  }
]
