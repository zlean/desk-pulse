import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Code2,
  Copy,
  Download,
  Link2,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Terminal,
  Trash2,
  Webhook
} from 'lucide-react'
import type {
  AppStateSnapshot,
  InteractionType,
  NotificationUrgency,
  RemoteChannelConfig
} from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { formatRelativeTime } from '@renderer/lib/time'

interface IntegrationsViewProps {
  snapshot: AppStateSnapshot
}

type GuideTab = 'webhook' | 'sse' | 'sync' | 'mcp_http' | 'mcp' | 'cli'

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({ snapshot }) => {
  const { gateway, settings, callbackEchoes, remoteChannelStatuses } = snapshot
  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[settings.accent] ?? ACCENT_TOKENS.iris

  // Generic Remote SSE Channels management state
  const channels = settings.remoteChannels ?? []
  const statusMap = useMemo(
    () => new Map((remoteChannelStatuses ?? []).map((s) => [s.id, s])),
    [remoteChannelStatuses]
  )
  const [channelFormOpen, setChannelFormOpen] = useState(false)
  const [editingChannelId, setEditingChannelId] = useState<string | null>(null)
  const [chName, setChName] = useState('')
  const [chUrl, setChUrl] = useState('')
  const [chSubscriber, setChSubscriber] = useState('')
  const [chTopics, setChTopics] = useState('')
  const [chToken, setChToken] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [importJsonText, setImportJsonText] = useState('')
  const [channelFeedback, setChannelFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  const openAddChannel = (): void => {
    setEditingChannelId(null)
    setChName('')
    setChUrl('')
    setChSubscriber('')
    setChTopics('')
    setChToken('')
    setImportOpen(false)
    setChannelFeedback(null)
    setChannelFormOpen(true)
  }

  const openEditChannel = (ch: RemoteChannelConfig): void => {
    setEditingChannelId(ch.id)
    setChName(ch.name)
    setChUrl(ch.streamUrl)
    setChSubscriber(ch.subscriber || '')
    setChTopics((ch.topics || []).join(', '))
    setChToken(ch.authToken || '')
    setImportOpen(false)
    setChannelFeedback(null)
    setChannelFormOpen(true)
  }

  const persistChannels = async (nextList: RemoteChannelConfig[], okMsg: string): Promise<void> => {
    await bridge.updateSettings({ remoteChannels: nextList })
    setChannelFeedback({ ok: true, text: okMsg })
  }

  const saveChannelForm = async (): Promise<void> => {
    setChannelFeedback(null)
    const cleanUrl = chUrl.trim()
    if (!cleanUrl) {
      setChannelFeedback({ ok: false, text: '请填写远端 SSE 订阅地址（http:// 或 https://）' })
      return
    }
    try {
      const parsed = new URL(/^https?:\/\//i.test(cleanUrl) ? cleanUrl : `http://${cleanUrl}`)
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol')
    } catch {
      setChannelFeedback({ ok: false, text: 'SSE 订阅地址格式无效，请填写完整 http:// 或 https:// 地址' })
      return
    }
    const topics = chTopics
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const item: RemoteChannelConfig = {
      id: editingChannelId || `ch-${crypto.randomUUID().slice(0, 8)}`,
      name: chName.trim() || '远端推送频道',
      enabled: true,
      streamUrl: /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `http://${cleanUrl}`,
      subscriber: chSubscriber.trim() || undefined,
      topics,
      authToken: chToken.trim() || undefined
    }
    const nextList = editingChannelId
      ? channels.map((c) => (c.id === editingChannelId ? { ...c, ...item } : c))
      : [...channels, item]
    await persistChannels(nextList, editingChannelId ? `已更新频道「${item.name}」并重连` : `已添加并订阅频道「${item.name}」`)
    setChannelFormOpen(false)
  }

  const toggleChannelEnabled = async (id: string, enabled: boolean): Promise<void> => {
    const nextList = channels.map((c) => (c.id === id ? { ...c, enabled } : c))
    await persistChannels(nextList, enabled ? '已开启频道长连' : '已暂停频道连接')
  }

  const deleteChannel = async (id: string): Promise<void> => {
    const target = channels.find((c) => c.id === id)
    const nextList = channels.filter((c) => c.id !== id)
    await persistChannels(nextList, `已移除频道「${target?.name || id}」`)
  }

  const handleImportJson = async (): Promise<void> => {
    setChannelFeedback(null)
    try {
      const raw = JSON.parse(importJsonText.trim())
      const arr = Array.isArray(raw) ? raw : [raw]
      let nextList = [...channels]
      let count = 0
      for (const entry of arr) {
        if (!entry || typeof entry !== 'object') continue
        const url = String(entry.streamUrl || entry.url || '').trim()
        if (!url) continue
        const topics = Array.isArray(entry.topics)
          ? entry.topics.map((t: unknown) => String(t).trim()).filter(Boolean)
          : String(entry.topics || '')
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean)
        const existingIdx = nextList.findIndex(
          (c) => (entry.id && c.id === entry.id) || c.streamUrl === url
        )
        const normalized: RemoteChannelConfig = {
          id: existingIdx >= 0 ? nextList[existingIdx].id : String(entry.id || `ch-${crypto.randomUUID().slice(0, 8)}`),
          name: String(entry.name || '远端推送频道').trim(),
          enabled: entry.enabled !== false,
          streamUrl: url,
          subscriber: entry.subscriber ? String(entry.subscriber).trim() : undefined,
          topics,
          authToken: entry.authToken ? String(entry.authToken).trim() : undefined,
          headers: entry.headers && typeof entry.headers === 'object' ? entry.headers : undefined
        }
        if (existingIdx >= 0) nextList[existingIdx] = normalized
        else nextList.push(normalized)
        count++
      }
      if (count === 0) {
        setChannelFeedback({ ok: false, text: '未识别到有效的 streamUrl 字段，请检查粘贴的 JSON' })
        return
      }
      await persistChannels(nextList, `已导入并连接 ${count} 个远端推送频道`)
      setImportJsonText('')
      setImportOpen(false)
    } catch {
      setChannelFeedback({ ok: false, text: 'JSON 解析失败，请确认粘贴的是合法 JSON 对象或数组' })
    }
  }

  const echoUrl = `${gateway.baseUrl}/api/v1/debug/callback-echo`

  // Live Playground state
  const [source, setSource] = useState('CI/CD 流水线')
  const [title, setTitle] = useState('生产环境发布确认')
  const [message, setMessage] = useState(
    '构建 #9527 已通过全部自动化测试，查看 [发布差异对比](https://github.com) 后请选择操作。'
  )
  const [linkUrl, setLinkUrl] = useState('https://github.com')
  const [linkLabel, setLinkLabel] = useState('打开构建详情')
  const [urgency, setUrgency] = useState<NotificationUrgency>('high')
  const [interactionType, setInteractionType] = useState<InteractionType>('actions_with_input')
  const [actionsText, setActionsText] = useState('approve:立即发布:primary\nreject:暂缓发布:danger')
  const [callbackUrl, setCallbackUrl] = useState(echoUrl)
  const lastEchoUrlRef = useRef(echoUrl)
  const [useSyncWait, setUseSyncWait] = useState(false)

  useEffect(() => {
    if (callbackUrl === lastEchoUrlRef.current) {
      setCallbackUrl(echoUrl)
    }
    lastEchoUrlRef.current = echoUrl
  }, [echoUrl, callbackUrl])
  const [sending, setSending] = useState(false)
  const [lastResult, setLastResult] = useState<string | null>(null)

  const [guideTab, setGuideTab] = useState<GuideTab>('webhook')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const copyText = async (key: string, value: string): Promise<void> => {
    await navigator.clipboard.writeText(value)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 1800)
  }

  const applyPreset = (kind: 'approval' | 'multi' | 'input' | 'alert'): void => {
    if (kind === 'approval') {
      setSource('CI/CD 流水线')
      setTitle('生产环境发布确认')
      setMessage('构建 #9527 已通过全部自动化测试，查看 [发布差异对比](https://github.com) 后请选择操作。')
      setLinkUrl('https://github.com')
      setLinkLabel('打开构建详情')
      setUrgency('high')
      setInteractionType('actions_with_input')
      setActionsText('approve:立即发布:primary\nschedule:今晚 22:00:secondary\nreject:暂缓发布:danger')
    } else if (kind === 'multi') {
      setSource('AI Agent')
      setTitle('选择本次代码重构范围')
      setMessage('请勾选希望自动重构的模块，确认后将立即执行并回传结果：')
      setLinkUrl('')
      setLinkLabel('')
      setUrgency('normal')
      setInteractionType('multi_select')
      setActionsText('auth:鉴权模块:primary\nbilling:计费服务:secondary\ntests:补充单测:secondary')
    } else if (kind === 'input') {
      setSource('Codex Agent')
      setTitle('需要你的指令输入')
      setMessage('检测到两套数据库迁移方案存在冲突，请直接输入你希望采用的策略：')
      setLinkUrl('')
      setLinkLabel('')
      setUrgency('high')
      setInteractionType('text_input')
      setActionsText('')
    } else {
      setSource('监控告警')
      setTitle('API P99 延迟突增告警')
      setMessage('华东节点网关 P99 延迟已达 1,820ms，请立即查看 https://status.github.com 排查链路！')
      setLinkUrl('https://status.github.com')
      setLinkLabel('查看监控面板')
      setUrgency('urgent')
      setInteractionType('confirm')
      setActionsText('ack:我来处理:primary\nmute:忽略本次:secondary')
    }
  }

  const sendPlaygroundRequest = async (): Promise<void> => {
    setSending(true)
    setLastResult(null)
    try {
      const VALID_STYLES = new Set(['primary', 'secondary', 'danger', 'success'])
      const parsedActions = actionsText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const firstColon = line.indexOf(':')
          if (firstColon < 0) {
            return { id: line, label: line, style: 'secondary' as const }
          }
          const id = line.slice(0, firstColon).trim() || 'action'
          const rest = line.slice(firstColon + 1)
          const lastColon = rest.lastIndexOf(':')
          let label = rest.trim()
          let style: 'primary' | 'secondary' | 'danger' | 'success' = 'secondary'
          if (lastColon > 0) {
            const tail = rest.slice(lastColon + 1).trim()
            if (VALID_STYLES.has(tail)) {
              style = tail as 'primary' | 'secondary' | 'danger' | 'success'
              label = rest.slice(0, lastColon).trim()
            }
          }
          return { id, label: label || id, style }
        })

      const payload = {
        source,
        title,
        message,
        links: linkUrl.trim() ? [{ label: linkLabel.trim() || undefined, url: linkUrl.trim() }] : undefined,
        urgency,
        waitForResponse: useSyncWait,
        timeoutSeconds: 180,
        interaction: {
          type: interactionType,
          actions: parsedActions.length > 0 ? parsedActions : undefined,
          inputPlaceholder: '可选：补充你的处理说明或指令...'
        },
        callback: callbackUrl.trim()
          ? {
              url: callbackUrl.trim(),
              method: 'POST',
              metadata: { from: 'deskpulse-playground', sentAt: new Date().toISOString() }
            }
          : undefined
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (settings.gatewayAuthEnabled && settings.gatewayToken) {
        headers.Authorization = `Bearer ${settings.gatewayToken}`
      }

      const res = await fetch(`${gateway.baseUrl}/api/v1/notify`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      })
      const json = await res.json()
      setLastResult(JSON.stringify(json, null, 2))
    } catch (err) {
      setLastResult(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }, null, 2))
    } finally {
      setSending(false)
    }
  }

  const authHeaderLine =
    settings.gatewayAuthEnabled && settings.gatewayToken
      ? `  -H "Authorization: Bearer ${settings.gatewayToken}" \\\n`
      : ''

  const cliAuthFlags = [
    gateway.port !== 47890 ? `--url "${gateway.baseUrl}"` : '',
    settings.gatewayAuthEnabled && settings.gatewayToken
      ? `--token "${settings.gatewayToken}"`
      : ''
  ]
    .filter(Boolean)
    .join(' ')
  const cliExtra = cliAuthFlags ? ` ${cliAuthFlags}` : ''
  const mcpPath = snapshot.mcpServerPath || 'out/mcp/server.mjs'
  const cliPath = snapshot.cliPath || 'cli/deskpulse.mjs'
  const cliCmd = cliPath.includes(' ') ? `node "${cliPath}"` : `node ${cliPath}`

  const preferredExternalBase = gateway.lanUrls?.[0] || gateway.baseUrl
  const snippets: Record<GuideTab, string> = {
    webhook: `curl -X POST ${preferredExternalBase}/api/v1/notify \\
  -H "Content-Type: application/json" \\
${authHeaderLine}  -d '{
    "source": "MyService",
    "title": "订单异常审批",
    "message": "订单 #88412 触发风控，查看 [风控详情](https://example.com/risk/88412) 后请决策",
    "links": [{ "label": "打开后台", "url": "https://example.com/admin" }],
    "urgency": "high",
    "interaction": {
      "type": "actions_with_input",
      "inputPlaceholder": "可填写审批备注...",
      "actions": [
        { "id": "approve", "label": "放行", "style": "primary" },
        { "id": "reject", "label": "拦截", "style": "danger" }
      ]
    },
    "callback": {
      "url": "http://127.0.0.1:${gateway.port}/api/v1/debug/callback-echo",
      "method": "POST",
      "secret": "可选：填写后自动附加 HMAC-SHA256 签名头 X-DeskPulse-Signature",
      "headers": { "X-App-Secret": "your-secret" },
      "metadata": { "orderId": "88412" }
    }
  }'`,
    sse: `// DeskPulse 开放远端长连协议（出向 SSE · 免疫 Wi-Fi 换 IP 与入站防火墙）
// 任意业务后端暴露一个标准 SSE 端点，推送与 /api/v1/notify 完全一致的 JSON 即可：
// DeskPulse 连接时会自动附带 ?clientId=...&subscriber=...&topics=...&since=...&port=47890

res.writeHead(200, {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache',
  'Connection': 'keep-alive'
});

// 1. 可选握手事件（告知客户端当前观测到的内网 IP 与最新位点）
res.write(\`event: connected\\ndata: \${JSON.stringify({ ok: true, observedIp: req.socket.remoteAddress, latestEventId: 100 })}\\n\\n\`);

// 2. 推送通知气泡（直接复用 POST /api/v1/notify 的完整 JSON 结构）
res.write(\`id: 101\\nevent: notify\\ndata: \${JSON.stringify({
  source: 'MyServer',
  title: '线上发布确认',
  message: '新版本已就绪，是否立即发布？',
  urgency: 'high',
  links: [{ label: '查看详情', url: 'http://10.x.x.x/deploy/101' }],
  interaction: {
    type: 'actions_with_input',
    inputPlaceholder: '可选：补充说明...',
    actions: [
      { id: 'approve', label: '立即发布', style: 'primary' },
      { id: 'cancel', label: '暂缓', style: 'secondary' }
    ]
  },
  callback: { url: 'http://10.x.x.x/api/deskpulse/callback', metadata: { id: 101 } }
})}\\n\\n\`);

// 3. 每 20 秒发一次心跳注释保持连接活跃
setInterval(() => res.write(': ping\\n\\n'), 20000);`,
    sync: `# 同步阻塞等待：HTTP 请求会保持连接，直到用户在桌宠上点击或回复后直接返回结果 JSON
curl -X POST ${gateway.baseUrl}/api/v1/notify \\
  -H "Content-Type: application/json" \\
${authHeaderLine}  -d '{
    "source": "Deploy Script",
    "title": "是否继续执行数据库迁移？",
    "message": "目标环境：production-main，预计耗时 15 秒。",
    "urgency": "urgent",
    "waitForResponse": true,
    "timeoutSeconds": 120,
    "interaction": {
      "type": "single_select",
      "actions": [
        { "id": "yes", "label": "确认执行", "style": "primary" },
        { "id": "no", "label": "立即中止", "style": "danger" }
      ]
    }
  }'`,
    mcp_http: `# 方式 A：Claude Code 一键接入（零 Node 依赖，直连 DeskPulse 内置 Streamable HTTP /mcp）
claude mcp add --transport http deskpulse ${gateway.baseUrl}/mcp${
      settings.gatewayAuthEnabled && settings.gatewayToken
        ? ` --header "Authorization: Bearer ${settings.gatewayToken}"`
        : ''
    }

# 方式 B：OpenAI Codex CLI (~/.codex/config.toml)
[mcp_servers.deskpulse]
url = "${gateway.baseUrl}/mcp"${
      settings.gatewayAuthEnabled && settings.gatewayToken
        ? `\nhttp_headers = { Authorization = "Bearer ${settings.gatewayToken}" }`
        : ''
    }

# 方式 C：Cursor / Windsurf / 支持 Streamable HTTP 的 MCP 客户端
{
  "mcpServers": {
    "deskpulse": {
      "type": "http",
      "url": "${gateway.baseUrl}/mcp"${
        settings.gatewayAuthEnabled && settings.gatewayToken
          ? `,\n      "headers": { "Authorization": "Bearer ${settings.gatewayToken}" }`
          : ''
      }
    }
  }
}`,
    mcp: `{
  "mcpServers": {
    "deskpulse": {
      "command": "node",
      "args": ["${mcpPath}"],
      "env": {
        "DESKPULSE_URL": "${gateway.baseUrl}"${
          settings.gatewayAuthEnabled && settings.gatewayToken
            ? `,\n        "DESKPULSE_TOKEN": "${settings.gatewayToken}"`
            : ''
        }
      }
    }
  }
}`,
    cli: `# 1. 异步推送带回调的强提醒（自动读取 ~/.deskpulse/runtime.json 发现端口与 Token）
${cliCmd} notify${cliExtra} --source "ShellBot" --title "数据备份完成" --message "查看报告 https://example.com/report" --actions "ok:收到:primary,later:今晚 22:00:secondary" --callback-url "${echoUrl}"

# 2. 同步等待用户在桌宠上拍板（输出 JSON，适合脚本/Agent 串联）
${cliCmd} notify${cliExtra} --title "确认发布 v2.5?" --message "点击选择后脚本将继续执行" --actions "yes:发布:primary,no:取消:danger" --input --wait

# 3. 快捷管理待办、定时 Python 脚本、随手记与勿扰模式
${cliCmd} todo add${cliExtra} "下午核对灰度指标" --in 30m --priority high
${cliCmd} todo add${cliExtra} "每日巡检脚本" --repeat cron --cron "0 9 * * 1-5" --python-file "/path/to/check.py" --trigger-mode notify_and_run
${cliCmd} capture${cliExtra} "明天下午 3 点开评审会" --commit
${cliCmd} dnd${cliExtra} on --minutes 60
${cliCmd} note add${cliExtra} "会议纪要：接口已联调通过" --category meeting --tags "项目,纪要"`
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
          开放接入与回调调试台
        </h1>
        <p className="mt-1 text-[13px]" style={{ color: 'var(--dp-text-secondary)' }}>
          支持入站 HTTP Webhook、远端多频道出向 SSE 订阅（Wi-Fi 换 IP 自动重连）、同步阻塞等待、MCP Server 与 CLI 五种通用接入方式。
        </p>
      </div>

      {/* Gateway Connection Banner */}
      <div className="dp-glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{
              background: gateway.running ? 'rgba(16,185,129,0.16)' : 'rgba(244,63,94,0.16)',
              color: gateway.running ? '#34D399' : '#FB7185'
            }}
          >
            <Radio className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                推送网关 {gateway.running ? '运行中' : '未启动'}
              </span>
              <code
                className="rounded-lg px-2 py-0.5 font-mono text-xs"
                style={{ background: 'var(--dp-bg-input)', color: palette.secondary }}
              >
                {gateway.host}:{gateway.port}
              </code>
              {gateway.host === '0.0.0.0' && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-400">
                  支持内网 / 局域网访问
                </span>
              )}
            </div>
            {gateway.lanUrls && gateway.lanUrls.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  内网推送地址：
                </span>
                {gateway.lanUrls.map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => void copyText(`lan-${u}`, `${u}/api/v1/notify`)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[11px] transition hover:brightness-125"
                    style={{
                      borderColor: 'var(--dp-border)',
                      background: 'var(--dp-bg-input)',
                      color: 'var(--dp-text-primary)'
                    }}
                    title="点击复制该内网推送接口地址"
                  >
                    <span>{u}</span>
                    {copiedKey === `lan-${u}` ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 opacity-60" />
                    )}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-1 text-xs" style={{ color: 'var(--dp-text-muted)' }}>
              {gateway.error
                ? gateway.error
                : settings.gatewayAuthEnabled
                  ? '已启用 Bearer Token 鉴权，内网与本机请求均需携带 Authorization 头。'
                  : gateway.host === '0.0.0.0'
                    ? '当前已监听 0.0.0.0（支持局域网/Docker/WSL 推送），建议在「偏好设置」开启 Bearer Token 鉴权保护安全。'
                    : '当前仅监听本机回环 127.0.0.1，可在「偏好设置」切换为 0.0.0.0 开放内网访问。'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            void copyText(
              'baseurl',
              `${gateway.lanUrls?.[0] || gateway.baseUrl}/api/v1/notify`
            )
          }
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:brightness-110"
          style={{
            borderColor: 'var(--dp-border-strong)',
            background: 'var(--dp-bg-input)',
            color: 'var(--dp-text-primary)'
          }}
        >
          {copiedKey === 'baseurl' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          复制推送接口地址
        </button>
      </div>

      {/* Generic Remote SSE Push Channels Card */}
      <div className="dp-glass-card rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{
                background: channels.some((c) => statusMap.get(c.id)?.state === 'connected')
                  ? 'rgba(16,185,129,0.16)'
                  : 'rgba(99,102,241,0.14)',
                color: channels.some((c) => statusMap.get(c.id)?.state === 'connected')
                  ? '#34D399'
                  : palette.primary
              }}
            >
              <Link2 className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                  远端推送频道订阅（出向 SSE · 多系统通用）
                </h2>
                <span
                  className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                  style={{
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-secondary)'
                  }}
                >
                  {channels.filter((c) => statusMap.get(c.id)?.state === 'connected').length} / {channels.length} 在线
                </span>
              </div>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--dp-text-muted)' }}>
                主动出向订阅任意内网/公网服务推送流，无需固定本机 IP 或开放入站端口；Wi-Fi 换 IP 或休眠唤醒自动重连并补拉漏推，直接复用标准通知 JSON 协议。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {channels.length > 0 && (
              <button
                type="button"
                onClick={() => void bridge.reconnectChannels()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition hover:brightness-110"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                全部重连
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setChannelFormOpen(false)
                setChannelFeedback(null)
                setImportOpen((v) => !v)
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition hover:brightness-110"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            >
              <Download className="h-3.5 w-3.5" />
              导入 JSON
            </button>
            <button
              type="button"
              onClick={openAddChannel}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-white transition hover:brightness-110"
              style={{ background: palette.primary }}
            >
              <Plus className="h-3.5 w-3.5" />
              新增订阅频道
            </button>
          </div>
        </div>

        {/* Quick JSON Import Box */}
        {importOpen && (
          <div
            className="rounded-2xl border p-4 space-y-2.5"
            style={{ borderColor: 'var(--dp-border-strong)', background: 'var(--dp-bg-input)' }}
          >
            <div className="text-xs font-medium" style={{ color: 'var(--dp-text-primary)' }}>
              粘贴外部系统提供的通用频道 JSON（支持单个对象或数组，自动按地址去重更新）
            </div>
            <textarea
              rows={4}
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              placeholder={`{\n  "name": "系统名称",\n  "streamUrl": "http://10.x.x.x:port/stream",\n  "subscriber": "你的标识（可选）",\n  "topics": ["tag1", "tag2"]\n}`}
              className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
              style={{
                borderColor: 'var(--dp-border)',
                background: 'var(--dp-bg-surface)',
                color: 'var(--dp-text-primary)'
              }}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="cursor-pointer rounded-xl border px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleImportJson()}
                className="cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white"
                style={{ background: palette.primary }}
              >
                导入并连接
              </button>
            </div>
          </div>
        )}

        {/* Add / Edit Channel Form */}
        {channelFormOpen && (
          <div
            className="rounded-2xl border p-4 space-y-3"
            style={{ borderColor: 'var(--dp-border-strong)', background: 'var(--dp-bg-input)' }}
          >
            <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              {editingChannelId ? '编辑远端推送频道' : '新增远端推送频道'}
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  频道名称
                </label>
                <input
                  type="text"
                  value={chName}
                  onChange={(e) => setChName(e.target.value)}
                  placeholder="如：发布告警 / 业务系统"
                  className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border)',
                    background: 'var(--dp-bg-surface)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>
              <div className="md:col-span-8">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  SSE 订阅地址（支持内网 / 公网）
                </label>
                <input
                  type="text"
                  value={chUrl}
                  onChange={(e) => setChUrl(e.target.value)}
                  placeholder="http://10.x.x.x:3780/events"
                  className="w-full rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border)',
                    background: 'var(--dp-bg-surface)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>
              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  订阅者标识（可选，按人过滤）
                </label>
                <input
                  type="text"
                  value={chSubscriber}
                  onChange={(e) => setChSubscriber(e.target.value)}
                  placeholder="姓名 / 用户名 / 工号"
                  className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border)',
                    background: 'var(--dp-bg-surface)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>
              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  订阅标签 Topics（可选，逗号分隔）
                </label>
                <input
                  type="text"
                  value={chTopics}
                  onChange={(e) => setChTopics(e.target.value)}
                  placeholder="如：alert, deploy 或 ALL"
                  className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border)',
                    background: 'var(--dp-bg-surface)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>
              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  鉴权 Bearer Token（可选）
                </label>
                <input
                  type="password"
                  value={chToken}
                  onChange={(e) => setChToken(e.target.value)}
                  placeholder="留空则不带 Authorization 头"
                  className="w-full rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border)',
                    background: 'var(--dp-bg-surface)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setChannelFormOpen(false)}
                className="cursor-pointer rounded-xl border px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void saveChannelForm()}
                className="cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white"
                style={{ background: palette.primary }}
              >
                保存并连接
              </button>
            </div>
          </div>
        )}

        {channelFeedback && (
          <div
            className="rounded-xl border px-3 py-2 text-xs"
            style={{
              borderColor: channelFeedback.ok ? 'rgba(16,185,129,0.35)' : 'rgba(244,63,94,0.35)',
              background: channelFeedback.ok ? 'rgba(16,185,129,0.1)' : 'rgba(244,63,94,0.1)',
              color: channelFeedback.ok ? '#34D399' : '#FB7185'
            }}
          >
            {channelFeedback.text}
          </div>
        )}

        {/* Subscribed Channels List */}
        {channels.length === 0 ? (
          <div
            className="rounded-2xl border border-dashed px-4 py-5 text-center text-xs"
            style={{ borderColor: 'var(--dp-border-strong)', color: 'var(--dp-text-muted)' }}
          >
            尚未订阅任何远端推送频道。点击右上角「新增订阅频道」或「导入 JSON」即可接入任意支持 SSE 的内网/公网服务（Wi-Fi 换 IP 自动无感重连）。
          </div>
        ) : (
          <div className="space-y-2.5">
            {channels.map((ch) => {
              const st = statusMap.get(ch.id)
              const state = st?.state ?? (ch.enabled ? 'connecting' : 'disabled')
              return (
                <div
                  key={ch.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-3.5 py-3"
                  style={{ borderColor: 'var(--dp-border)', background: 'var(--dp-bg-input)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                        {ch.name}
                      </span>
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          background:
                            state === 'connected'
                              ? 'rgba(16,185,129,0.16)'
                              : state === 'connecting' || state === 'reconnecting'
                                ? 'rgba(245,158,11,0.16)'
                                : state === 'error'
                                  ? 'rgba(244,63,94,0.16)'
                                  : 'var(--dp-bg-surface)',
                          color:
                            state === 'connected'
                              ? '#34D399'
                              : state === 'connecting' || state === 'reconnecting'
                                ? '#FBBF24'
                                : state === 'error'
                                  ? '#FB7185'
                                  : 'var(--dp-text-muted)'
                        }}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{
                            background:
                              state === 'connected'
                                ? '#34D399'
                                : state === 'connecting' || state === 'reconnecting'
                                  ? '#FBBF24'
                                  : state === 'error'
                                    ? '#FB7185'
                                    : 'var(--dp-text-muted)'
                          }}
                        />
                        {state === 'connected'
                          ? `已连接${st?.observedIp ? ` · ${st.observedIp}` : ''}`
                          : state === 'connecting'
                            ? '连接中...'
                            : state === 'reconnecting'
                              ? '自动重连中...'
                              : state === 'error'
                                ? '异常'
                                : '已暂停'}
                      </span>
                      {ch.subscriber && (
                        <span
                          className="rounded-md px-1.5 py-0.5 text-[10.5px]"
                          style={{ background: 'var(--dp-bg-surface)', color: 'var(--dp-text-secondary)' }}
                        >
                          @{ch.subscriber}
                        </span>
                      )}
                      {ch.topics.map((t) => (
                        <span
                          key={t}
                          className="rounded-md px-1.5 py-0.5 font-mono text-[10.5px]"
                          style={{ background: palette.soft, color: palette.primary }}
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                      {ch.streamUrl}
                      {st && st.lastEventId >= 0 ? ` · 位点 #${st.lastEventId}` : ''}
                    </div>
                    {st?.lastError && (
                      <div className="mt-1 text-[11px] text-rose-400">{st.lastError}</div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <label className="inline-flex cursor-pointer items-center gap-1 text-[11px]" style={{ color: 'var(--dp-text-secondary)' }}>
                      <input
                        type="checkbox"
                        checked={ch.enabled}
                        onChange={(e) => void toggleChannelEnabled(ch.id, e.target.checked)}
                        className="h-3.5 w-3.5"
                        style={{ accentColor: palette.primary }}
                      />
                      启用
                    </label>
                    <button
                      type="button"
                      onClick={() => void bridge.reconnectChannels(ch.id)}
                      className="cursor-pointer rounded-lg border p-1.5 transition hover:brightness-125"
                      style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-secondary)' }}
                      title="立即重连"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditChannel(ch)}
                      className="cursor-pointer rounded-lg border p-1.5 transition hover:brightness-125"
                      style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-secondary)' }}
                      title="编辑频道"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteChannel(ch.id)}
                      className="cursor-pointer rounded-lg border p-1.5 text-rose-400 transition hover:bg-rose-500/10"
                      style={{ borderColor: 'var(--dp-border)' }}
                      title="移除频道"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="font-mono text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
          本机设备标识 (clientId)：{settings.deviceId || '自动生成'}
        </div>
      </div>

      {/* Live Push Playground + Live Callback Echo Receiver */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Interactive Simulator */}
        <div className="dp-glass-card rounded-3xl p-5 space-y-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              在线推送与交互模拟器
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'approval', label: '审批+备注' },
                  { id: 'multi', label: '多选标签' },
                  { id: 'input', label: '文本输入' },
                  { id: 'alert', label: '紧急带链接' }
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className="cursor-pointer rounded-lg border px-2 py-1 text-[11px] font-medium transition hover:brightness-110"
                  style={{
                    borderColor: 'var(--dp-border)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-secondary)'
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                来源应用 (source)
              </label>
              <input
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                紧急程度 & 交互类型
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as NotificationUrgency)}
                  className="rounded-xl border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border-strong)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-primary)'
                  }}
                >
                  <option value="normal">普通</option>
                  <option value="high">重要</option>
                  <option value="urgent">紧急强提醒</option>
                </select>
                <select
                  value={interactionType}
                  onChange={(e) => setInteractionType(e.target.value as InteractionType)}
                  className="rounded-xl border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border-strong)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-primary)'
                  }}
                >
                  <option value="actions_with_input">选项+输入</option>
                  <option value="single_select">单选按钮</option>
                  <option value="multi_select">多选标签</option>
                  <option value="text_input">纯文本回复</option>
                  <option value="confirm">强确认</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              标题 (title)
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              正文消息（自动支持裸链接 https://... 与 Markdown [文本](https://...) 跳转）
            </label>
            <textarea
              rows={2}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full resize-none rounded-xl border px-3 py-2 text-xs outline-none"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                附带跳转按钮链接（可选）
              </label>
              <input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                按钮文案
              </label>
              <input
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder="打开详情"
                className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              />
            </div>
          </div>

          {interactionType !== 'text_input' && (
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                交互选项（每行格式：id:按钮文字:样式 primary/secondary/danger/success）
              </label>
              <textarea
                rows={3}
                value={actionsText}
                onChange={(e) => setActionsText(e.target.value)}
                className="w-full resize-none rounded-xl border px-3 py-2 font-mono text-[11.5px] outline-none"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              用户选择后的回调地址 (callback.url · 默认指向内置回声接收器实时验证)
            </label>
            <input
              value={callbackUrl}
              onChange={(e) => setCallbackUrl(e.target.value)}
              className="w-full rounded-xl border px-3 py-1.5 font-mono text-[11.5px] outline-none"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs" style={{ color: 'var(--dp-text-secondary)' }}>
              <input
                type="checkbox"
                checked={useSyncWait}
                onChange={(e) => setUseSyncWait(e.target.checked)}
                style={{ accentColor: palette.primary }}
              />
              同步阻塞等待用户回复后再返回 HTTP 响应 (`waitForResponse`)
            </label>

            <button
              type="button"
              disabled={sending || !gateway.running}
              onClick={() => void sendPlaygroundRequest()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110 disabled:opacity-50"
              style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
            >
              <Play className="h-3.5 w-3.5" />
              {sending ? (useSyncWait ? '等待桌宠响应中...' : '发送中...') : '立即推送到桌宠'}
            </button>
          </div>

          {lastResult && (
            <div className="rounded-xl border p-3" style={{ borderColor: 'var(--dp-border)', background: 'var(--dp-bg-input)' }}>
              <div className="mb-1 text-[10.5px] font-semibold" style={{ color: palette.secondary }}>
                接口返回结果
              </div>
              <pre className="dp-scroll max-h-36 overflow-x-auto font-mono text-[11px]" style={{ color: 'var(--dp-text-primary)' }}>
                {lastResult}
              </pre>
            </div>
          )}
        </div>

        {/* Right: Built-in Callback Echo Inspector */}
        <div className="dp-glass-card flex flex-col rounded-3xl p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4" style={{ color: palette.primary }} />
              <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                回调结果实时监听
              </h2>
            </div>
            {callbackEchoes.length > 0 && (
              <button
                type="button"
                onClick={() => void bridge.clearCallbackEchoes()}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] hover:text-rose-400"
                style={{ color: 'var(--dp-text-muted)' }}
              >
                <Trash2 className="h-3 w-3" />
                清空
              </button>
            )}
          </div>
          <p className="mt-1 text-[11.5px]" style={{ color: 'var(--dp-text-muted)' }}>
            在桌宠气泡上点击选项或输入回复后，DeskPulse 投递给 <code className="font-mono">/debug/callback-echo</code> 的完整 JSON 会实时出现在这里。
          </p>

          <div className="dp-scroll mt-3 flex-1 space-y-2.5 max-h-[450px] pr-1">
            {callbackEchoes.length === 0 ? (
              <div
                className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed p-4 text-center"
                style={{ borderColor: 'var(--dp-border-strong)' }}
              >
                <Webhook className="mb-2 h-6 w-6 opacity-35" style={{ color: palette.secondary }} />
                <p className="text-xs font-medium" style={{ color: 'var(--dp-text-secondary)' }}>
                  尚未收到回调请求
                </p>
                <p className="mt-1 text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  点击左侧「立即推送到桌宠」，然后在桌面气泡上操作即可看到真实回调数据。
                </p>
              </div>
            ) : (
              callbackEchoes.map((echo) => (
                <div
                  key={echo.id}
                  className="rounded-2xl border p-3"
                  style={{ borderColor: 'var(--dp-border)', background: 'var(--dp-bg-input)' }}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono font-semibold text-emerald-400">
                      {echo.method} 200
                    </span>
                    <span style={{ color: 'var(--dp-text-muted)' }}>
                      {formatRelativeTime(echo.receivedAt)}
                    </span>
                  </div>
                  <pre
                    className="dp-scroll mt-2 max-h-48 overflow-x-auto font-mono text-[11px] leading-relaxed"
                    style={{ color: 'var(--dp-text-primary)' }}
                  >
                    {JSON.stringify(echo.body, null, 2)}
                  </pre>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Multi-Channel Integration Snippets */}
      <div className="dp-glass-card rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4" style={{ color: palette.secondary }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              全协议接入代码快速复制
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'webhook', label: 'HTTP Webhook' },
                { id: 'sse', label: '远端长连 (SSE)' },
                { id: 'sync', label: '同步等待' },
                { id: 'mcp_http', label: 'HTTP MCP (免 Node)' },
                { id: 'mcp', label: 'Stdio MCP' },
                { id: 'cli', label: '命令行 CLI' }
              ] as Array<{ id: GuideTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setGuideTab(t.id)}
                className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition"
                style={{
                  borderColor: guideTab === t.id ? palette.primary : 'var(--dp-border)',
                  background: guideTab === t.id ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)',
                  color: guideTab === t.id ? 'var(--dp-text-primary)' : 'var(--dp-text-secondary)'
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative mt-4">
          <button
            type="button"
            onClick={() => void copyText(guideTab, snippets[guideTab])}
            className="absolute top-3 right-3 inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:brightness-110"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-bg-surface)',
              color: 'var(--dp-text-primary)'
            }}
          >
            {copiedKey === guideTab ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                已复制
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                复制代码
              </>
            )}
          </button>

          <pre
            className="dp-scroll overflow-x-auto rounded-2xl border p-4 pr-24 font-mono text-[11.5px] leading-relaxed"
            style={{
              borderColor: 'var(--dp-border)',
              background: 'var(--dp-bg-input)',
              color: 'var(--dp-text-primary)'
            }}
          >
            <Terminal className="mr-1.5 inline h-3.5 w-3.5 opacity-50" />
            {snippets[guideTab]}
          </pre>
        </div>
      </div>
    </div>
  )
}
