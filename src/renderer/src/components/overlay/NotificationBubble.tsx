import React, { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  AlertTriangle,
  BellRing,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Send,
  Terminal,
  Webhook,
  X,
  Zap
} from 'lucide-react'
import type {
  AccentPalette,
  NotificationAction,
  NotificationItem,
  RespondNotificationInput,
  ScriptRunRecord
} from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { formatRelativeTime } from '@renderer/lib/time'
import { RichMessage } from '@renderer/components/common/RichMessage'

interface NotificationBubbleProps {
  item: NotificationItem
  scriptRun?: ScriptRunRecord
  index: number
  total: number
  accent: AccentPalette
  onPrev: () => void
  onNext: () => void
  onRespond: (input: RespondNotificationInput) => Promise<void>
  onFocusChange?: (focused: boolean) => void
}

function getActionButtonClass(style: NotificationAction['style']): string {
  switch (style) {
    case 'primary':
      return 'text-white shadow-md hover:brightness-110'
    case 'success':
      return 'bg-emerald-500/90 text-white shadow-md shadow-emerald-500/20 hover:bg-emerald-500'
    case 'danger':
      return 'bg-rose-500/16 text-rose-400 border border-rose-500/30 hover:bg-rose-500/25'
    default:
      return 'border hover:brightness-110'
  }
}

export const NotificationBubble: React.FC<NotificationBubbleProps> = ({
  item,
  scriptRun,
  index,
  total,
  accent,
  onPrev,
  onNext,
  onRespond,
  onFocusChange
}) => {
  const [text, setText] = useState(item.interaction.defaultText ?? '')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const palette = ACCENT_TOKENS[accent] ?? ACCENT_TOKENS.iris

  useEffect(() => {
    setText(item.interaction.defaultText ?? '')
    setSelectedIds([])
    setValidationError(null)
    setSubmitting(false)
  }, [item.id, item.interaction.defaultText])

  const urgencyTheme =
    item.urgency === 'urgent'
      ? {
          color: '#FB7185',
          badgeBg: 'rgba(244, 63, 94, 0.16)',
          label: '紧急强提醒',
          icon: AlertTriangle
        }
      : item.urgency === 'high'
        ? {
            color: '#FBBF24',
            badgeBg: 'rgba(245, 158, 11, 0.16)',
            label: '重要提醒',
            icon: BellRing
          }
        : {
            color: palette.secondary,
            badgeBg: palette.soft,
            label: '即时通知',
            icon: Zap
          }

  const UrgencyIcon = urgencyTheme.icon

  const submitAction = async (action: NotificationAction): Promise<void> => {
    if (submitting) return
    if (
      item.interaction.type === 'actions_with_input' &&
      item.interaction.inputRequired &&
      !text.trim()
    ) {
      setValidationError('请先填写回复内容')
      inputRef.current?.focus()
      return
    }

    setSubmitting(true)
    try {
      const isSnooze = action.id.startsWith('snooze_')
      const snoozeMinutes = isSnooze
        ? Number.parseInt(action.id.replace('snooze_', ''), 10) || 10
        : undefined
      await onRespond({
        id: item.id,
        outcome: isSnooze ? 'snoozed' : 'responded',
        actionId: action.id,
        selectedIds: [action.id],
        text: text.trim() || undefined,
        snoozeMinutes
      })
    } finally {
      setSubmitting(false)
    }
  }

  const submitMulti = async (): Promise<void> => {
    if (submitting) return
    if (selectedIds.length === 0) {
      setValidationError('请至少选择一项')
      return
    }
    setSubmitting(true)
    try {
      await onRespond({
        id: item.id,
        outcome: 'responded',
        actionId: selectedIds[0],
        selectedIds,
        text: text.trim() || undefined
      })
    } finally {
      setSubmitting(false)
    }
  }

  const submitTextOnly = async (): Promise<void> => {
    if (submitting) return
    if (!text.trim()) {
      setValidationError('请输入回复内容')
      inputRef.current?.focus()
      return
    }
    setSubmitting(true)
    try {
      await onRespond({
        id: item.id,
        outcome: 'responded',
        text: text.trim()
      })
    } finally {
      setSubmitting(false)
    }
  }

  const handleDismiss = async (): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    try {
      await onRespond({
        id: item.id,
        outcome: 'dismissed'
      })
    } finally {
      setSubmitting(false)
    }
  }

  const latestHandlersRef = useRef({
    handleDismiss,
    submitAction,
    actions: item.interaction.actions,
    interactionType: item.interaction.type
  })
  latestHandlersRef.current = {
    handleDismiss,
    submitAction,
    actions: item.interaction.actions,
    interactionType: item.interaction.type
  }

  // Keyboard shortcuts when bubble is focused (respects custom action.shortcut or 1-9 fallback, Esc dismiss)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA'
      const cur = latestHandlersRef.current

      if (e.key === 'Escape') {
        e.preventDefault()
        void cur.handleDismiss()
        return
      }
      if (!inInput && cur.actions && cur.interactionType !== 'multi_select') {
        const lowerKey = e.key.toLowerCase()
        const customMatch = cur.actions.find(
          (act) => act.shortcut && act.shortcut.toLowerCase() === lowerKey
        )
        if (customMatch) {
          e.preventDefault()
          void cur.submitAction(customMatch)
          return
        }
        const idx = Number.parseInt(e.key, 10) - 1
        if (idx >= 0 && idx < cur.actions.length) {
          e.preventDefault()
          void cur.submitAction(cur.actions[idx])
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const callbackHost = React.useMemo(() => {
    if (!item.callback?.url) return null
    try {
      return new URL(item.callback.url).host
    } catch {
      return item.callback.url
    }
  }, [item.callback?.url])

  const showInput =
    item.interaction.type === 'text_input' || item.interaction.type === 'actions_with_input'
  const actions = item.interaction.actions ?? []

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.9, y: 14 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.92, y: 10 }}
      transition={{ type: 'spring', stiffness: 420, damping: 30, mass: 0.8 }}
      data-interactive="true"
      className="dp-glass-bubble relative w-[364px] max-w-[364px] shrink-0 overflow-hidden rounded-[22px] select-text"
      style={{
        boxShadow:
          item.urgency === 'urgent'
            ? '0 24px 56px -12px rgba(2,6,18,0.72), 0 0 0 1.5px rgba(244,63,94,0.55), inset 0 1px 0 rgba(255,255,255,0.22)'
            : undefined
      }}
    >
      {/* Top gradient specular accent hairline */}
      <div
        className="h-[2.5px] w-full"
        style={{
          background:
            item.urgency === 'urgent'
              ? 'linear-gradient(90deg, #F43F5E, #FB923C, #F43F5E)'
              : item.urgency === 'high'
                ? 'linear-gradient(90deg, #F59E0B, #FDE047, #FB923C)'
                : `linear-gradient(90deg, ${palette.primary}, ${palette.secondary})`
        }}
      />

      <div className="p-3.5">
        {/* Top Metadata Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
              style={{ background: urgencyTheme.badgeBg, color: urgencyTheme.color }}
            >
              <UrgencyIcon className="h-3 w-3 shrink-0" />
              <span className="max-w-[110px] truncate">{item.source}</span>
            </span>
            <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              {formatRelativeTime(item.createdAt)}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {total > 1 && (
              <div
                className="flex items-center gap-0.5 rounded-full border px-1 py-0.5 text-[10.5px]"
                style={{
                  borderColor: 'var(--dp-border)',
                  color: 'var(--dp-text-secondary)'
                }}
              >
                <button
                  type="button"
                  onClick={onPrev}
                  className="cursor-pointer rounded-full p-0.5 hover:bg-white/10"
                  title="上一条"
                >
                  <ChevronLeft className="h-3 w-3" />
                </button>
                <span className="dp-tabular px-1 font-medium">
                  {index + 1}/{total}
                </span>
                <button
                  type="button"
                  onClick={onNext}
                  className="cursor-pointer rounded-full p-0.5 hover:bg-white/10"
                  title="下一条"
                >
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleDismiss()}
              disabled={submitting}
              title="暂不处理 (Esc)"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-white/10"
              style={{ color: 'var(--dp-text-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Title & Rich Link-Aware Message */}
        <h3
          className="mt-2.5 text-[14.5px] font-semibold tracking-tight leading-snug"
          style={{ color: 'var(--dp-text-primary)' }}
        >
          {item.title}
        </h3>

        <div className="dp-scroll mt-1.5 max-h-[120px] pr-1">
          <RichMessage
            text={item.message}
            links={item.links}
            compact
            className="text-[12.5px]"
          />
        </div>

        {/* Multi-select interactive chips */}
        {item.interaction.type === 'multi_select' && actions.length > 0 && (
          <div className="mt-3 space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {actions.map((act) => {
                const checked = selectedIds.includes(act.id)
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => {
                      setValidationError(null)
                      setSelectedIds((prev) =>
                        prev.includes(act.id) ? prev.filter((id) => id !== act.id) : [...prev, act.id]
                      )
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition active:scale-[0.97]"
                    style={{
                      borderColor: checked ? palette.primary : 'var(--dp-border-strong)',
                      background: checked ? palette.soft : 'var(--dp-bg-input)',
                      color: checked ? 'var(--dp-text-primary)' : 'var(--dp-text-secondary)'
                    }}
                  >
                    <span
                      className="flex h-3.5 w-3.5 items-center justify-center rounded-[5px] border"
                      style={{
                        borderColor: checked ? palette.primary : 'var(--dp-border-strong)',
                        background: checked ? palette.primary : 'transparent'
                      }}
                    >
                      {checked && <Check className="h-2.5 w-2.5 text-white" />}
                    </span>
                    <span>{act.label}</span>
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitMulti()}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
              style={{
                background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`
              }}
            >
              <Check className="h-3.5 w-3.5" />
              <span>
                {item.interaction.submitLabel ||
                  (selectedIds.length > 0 ? `确认选择 (${selectedIds.length})` : '确认选择')}
              </span>
            </button>
          </div>
        )}

        {/* Inline Reply Input (text_input or actions_with_input) */}
        {showInput && (
          <div className="mt-3">
            <div
              className="flex items-end gap-1.5 rounded-xl border p-1.5 transition focus-within:ring-2"
              style={{
                background: 'var(--dp-bg-input)',
                borderColor: validationError ? '#FB7185' : 'var(--dp-border-strong)'
              }}
            >
              <textarea
                ref={inputRef}
                rows={item.interaction.type === 'text_input' ? 2 : 1}
                value={text}
                onFocus={() => onFocusChange?.(true)}
                onBlur={() => onFocusChange?.(false)}
                onChange={(e) => {
                  setValidationError(null)
                  setText(e.target.value)
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    item.interaction.type === 'text_input'
                  ) {
                    e.preventDefault()
                    void submitTextOnly()
                  }
                }}
                placeholder={item.interaction.inputPlaceholder || '输入你的回复内容...'}
                className="w-full resize-none bg-transparent px-2 py-1 text-xs outline-none placeholder:opacity-55"
                style={{ color: 'var(--dp-text-primary)' }}
              />
              {item.interaction.type === 'text_input' && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitTextOnly()}
                  className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-white transition hover:brightness-110 active:scale-95 disabled:opacity-50"
                  style={{
                    background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`
                  }}
                  title="发送回复 (Enter)"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {validationError && (
          <p className="mt-1.5 text-[11px] font-medium text-rose-400">{validationError}</p>
        )}

        {/* Action Buttons for confirm / single_select / actions_with_input / info */}
        {item.interaction.type !== 'multi_select' &&
          item.interaction.type !== 'text_input' &&
          actions.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {actions.map((act, idx) => {
                const isPrimary = act.style === 'primary' || (!act.style && idx === 0)
                const effectiveStyle = act.style ?? (idx === 0 ? 'primary' : 'secondary')
                return (
                  <button
                    key={act.id}
                    type="button"
                    disabled={submitting}
                    title={act.shortcut ? `${act.label} (快捷键 ${act.shortcut})` : act.label}
                    onClick={() => void submitAction(act)}
                    className={`flex grow shrink-0 max-w-full cursor-pointer items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-semibold whitespace-nowrap transition active:scale-[0.97] disabled:opacity-50 ${getActionButtonClass(
                      effectiveStyle
                    )}`}
                    style={
                      isPrimary
                        ? {
                            background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
                            boxShadow: `0 8px 20px -6px ${palette.glow}`
                          }
                        : effectiveStyle === 'secondary'
                          ? {
                              background: 'var(--dp-bg-input)',
                              borderColor: 'var(--dp-border-strong)',
                              color: 'var(--dp-text-primary)'
                            }
                          : undefined
                    }
                  >
                    <span className="min-w-0 truncate">{act.label}</span>
                    {act.shortcut && (
                      <kbd className="shrink-0 rounded bg-black/20 px-1 py-0.2 text-[9.5px] font-mono opacity-75">
                        {act.shortcut}
                      </kbd>
                    )}
                  </button>
                )
              })}
            </div>
          )}

        {/* Subtle Integration Footer */}
        {(item.waitMode === 'sync' || callbackHost || item.todoId || scriptRun) && (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[10.5px]"
            style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-muted)' }}
          >
            {scriptRun ? (
              <span
                className="inline-flex max-w-full items-center gap-1.5 truncate font-medium"
                style={{
                  color:
                    scriptRun.status === 'running'
                      ? '#38BDF8'
                      : scriptRun.status === 'success'
                        ? '#34D399'
                        : scriptRun.status === 'cancelled'
                          ? 'var(--dp-text-muted)'
                          : '#FB7185'
                }}
              >
                {scriptRun.status === 'running' ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                ) : (
                  <Terminal className="h-3 w-3 shrink-0" />
                )}
                <span className="truncate">
                  {scriptRun.status === 'running'
                    ? `Python 脚本运行中 · ${scriptRun.scriptLabel}`
                    : scriptRun.status === 'success'
                      ? `脚本执行成功 (${
                          typeof scriptRun.durationMs === 'number'
                            ? scriptRun.durationMs < 1000
                              ? `${scriptRun.durationMs}ms`
                              : `${(scriptRun.durationMs / 1000).toFixed(1)}s`
                            : '完成'
                        })`
                      : scriptRun.status === 'timeout'
                        ? `脚本执行超时 · ${scriptRun.scriptLabel}`
                        : scriptRun.status === 'cancelled'
                          ? `脚本已停止 · ${scriptRun.scriptLabel}`
                          : `脚本执行失败 (exit ${scriptRun.exitCode ?? 'err'})`}
                </span>
              </span>
            ) : item.waitMode === 'sync' ? (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" style={{ color: palette.secondary }} />
                发起方正在同步等待你的回复
              </span>
            ) : callbackHost ? (
              <span className="inline-flex max-w-full items-center gap-1 truncate">
                <Webhook className="h-3 w-3 shrink-0" style={{ color: palette.primary }} />
                <span className="truncate">回复后自动回调 → {callbackHost}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" style={{ color: palette.secondary }} />
                定时待办强提醒
              </span>
            )}
          </div>
        )}
      </div>
    </motion.div>
  )
}
