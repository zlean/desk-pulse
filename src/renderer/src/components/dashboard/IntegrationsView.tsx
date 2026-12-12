import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Code2,
  Copy,
  Play,
  Radio,
  Terminal,
  Trash2,
  Webhook
} from 'lucide-react'
import type {
  AppStateSnapshot,
  InteractionType,
  NotificationUrgency
} from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { formatRelativeTime } from '@renderer/lib/time'

interface IntegrationsViewProps {
  snapshot: AppStateSnapshot
}

type GuideTab = 'webhook' | 'sync' | 'mcp' | 'cli'

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({ snapshot }) => {
  const { gateway, settings, callbackEchoes } = snapshot
  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[settings.accent] ?? ACCENT_TOKENS.iris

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
  const mcpPath = snapshot.mcpServerPath || 'mcp/server.mjs'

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
      "headers": { "X-App-Secret": "your-secret" },
      "metadata": { "orderId": "88412" }
    }
  }'`,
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
    cli: `# 1. 异步推送带回调的强提醒（单行，Windows PowerShell / macOS / Linux 通用）
node cli/deskpulse.mjs notify${cliExtra} --source "ShellBot" --title "数据备份完成" --message "查看报告 https://example.com/report" --actions "ok:收到:primary,later:今晚 22:00:secondary" --callback-url "${echoUrl}"

# 2. 同步等待用户在桌宠上拍板（输出 JSON，适合脚本/Agent 串联）
node cli/deskpulse.mjs notify${cliExtra} --title "确认发布 v2.5?" --message "点击选择后脚本将继续执行" --actions "yes:发布:primary,no:取消:danger" --input --wait

# 3. 命令行快速添加定时待办 & 日常笔记
node cli/deskpulse.mjs todo add${cliExtra} "下午核对灰度指标" --in 30m --priority high
node cli/deskpulse.mjs note add${cliExtra} "会议纪要：接口已联调通过" --category meeting --tags "项目,纪要"`
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
          开放接入与回调调试台
        </h1>
        <p className="mt-1 text-[13px]" style={{ color: 'var(--dp-text-secondary)' }}>
          支持 HTTP Webhook 异步回调、同步阻塞等待、MCP Server 直连 AI 工具以及命令行 CLI 四种接入方式。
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
                className="accent-indigo-500"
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
              四种接入方式快速复制
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'webhook', label: 'HTTP Webhook 回调' },
                { id: 'sync', label: '同步阻塞等待' },
                { id: 'mcp', label: 'MCP Server (AI 工具)' },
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
