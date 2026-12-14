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
const NET_POLL_INTERVAL_MS = 10_000
const MIN_BACKOFF_MS = 1_500
const MAX_BACKOFF_MS = 12_000

interface ChannelRuntime {
  config: RemoteChannelConfig
  status: RemoteChannelStatus
  activeReq: http.ClientRequest | null
  reconnectTimer: NodeJS.Timeout | null
  watchdogTimer: NodeJS.Timeout | null
  backoffMs: number
  lastEventId: number
  seenKeys: Set<string>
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
        lastEventId: -1
      }
    })
  }

  start(): void {
    this.stopped = false
    this.lastLanSignature = detectLanUrls(this.store.getSettings().gatewayPort).join(',')
    this.attachPowerListeners()
    this.startNetworkWatcher()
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
    const channels = this.store.getSettings().remoteChannels ?? []
    const activeIds = new Set(channels.map((c) => c.id))

    // Remove deleted channels
    for (const [id, rt] of this.runtimes.entries()) {
      if (!activeIds.has(id)) {
        this.teardownRuntime(rt)
        this.runtimes.delete(id)
      }
    }

    for (const ch of channels) {
      const prev = this.runtimes.get(ch.id)
      const prevSig = prev ? JSON.stringify(prev.config) : ''
      const nextSig = JSON.stringify(ch)

      if (prev && prevSig === nextSig) {
        continue
      }

      const preservedLastEventId =
        prev && prev.config.streamUrl === ch.streamUrl ? prev.lastEventId : -1
      const preservedSeen = prev ? prev.seenKeys : new Set<string>()
      if (prev) this.teardownRuntime(prev)

      const rt: ChannelRuntime = {
        config: ch,
        status: {
          id: ch.id,
          name: ch.name,
          enabled: ch.enabled,
          state: ch.enabled ? 'connecting' : 'disabled',
          streamUrl: ch.streamUrl,
          lastEventId: preservedLastEventId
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

  private resetWatchdog(rt: ChannelRuntime): void {
    this.clearWatchdog(rt)
    rt.watchdogTimer = setTimeout(() => {
      this.teardownSocketOnly(rt)
      this.scheduleReconnect(rt, '心跳超时，自动重连中...')
    }, WATCHDOG_TIMEOUT_MS)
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

  private connectRuntime(rt: ChannelRuntime): void {
    if (this.stopped || !rt.config.enabled) return
    this.teardownSocketOnly(rt)

    const parsed = parseStreamUrl(rt.config.streamUrl)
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
    if (rt.lastEventId >= 0) {
      url.searchParams.set('since', String(rt.lastEventId))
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
    if (rt.lastEventId >= 0) {
      headers['Last-Event-ID'] = String(rt.lastEventId)
    }

    const mod = url.protocol === 'https:' ? https : http
    const req = mod.get(url, { headers }, (res) => {
      if (rt.activeReq !== req) {
        res.resume()
        return
      }
      if (res.statusCode !== 200) {
        res.resume()
        this.teardownSocketOnly(rt)
        this.scheduleReconnect(rt, `远端返回状态码 HTTP ${res.statusCode}`)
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
            dataLines.push(line.slice(5).trim())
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
      const latestId = Number(parsed.latestEventId ?? -1)
      if (rt.lastEventId < 0 && Number.isFinite(latestId) && latestId >= 0) {
        rt.lastEventId = latestId
      }
      rt.status = {
        ...rt.status,
        state: 'connected',
        observedIp: typeof parsed.observedIp === 'string' ? parsed.observedIp : rt.status.observedIp,
        lastEventId: rt.lastEventId,
        lastConnectedAt: new Date().toISOString(),
        lastError: undefined
      }
      this.onStatusChange()
      return
    }

    if (eventName === 'notify' || eventName === 'deskpulse_notify' || eventName === 'message') {
      const eventId = Number(parsed.eventId ?? (sseId || -1))
      if (Number.isFinite(eventId) && eventId > rt.lastEventId) {
        rt.lastEventId = eventId
        rt.status.lastEventId = rt.lastEventId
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
        meta.dedupeKey || (Number.isFinite(eventId) && eventId >= 0 ? `${rt.config.id}:${eventId}` : '')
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
