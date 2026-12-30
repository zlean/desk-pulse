import http from 'http'
import https from 'https'
import os from 'os'
import { powerMonitor } from 'electron'
import type {
  CreateNotificationInput,
  RemoteChannelConfig,
  RemoteChannelStatus
} from '@shared/types'
import { APP_VERSION } from '@shared/constants'
import type { DeskPulseStore } from './store'
import { detectLanUrls, type GatewayServer } from './gateway'

const WATCHDOG_TIMEOUT_MS = 50_000
const CONNECT_TIMEOUT_MS = 20_000
const MAX_SSE_BUFFER_CHARS = 1024 * 1024
const MAX_REDIRECTS = 3
const NET_POLL_INTERVAL_MS = 10_000
const MIN_BACKOFF_MS = 1_500
const MAX_BACKOFF_MS = 12_000

interface ChannelRuntime {
  config: RemoteChannelConfig
  metaSig: string
  status: RemoteChannelStatus
  activeReq: http.ClientRequest | null
  reconnectTimer: NodeJS.Timeout | null
  watchdogTimer: NodeJS.Timeout | null
  backoffMs: number
  lastEventId: string
  seenKeys: Set<string>
}

function toNumericEventId(raw?: string): number {
  if (!raw) return -1
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : -1
}

function parseStreamUrl(raw: string): { url?: URL; error?: string } {
  const trimmed = String(raw || '').trim()
  if (!trimmed) {
    return { error: '请填写远端 SSE 订阅地址（http:// 或 https://）' }
  }
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`)
    if (!['http:', 'https:'].includes(u.protocol)) {
      return { error: '仅支持 http:// 或 https:// 协议地址' }
    }
    return { url: u }
  } catch {
    return { error: 'SSE 订阅地址格式无效，请检查 URL' }
  }
}

export class RemoteChannelManager {
  private readonly store: DeskPulseStore
  private readonly gateway: GatewayServer
  private readonly onStatusChange: () => void

  private runtimes = new Map<string, ChannelRuntime>()
  private netPollTimer: NodeJS.Timeout | null = null
  private lastLanSignature = ''
  private stopped = true
  private powerListenersAttached = false

  private readonly handleSystemResume = (): void => {
    if (this.stopped) return
    this.gateway.refreshLanUrls()
    this.lastLanSignature = detectLanUrls(this.store.getSettings().gatewayPort).join(',')
    this.reconnectAll()
  }

  constructor(
    store: DeskPulseStore,
    gateway: GatewayServer,
    onStatusChange: () => void
  ) {
    this.store = store
    this.gateway = gateway
    this.onStatusChange = onStatusChange
  }

  getStatuses(): RemoteChannelStatus[] {
    const channels = this.store.getSettings().remoteChannels ?? []
    return channels.map((ch) => {
      const rt = this.runtimes.get(ch.id)
      if (rt) return { ...rt.status }
      return {
        id: ch.id,
        name: ch.name,
        enabled: ch.enabled,
        state: ch.enabled ? 'connecting' : 'disabled',
        streamUrl: ch.streamUrl,
        lastEventId: toNumericEventId(this.store.getChannelCursor(ch.id))
      }
    })
  }

  start(): void {
    this.stopped = false
    this.lastLanSignature = detectLanUrls(this.store.getSettings().gatewayPort).join(',')
    this.attachPowerListeners()
    this.syncFromSettings()
  }

  stop(): void {
    this.stopped = true
    this.detachPowerListeners()
    this.stopNetworkWatcher()
    for (const rt of this.runtimes.values()) {
      this.teardownRuntime(rt)
    }
    this.runtimes.clear()
  }

  syncFromSettings(): void {
    const settings = this.store.getSettings()
    const channels = settings.remoteChannels ?? []
    const activeIds = new Set(channels.map((c) => c.id))
    const metaSig = `${settings.deviceId || ''}:${settings.gatewayPort || 47890}`

    // Remove deleted channels
    for (const [id, rt] of this.runtimes.entries()) {
      if (!activeIds.has(id)) {
        this.teardownRuntime(rt)
        this.runtimes.delete(id)
        this.store.deleteChannelCursor(id)
      }
    }

    for (const ch of channels) {
      const prev = this.runtimes.get(ch.id)
      const prevSig = prev ? `${JSON.stringify(prev.config)}|${prev.metaSig}` : ''
      const nextSig = `${JSON.stringify(ch)}|${metaSig}`

      if (prev && prevSig === nextSig) {
        continue
      }

      const persistedCursor = this.store.getChannelCursor(ch.id) ?? ''
      const preservedLastEventId =
        prev && prev.config.streamUrl === ch.streamUrl
          ? prev.lastEventId
          : prev
            ? ''
            : persistedCursor
      const preservedSeen = prev ? prev.seenKeys : new Set<string>()
      if (prev) this.teardownRuntime(prev)

      const rt: ChannelRuntime = {
        config: ch,
        metaSig,
        status: {
          id: ch.id,
          name: ch.name,
          enabled: ch.enabled,
          state: ch.enabled ? 'connecting' : 'disabled',
          streamUrl: ch.streamUrl,
          lastEventId: toNumericEventId(preservedLastEventId)
        },
        activeReq: null,
        reconnectTimer: null,
        watchdogTimer: null,
        backoffMs: MIN_BACKOFF_MS,
        lastEventId: preservedLastEventId,
        seenKeys: preservedSeen
      }
      this.runtimes.set(ch.id, rt)

      if (ch.enabled && !this.stopped) {
        this.connectRuntime(rt)
      }
    }

    // Only poll network interfaces when at least one remote channel is enabled
    const hasEnabled = channels.some((c) => c.enabled)
    if (hasEnabled && !this.stopped) {
      this.startNetworkWatcher()
    } else {
      this.stopNetworkWatcher()
    }

    this.onStatusChange()
  }

  reconnect(channelId?: string): void {
    if (this.stopped) return
    if (channelId) {
      const rt = this.runtimes.get(channelId)
      if (!rt || !rt.config.enabled) return
      this.teardownRuntime(rt)
      rt.backoffMs = MIN_BACKOFF_MS
      this.connectRuntime(rt)
      return
    }
    this.reconnectAll()
  }

  private reconnectAll(): void {
    for (const rt of this.runtimes.values()) {
      if (!rt.config.enabled) continue
      this.teardownRuntime(rt)
      rt.backoffMs = MIN_BACKOFF_MS
      this.connectRuntime(rt)
    }
  }

  private attachPowerListeners(): void {
    if (this.powerListenersAttached) return
    try {
      powerMonitor.on('resume', this.handleSystemResume)
      powerMonitor.on('unlock-screen', this.handleSystemResume)
      this.powerListenersAttached = true
    } catch {}
  }

  private detachPowerListeners(): void {
    if (!this.powerListenersAttached) return
    try {
      powerMonitor.removeListener('resume', this.handleSystemResume)
      powerMonitor.removeListener('unlock-screen', this.handleSystemResume)
      this.powerListenersAttached = false
    } catch {}
  }

  private startNetworkWatcher(): void {
    if (this.netPollTimer) return
    this.netPollTimer = setInterval(() => {
      if (this.stopped) return
      const settings = this.store.getSettings()
      const nextSig = detectLanUrls(settings.gatewayPort).join(',')
      if (nextSig !== this.lastLanSignature) {
        this.lastLanSignature = nextSig
        this.gateway.refreshLanUrls()
        // Network interface / Wi-Fi IP changed: reconnect all enabled outbound channels so servers observe the new IP & replay missed events
        if (nextSig.length > 0) {
          this.reconnectAll()
        }
      }
    }, NET_POLL_INTERVAL_MS)
  }

  private stopNetworkWatcher(): void {
    if (this.netPollTimer) {
      clearInterval(this.netPollTimer)
      this.netPollTimer = null
    }
  }

  private clearWatchdog(rt: ChannelRuntime): void {
    if (rt.watchdogTimer) {
      clearTimeout(rt.watchdogTimer)
      rt.watchdogTimer = null
    }
  }

  private resetWatchdog(rt: ChannelRuntime, timeoutMs = WATCHDOG_TIMEOUT_MS, msg = '心跳超时，自动重连中...'): void {
    this.clearWatchdog(rt)
    rt.watchdogTimer = setTimeout(() => {
      this.teardownSocketOnly(rt)
      this.scheduleReconnect(rt, msg)
    }, timeoutMs)
  }

  private teardownSocketOnly(rt: ChannelRuntime): void {
    this.clearWatchdog(rt)
    if (rt.activeReq) {
      const req = rt.activeReq
      rt.activeReq = null
      try {
        req.destroy()
      } catch {}
    }
  }

  private teardownRuntime(rt: ChannelRuntime): void {
    this.teardownSocketOnly(rt)
    if (rt.reconnectTimer) {
      clearTimeout(rt.reconnectTimer)
      rt.reconnectTimer = null
    }
  }

  private scheduleReconnect(rt: ChannelRuntime, reason?: string): void {
    if (this.stopped || !rt.config.enabled) return
    if (rt.reconnectTimer) return

    rt.status = {
      ...rt.status,
      state: 'reconnecting',
      lastError: reason || rt.status.lastError
    }
    this.onStatusChange()

    const wait = rt.backoffMs
    rt.backoffMs = Math.min(MAX_BACKOFF_MS, Math.round(rt.backoffMs * 1.6))
    rt.reconnectTimer = setTimeout(() => {
      rt.reconnectTimer = null
      if (this.stopped || !rt.config.enabled) return
      if (this.runtimes.get(rt.config.id) !== rt) return
      this.connectRuntime(rt)
    }, wait)
  }

  private connectRuntime(rt: ChannelRuntime, redirectUrl?: string, redirectCount = 0): void {
    if (this.stopped || !rt.config.enabled) return
    this.teardownSocketOnly(rt)

    const parsed = parseStreamUrl(redirectUrl ?? rt.config.streamUrl)
    if (!parsed.url) {
      rt.status = {
        ...rt.status,
        state: 'error',
        lastError: parsed.error
      }
      this.onStatusChange()
      return
    }

    const settings = this.store.getSettings()
    const url = new URL(parsed.url.toString())
    if (!redirectUrl) {
      if (!url.searchParams.has('clientId') && settings.deviceId) {
        url.searchParams.set('clientId', settings.deviceId)
      }
      if (!url.searchParams.has('subscriber') && rt.config.subscriber?.trim()) {
        url.searchParams.set('subscriber', rt.config.subscriber.trim())
      }
      if (!url.searchParams.has('topics') && rt.config.topics.length > 0) {
        url.searchParams.set('topics', rt.config.topics.join(','))
      }
      if (!url.searchParams.has('port')) {
        url.searchParams.set('port', String(settings.gatewayPort || 47890))
      }
      if (!url.searchParams.has('hostName')) {
        url.searchParams.set('hostName', os.hostname())
      }
      if (!url.searchParams.has('version')) {
        url.searchParams.set('version', APP_VERSION)
      }
      if (rt.lastEventId) {
        url.searchParams.set('since', rt.lastEventId)
      }
    }

    rt.status = {
      ...rt.status,
      state: rt.status.state === 'reconnecting' ? 'reconnecting' : 'connecting',
      lastError: undefined
    }
    this.onStatusChange()

    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
      'User-Agent': `DeskPulse/${APP_VERSION}`,
      ...(rt.config.headers ?? {})
    }
    if (rt.config.authToken?.trim() && !headers.Authorization && !headers.authorization) {
      headers.Authorization = `Bearer ${rt.config.authToken.trim()}`
    }
    if (rt.lastEventId) {
      headers['Last-Event-ID'] = rt.lastEventId
    }

    // Arm connect watchdog BEFORE headers arrive so stalled TCP/TLS handshakes cannot hang forever
    this.resetWatchdog(rt, CONNECT_TIMEOUT_MS, '连接超时，自动重连中...')

    const mod = url.protocol === 'https:' ? https : http
    const req = mod.get(url, { headers }, (res) => {
      if (rt.activeReq !== req) {
        res.resume()
        return
      }
      const statusCode = res.statusCode ?? 0
      if (
        (statusCode === 301 || statusCode === 302 || statusCode === 307 || statusCode === 308) &&
        res.headers.location &&
        redirectCount < MAX_REDIRECTS
      ) {
        const nextUrl = new URL(res.headers.location, url).toString()
        res.resume()
        this.teardownSocketOnly(rt)
        this.connectRuntime(rt, nextUrl, redirectCount + 1)
        return
      }

      if (statusCode === 401 || statusCode === 403 || statusCode === 404) {
        res.resume()
        this.teardownSocketOnly(rt)
        rt.status = {
          ...rt.status,
          state: 'error',
          lastError: `鉴权或地址异常（HTTP ${statusCode}），请检查订阅 URL 与 Token 后手动重连`
        }
        this.onStatusChange()
        return
      }

      if (statusCode !== 200) {
        res.resume()
        this.teardownSocketOnly(rt)
        this.scheduleReconnect(rt, `远端返回状态码 HTTP ${statusCode}`)
        return
      }

      rt.backoffMs = MIN_BACKOFF_MS
      this.resetWatchdog(rt)
      rt.status = {
        ...rt.status,
        state: 'connected',
        lastConnectedAt: new Date().toISOString(),
        lastError: undefined
      }
      this.onStatusChange()

      let buffer = ''
      let currentEvent = 'message'
      let currentId = ''
      let dataLines: string[] = []

      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        if (rt.activeReq !== req) return
        this.resetWatchdog(rt)
        buffer += chunk
        if (buffer.length > MAX_SSE_BUFFER_CHARS) {
          buffer = ''
          currentEvent = 'message'
          currentId = ''
          dataLines = []
          return
        }
        let idx: number
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).replace(/\r$/, '')
          buffer = buffer.slice(idx + 1)
          if (line === '') {
            if (dataLines.length > 0) {
              this.handleSseEvent(rt, currentEvent, currentId, dataLines.join('\n'))
            }
            currentEvent = 'message'
            currentId = ''
            dataLines = []
          } else if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim()
          } else if (line.startsWith('id:')) {
            currentId = line.slice(3).trim()
          } else if (line.startsWith('data:')) {
            // WHATWG SSE spec: strip at most one leading space after "data:"
            dataLines.push(line.startsWith('data: ') ? line.slice(6) : line.slice(5))
          }
        }
      })

      res.on('end', () => {
        if (rt.activeReq !== req) return
        this.teardownSocketOnly(rt)
        this.scheduleReconnect(rt, '连接已断开，自动重连中...')
      })

      res.on('error', (err) => {
        if (rt.activeReq !== req) return
        this.teardownSocketOnly(rt)
        this.scheduleReconnect(rt, `连接异常：${err.message}`)
      })
    })

    rt.activeReq = req
    req.on('error', (err) => {
      if (rt.activeReq !== req) return
      this.teardownSocketOnly(rt)
      this.scheduleReconnect(rt, `无法连接：${err.message}`)
    })
  }

  private handleSseEvent(
    rt: ChannelRuntime,
    eventName: string,
    sseId: string,
    rawData: string
  ): void {
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>
    } catch {
      return
    }

    if (eventName === 'connected') {
      const rawLatest = parsed.latestEventId
      const latestCursor =
        typeof rawLatest === 'string'
          ? rawLatest.trim()
          : typeof rawLatest === 'number' && Number.isFinite(rawLatest) && rawLatest >= 0
            ? String(rawLatest)
            : ''
      if (!rt.lastEventId && latestCursor) {
        rt.lastEventId = latestCursor
        this.store.setChannelCursor(rt.config.id, latestCursor)
      }
      rt.status = {
        ...rt.status,
        state: 'connected',
        observedIp: typeof parsed.observedIp === 'string' ? parsed.observedIp : rt.status.observedIp,
        lastEventId: toNumericEventId(rt.lastEventId),
        lastConnectedAt: new Date().toISOString(),
        lastError: undefined
      }
      this.onStatusChange()
      return
    }

    if (eventName === 'notify' || eventName === 'deskpulse_notify' || eventName === 'message') {
      const rawEventId =
        parsed.eventId !== undefined && parsed.eventId !== null
          ? String(parsed.eventId).trim()
          : sseId.trim()
      if (rawEventId) {
        const curNum = toNumericEventId(rt.lastEventId)
        const nextNum = toNumericEventId(rawEventId)
        if (nextNum >= 0 && curNum >= 0) {
          if (nextNum > curNum) {
            rt.lastEventId = rawEventId
            rt.status.lastEventId = nextNum
            this.store.setChannelCursor(rt.config.id, rawEventId)
          }
        } else {
          rt.lastEventId = rawEventId
          rt.status.lastEventId = nextNum
          this.store.setChannelCursor(rt.config.id, rawEventId)
        }
      }

      // Accept BOTH standard wrapped { eventId, notification } AND direct CreateNotificationInput JSON!
      const candidate =
        parsed.notification && typeof parsed.notification === 'object'
          ? (parsed.notification as CreateNotificationInput)
          : (parsed as unknown as CreateNotificationInput)

      if (!candidate || typeof candidate.title !== 'string' || typeof candidate.message !== 'string') {
        return
      }
      if (!candidate.title.trim() || !candidate.message.trim()) return

      const meta = (candidate.metadata ?? {}) as Record<string, unknown>
      const dedupeKey = String(
        meta.dedupeKey || (rawEventId ? `${rt.config.id}:${rawEventId}` : '')
      )
      if (dedupeKey) {
        if (rt.seenKeys.has(dedupeKey)) return
        rt.seenKeys.add(dedupeKey)
        if (rt.seenKeys.size > 240) {
          const first = rt.seenKeys.values().next().value
          if (first) rt.seenKeys.delete(first)
        }
      }

      this.store.createNotification({
        ...candidate,
        source: candidate.source?.trim() || rt.config.name || '远端推送'
      })
    }
  }
}
