import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Send,
  Terminal,
  Trash2,
  Webhook,
  XCircle,
  Zap
} from 'lucide-react'
import type { AppStateSnapshot, NotificationItem, ScriptRunRecord } from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { formatRelativeTime } from '@renderer/lib/time'
import { RichMessage } from '@renderer/components/common/RichMessage'

interface NotificationsViewProps {
  snapshot: AppStateSnapshot
}

type FilterMode = 'all' | 'pending' | 'responded' | 'callback_failed'

export const NotificationsView: React.FC<NotificationsViewProps> = ({ snapshot }) => {
  const [filter, setFilter] = useState<FilterMode>('all')
  const [draftInputs, setDraftInputs] = useState<Record<string, string>>({})
  const [multiDrafts, setMultiDrafts] = useState<Record<string, string[]>>({})
  const [inlineErrors, setInlineErrors] = useState<Record<string, string>>({})
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [expandedRunNotifIds, setExpandedRunNotifIds] = useState<Record<string, boolean>>({})

  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[snapshot.settings.accent] ?? ACCENT_TOKENS.iris

  const scriptRunMap = useMemo(() => {
    const map = new Map<string, ScriptRunRecord>()
    for (const r of snapshot.scriptRuns ?? []) map.set(r.id, r)
    return map
  }, [snapshot.scriptRuns])

  const stats = useMemo(() => {
    const total = snapshot.notifications.length
    const pending = snapshot.notifications.filter((n) => n.status === 'pending').length
    const responded = snapshot.notifications.filter((n) => n.status === 'responded').length
    const withCb = snapshot.notifications.filter((n) => n.callback?.url)
    const deliveredCb = withCb.filter((n) => n.callbackDelivery.status === 'delivered').length
    const failedCb = withCb.filter((n) => n.callbackDelivery.status === 'failed').length
    return { total, pending, responded, withCbCount: withCb.length, deliveredCb, failedCb }
  }, [snapshot.notifications])

  const filtered = useMemo(() => {
    return snapshot.notifications.filter((n) => {
      if (filter === 'pending') return n.status === 'pending'
      if (filter === 'responded') return n.status !== 'pending'
      if (filter === 'callback_failed') return n.callbackDelivery.status === 'failed'
      return true
    })
  }, [snapshot.notifications, filter])

  const getDraftText = (item: NotificationItem): string => {
    return draftInputs[item.id] ?? item.interaction.defaultText ?? ''
  }

  const handleInlineAction = async (item: NotificationItem, actionId: string): Promise<void> => {
    const text = getDraftText(item).trim()
    if (
      item.interaction.type === 'actions_with_input' &&
      item.interaction.inputRequired &&
      !text
    ) {
      setInlineErrors((prev) => ({ ...prev, [item.id]: '请先填写回复内容后再提交' }))
      return
    }
    setInlineErrors((prev) => {
      const next = { ...prev }
      delete next[item.id]
      return next
    })
    const isSnooze = actionId.startsWith('snooze_')
    await bridge.respondNotification({
      id: item.id,
      outcome: isSnooze ? 'snoozed' : 'responded',
      actionId,
      selectedIds: [actionId],
      text: text || undefined,
      snoozeMinutes: isSnooze ? Number.parseInt(actionId.replace('snooze_', ''), 10) || 10 : undefined
    })
  }

  const handleInlineTextSubmit = async (item: NotificationItem): Promise<void> => {
    const val = getDraftText(item).trim()
    if (!val) {
      setInlineErrors((prev) => ({ ...prev, [item.id]: '请输入回复内容' }))
      return
    }
    setInlineErrors((prev) => {
      const next = { ...prev }
      delete next[item.id]
      return next
    })
    await bridge.respondNotification({
      id: item.id,
      outcome: 'responded',
      text: val
    })
  }

  const handleRetry = async (id: string): Promise<void> => {
    setRetryingId(id)
    try {
      await bridge.retryCallback(id)
    } finally {
      setRetryingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
            通知中心
          </h1>
          <p className="mt-1 text-[13px]" style={{ color: 'var(--dp-text-secondary)' }}>
            汇总来自外部应用、AI Agent、CLI 与定时待办的全部桌面强提醒，并追踪回调送达状态。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void bridge.triggerTestNotification()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110"
            style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
          >
            <Send className="h-3.5 w-3.5" />
            发送演示强提醒
          </button>
          {snapshot.notifications.some((n) => n.status !== 'pending') && (
            <button
              type="button"
              onClick={() => void bridge.clearNotifications(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition hover:brightness-110"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-surface)',
                color: 'var(--dp-text-secondary)'
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              清理已处理
            </button>
          )}
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <MetricCard
          label="待处理强提醒"
          value={String(stats.pending)}
          sub={stats.pending > 0 ? '桌宠气泡已就绪' : '当前无阻塞提醒'}
          accent={stats.pending > 0 ? '#FB7185' : palette.primary}
        />
        <MetricCard
          label="已响应记录"
          value={String(stats.responded)}
          sub={`共留存 ${stats.total} 条历史`}
          accent={palette.secondary}
        />
        <MetricCard
          label="回调成功投递"
          value={stats.withCbCount > 0 ? `${stats.deliveredCb}/${stats.withCbCount}` : '—'}
          sub={stats.failedCb > 0 ? `${stats.failedCb} 条待重试` : '自动 3 次退避重试'}
          accent={stats.failedCb > 0 ? '#F59E0B' : '#10B981'}
        />
        <MetricCard
          label="本地推送网关"
          value={snapshot.gateway.running ? `:${snapshot.gateway.port}` : '离线'}
          sub={snapshot.gateway.running ? 'HTTP / Sync / MCP 就绪' : snapshot.gateway.error || '请检查端口'}
          accent={snapshot.gateway.running ? '#10B981' : '#F43F5E'}
        />
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: `全部 (${stats.total})` },
            { id: 'pending', label: `待处理 (${stats.pending})` },
            { id: 'responded', label: `已处理 (${stats.total - stats.pending})` },
            { id: 'callback_failed', label: `回调异常 (${stats.failedCb})` }
          ] as Array<{ id: FilterMode; label: string }>
        ).map((tab) => {
          const active = filter === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className="cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition"
              style={{
                borderColor: active ? palette.primary : 'var(--dp-border)',
                background: active ? 'var(--dp-accent-soft)' : 'var(--dp-bg-surface)',
                color: active ? 'var(--dp-text-primary)' : 'var(--dp-text-secondary)'
              }}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* Notification Feed */}
      {filtered.length === 0 ? (
        <div className="dp-glass-card flex flex-col items-center justify-center rounded-3xl px-6 py-16 text-center">
          <div
            className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl"
            style={{ background: 'var(--dp-accent-soft)', color: palette.primary }}
          >
            <Bell className="h-6 w-6" />
          </div>
          <h3 className="text-[15px] font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
            {filter === 'pending' ? '所有强提醒都已处理完毕' : '暂无通知记录'}
          </h3>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed" style={{ color: 'var(--dp-text-secondary)' }}>
            点击右上角「发送演示强提醒」立即体验桌面气泡与回调，或在「接入与调试」中复制 API / MCP 配置接入你的其他应用。
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const isPending = item.status === 'pending'
            const UrgencyIcon =
              item.urgency === 'urgent' ? AlertTriangle : item.urgency === 'high' ? BellRing : Zap
            const urgencyColor =
              item.urgency === 'urgent'
                ? '#FB7185'
                : item.urgency === 'high'
                  ? '#FBBF24'
                  : palette.secondary

            const actions = item.interaction.actions ?? []
            const multiSel = multiDrafts[item.id] ?? []
            const linkedRun = item.scriptRunId ? scriptRunMap.get(item.scriptRunId) : undefined
            const runExpanded = Boolean(expandedRunNotifIds[item.id])

            return (
              <div
                key={item.id}
                className="dp-glass-card rounded-2xl p-4 transition"
                style={{
                  borderColor: isPending ? `${urgencyColor}55` : 'var(--dp-border)'
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ background: `${urgencyColor}20`, color: urgencyColor }}
                      >
                        <UrgencyIcon className="h-3 w-3" />
                        {item.source}
                      </span>

                      <StatusBadge status={item.status} />

                      {item.waitMode === 'sync' && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px]"
                          style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-secondary)' }}
                        >
                          <Clock className="h-2.5 w-2.5" />
                          同步等待
                        </span>
                      )}

                      <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </div>

                    <h3
                      className="mt-2 text-[15px] font-semibold"
                      style={{ color: 'var(--dp-text-primary)' }}
                    >
                      {item.title}
                    </h3>

                    <RichMessage
                      text={item.message}
                      links={item.links}
                      className="mt-1 text-[13px] opacity-90"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => void bridge.deleteNotification(item.id)}
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg transition hover:bg-rose-500/15 hover:text-rose-400"
                    style={{ color: 'var(--dp-text-muted)' }}
                    title="删除记录"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Inline Responder for Pending Notifications */}
                {isPending && (
                  <div
                    className="mt-3.5 rounded-xl border p-3 space-y-2.5"
                    style={{ borderColor: 'var(--dp-border)', background: 'var(--dp-bg-input)' }}
                  >
                    {(item.interaction.type === 'text_input' ||
                      item.interaction.type === 'actions_with_input') && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={getDraftText(item)}
                          onChange={(e) => {
                            const val = e.target.value
                            setDraftInputs((prev) => ({ ...prev, [item.id]: val }))
                            if (inlineErrors[item.id]) {
                              setInlineErrors((prev) => {
                                const next = { ...prev }
                                delete next[item.id]
                                return next
                              })
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && item.interaction.type === 'text_input') {
                              e.preventDefault()
                              void handleInlineTextSubmit(item)
                            }
                          }}
                          placeholder={item.interaction.inputPlaceholder || '输入回复内容...'}
                          className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                          style={{
                            borderColor: inlineErrors[item.id] ? '#FB7185' : 'var(--dp-border-strong)',
                            background: 'var(--dp-bg-surface)',
                            color: 'var(--dp-text-primary)'
                          }}
                        />
                        {item.interaction.type === 'text_input' && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleInlineTextSubmit(item)}
                              className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                              style={{ background: palette.primary }}
                            >
                              发送
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void bridge.respondNotification({ id: item.id, outcome: 'dismissed' })
                              }
                              className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs"
                              style={{ color: 'var(--dp-text-muted)' }}
                            >
                              忽略
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {inlineErrors[item.id] && (
                      <p className="text-[11px] font-medium text-rose-400">{inlineErrors[item.id]}</p>
                    )}

                    {item.interaction.type === 'multi_select' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {actions.map((act) => {
                          const checked = multiSel.includes(act.id)
                          return (
                            <button
                              key={act.id}
                              type="button"
                              onClick={() =>
                                setMultiDrafts((prev) => ({
                                  ...prev,
                                  [item.id]: checked
                                    ? multiSel.filter((id) => id !== act.id)
                                    : [...multiSel, act.id]
                                }))
                              }
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                              style={{
                                borderColor: checked ? palette.primary : 'var(--dp-border-strong)',
                                background: checked ? 'var(--dp-accent-soft)' : 'var(--dp-bg-surface)',
                                color: 'var(--dp-text-primary)'
                              }}
                            >
                              {checked && <Check className="h-3 w-3" style={{ color: palette.primary }} />}
                              {act.label}
                            </button>
                          )
                        })}
                        <button
                          type="button"
                          disabled={multiSel.length === 0}
                          onClick={() =>
                            void bridge.respondNotification({
                              id: item.id,
                              outcome: 'responded',
                              actionId: multiSel[0],
                              selectedIds: multiSel
                            })
                          }
                          className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                          style={{ background: palette.primary }}
                        >
                          提交选择 ({multiSel.length})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void bridge.respondNotification({ id: item.id, outcome: 'dismissed' })
                          }
                          className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs"
                          style={{ color: 'var(--dp-text-muted)' }}
                        >
                          忽略
                        </button>
                      </div>
                    ) : (
                      item.interaction.type !== 'text_input' && (
                        <div className="flex flex-wrap items-center gap-2">
                          {actions.map((act, idx) => (
                            <button
                              key={act.id}
                              type="button"
                              onClick={() => void handleInlineAction(item, act.id)}
                              className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition hover:brightness-110"
                              style={
                                act.style === 'primary' || (!act.style && idx === 0)
                                  ? { background: palette.primary, color: '#FFFFFF' }
                                  : act.style === 'success'
                                    ? { background: '#10B981', color: '#FFFFFF' }
                                    : act.style === 'danger'
                                      ? {
                                          background: 'rgba(244,63,94,0.16)',
                                          color: '#FB7185'
                                        }
                                      : {
                                          background: 'var(--dp-bg-surface)',
                                          color: 'var(--dp-text-primary)',
                                          border: '1px solid var(--dp-border-strong)'
                                        }
                              }
                            >
                              {act.label}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() =>
                              void bridge.respondNotification({ id: item.id, outcome: 'dismissed' })
                            }
                            className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs"
                            style={{ color: 'var(--dp-text-muted)' }}
                          >
                            忽略
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}

                {/* Linked Python Script Run Status */}
                {linkedRun && (
                  <div
                    className="mt-3 rounded-xl border p-2.5 space-y-2"
                    style={{ borderColor: 'var(--dp-border)', background: 'var(--dp-bg-input)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span
                        className="inline-flex items-center gap-1.5 font-medium"
                        style={{
                          color:
                            linkedRun.status === 'running'
                              ? '#38BDF8'
                              : linkedRun.status === 'success'
                                ? '#34D399'
                                : linkedRun.status === 'cancelled'
                                  ? 'var(--dp-text-muted)'
                                  : '#FB7185'
                        }}
                      >
                        {linkedRun.status === 'running' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Terminal className="h-3.5 w-3.5" />
                        )}
                        <span>
                          联动 Python 脚本「{linkedRun.scriptLabel}」：
                          {linkedRun.status === 'running'
                            ? '运行中...'
                            : linkedRun.status === 'success'
                              ? `执行成功 (${
                                  typeof linkedRun.durationMs === 'number'
                                    ? linkedRun.durationMs < 1000
                                      ? `${linkedRun.durationMs}ms`
                                      : `${(linkedRun.durationMs / 1000).toFixed(2)}s`
                                    : '完成'
                                })`
                              : linkedRun.status === 'timeout'
                                ? '执行超时'
                                : linkedRun.status === 'cancelled'
                                  ? '已停止'
                                  : `执行失败 (exit ${linkedRun.exitCode ?? 'err'})`}
                        </span>
                      </span>

                      {(linkedRun.stdout || linkedRun.stderr || linkedRun.error) && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedRunNotifIds((prev) => ({
                              ...prev,
                              [item.id]: !prev[item.id]
                            }))
                          }
                          className="cursor-pointer rounded-lg border px-2 py-0.5 text-[10.5px]"
                          style={{
                            borderColor: 'var(--dp-border-strong)',
                            color: 'var(--dp-text-secondary)'
                          }}
                        >
                          {runExpanded ? '收起输出' : '查看输出'}
                        </button>
                      )}
                    </div>

                    {runExpanded && (
                      <div className="space-y-1.5">
                        {linkedRun.error && (
                          <div className="rounded-lg bg-rose-500/12 px-2 py-1 text-[11px] text-rose-400">
                            {linkedRun.error}
                          </div>
                        )}
                        {linkedRun.stdout && (
                          <pre
                            className="dp-scroll max-h-36 overflow-auto rounded-lg border p-2 font-mono text-[11px] whitespace-pre-wrap break-all"
                            style={{
                              borderColor: 'var(--dp-border)',
                              background: 'var(--dp-bg-surface)',
                              color: 'var(--dp-text-primary)'
                            }}
                          >
                            {linkedRun.stdout}
                          </pre>
                        )}
                        {linkedRun.stderr && (
                          <pre className="dp-scroll max-h-36 overflow-auto rounded-lg border border-rose-500/30 bg-rose-500/8 p-2 font-mono text-[11px] whitespace-pre-wrap break-all text-rose-300">
                            {linkedRun.stderr}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* User Response Summary & Callback Delivery Audit */}
                {(item.response || item.callback?.url) && (
                  <div
                    className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs"
                    style={{ borderColor: 'var(--dp-border)' }}
                  >
                    {item.response ? (
                      <div className="flex flex-wrap items-center gap-2" style={{ color: 'var(--dp-text-secondary)' }}>
                        <span className="font-medium" style={{ color: 'var(--dp-text-primary)' }}>
                          你的回复：
                        </span>
                        {item.response.selectedIds && item.response.selectedIds.length > 0 ? (
                          <span
                            className="rounded-md px-2 py-0.5 font-mono text-[11px]"
                            style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
                          >
                            {item.response.selectedIds.join(', ')}
                          </span>
                        ) : item.response.actionId ? (
                          <span
                            className="rounded-md px-2 py-0.5 font-mono text-[11px]"
                            style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
                          >
                            {item.response.actionId}
                          </span>
                        ) : null}
                        {item.response.text && (
                          <span className="rounded-md px-2 py-0.5" style={{ background: 'var(--dp-bg-input)' }}>
                            “{item.response.text}”
                          </span>
                        )}
                        {item.response.outcome === 'snoozed' && (
                          <span>已推迟 {item.response.snoozeMinutes ?? 10} 分钟</span>
                        )}
                        {item.response.outcome === 'dismissed' && <span>已忽略</span>}
                        {item.response.outcome === 'timeout' && <span>已超时</span>}
                        {item.response.outcome === 'cancelled' && <span>已取消</span>}
                      </div>
                    ) : (
                      <span />
                    )}

                    {item.callback?.url && (
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                          style={{
                            background:
                              item.callbackDelivery.status === 'delivered'
                                ? 'rgba(16,185,129,0.14)'
                                : item.callbackDelivery.status === 'failed'
                                  ? 'rgba(244,63,94,0.14)'
                                  : 'var(--dp-bg-input)',
                            color:
                              item.callbackDelivery.status === 'delivered'
                                ? '#34D399'
                                : item.callbackDelivery.status === 'failed'
                                  ? '#FB7185'
                                  : 'var(--dp-text-secondary)'
                          }}
                          title={item.callbackDelivery.lastError || item.callback.url}
                        >
                          <Webhook className="h-3 w-3" />
                          {item.callbackDelivery.status === 'delivered'
                            ? `回调已送达 (${item.callbackDelivery.lastStatusCode ?? 200})`
                            : item.callbackDelivery.status === 'failed'
                              ? `回调失败 (${item.callbackDelivery.lastError ?? '错误'})`
                              : isPending
                                ? '等待回复后回调'
                                : `投递中 (第 ${item.callbackDelivery.attempts} 次)`}
                        </span>

                        {!isPending && item.callbackDelivery.status === 'failed' && (
                          <button
                            type="button"
                            disabled={retryingId === item.id}
                            onClick={() => void handleRetry(item.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition hover:brightness-110"
                            style={{
                              borderColor: 'var(--dp-border-strong)',
                              color: 'var(--dp-text-primary)'
                            }}
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${retryingId === item.id ? 'animate-spin' : ''}`}
                            />
                            重试回调
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

const MetricCard: React.FC<{ label: string; value: string; sub: string; accent: string }> = ({
  label,
  value,
  sub,
  accent
}) => (
  <div className="dp-glass-card rounded-2xl p-4">
    <div className="flex items-center justify-between">
      <span className="text-[11.5px] font-medium" style={{ color: 'var(--dp-text-secondary)' }}>
        {label}
      </span>
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accent }} />
    </div>
    <div
      className="dp-tabular mt-2 text-2xl font-semibold tracking-tight"
      style={{ color: 'var(--dp-text-primary)' }}
    >
      {value}
    </div>
    <div className="mt-1 truncate text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
      {sub}
    </div>
  </div>
)

const StatusBadge: React.FC<{ status: NotificationItem['status'] }> = ({ status }) => {
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-400">
        待处理
      </span>
    )
  }
  if (status === 'responded') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-400">
        <CheckCircle2 className="h-2.5 w-2.5" />
        已响应
      </span>
    )
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
      style={{ background: 'var(--dp-bg-input)', color: 'var(--dp-text-muted)' }}
    >
      <XCircle className="h-2.5 w-2.5" />
      {status === 'timeout' ? '已超时' : status === 'cancelled' ? '已取消' : '已忽略'}
    </span>
  )
}
