import React, { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  AlertTriangle,
  BellRing,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Send,
  Sparkles,
  Terminal,
  Webhook,
  X
} from 'lucide-react'
import type {
  AccentPalette,
  AiConfig,
  NotificationAction,
  NotificationItem,
  RespondNotificationInput,
  ScriptRunRecord
} from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { formatRelativeTime } from '@renderer/lib/time'
import { hasRichMarkdownSyntax, RichMessage } from '@renderer/components/common/RichMessage'
import { VoiceInputButton } from '@renderer/components/common/VoiceInputButton'

interface NotificationBubbleProps {
  item: NotificationItem
  scriptRun?: ScriptRunRecord
  aiConfig?: AiConfig
  index: number
  total: number
  accent: AccentPalette
  onCollapse?: () => void
  onPrev: () => void
  onNext: () => void
  onRespond: (input: RespondNotificationInput) => Promise<void>
  onFocusChange?: (focused: boolean) => void
}

function getActionButtonClass(style: NotificationAction['style']): string {
  switch (style) {
    case 'primary':
      return 'text-white hover:brightness-110'
    case 'success':
      return 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white hover:brightness-110'
    case 'danger':
      return 'bg-rose-500/14 text-rose-400 border border-rose-500/35 hover:bg-rose-500/22'
    default:
      return 'border hover:brightness-110'
  }
}

export const NotificationBubble: React.FC<NotificationBubbleProps> = ({
  item,
  scriptRun,
  aiConfig,
  index,
  total,
  accent,
  onCollapse,
  onPrev,
  onNext,
  onRespond,
  onFocusChange
}) => {
  const [text, setText] = useState(item.interaction.defaultText ?? '')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [showSnoozeMenu, setShowSnoozeMenu] = useState(false)
  const [headerTip, setHeaderTip] = useState<string | null>(null)
  const [remainingSec, setRemainingSec] = useState<number | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const palette = ACCENT_TOKENS[accent] ?? ACCENT_TOKENS.iris

  useEffect(() => {
    setText(item.interaction.defaultText ?? '')
    setSelectedIds([])
    setValidationError(null)
    setSubmitting(false)
    setShowSnoozeMenu(false)
  }, [item.id, item.interaction.defaultText])

  // Live timeout countdown bar for sync-wait / expiring notifications
  useEffect(() => {
    if (!item.expiresAt) {
      setRemainingSec(null)
      return
    }
    const expMs = new Date(item.expiresAt).getTime()
    if (Number.isNaN(expMs)) {
      setRemainingSec(null)
      return
    }
    const tick = (): void => {
      setRemainingSec(Math.max(0, Math.ceil((expMs - Date.now()) / 1000)))
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [item.expiresAt])

  const handleQuickSnooze = async (minutes: number): Promise<void> => {
    if (submitting) return
    setShowSnoozeMenu(false)
    setSubmitting(true)
    try {
      await onRespond({
        id: item.id,
        outcome: 'snoozed',
        actionId: `snooze_${minutes}`,
        snoozeMinutes: minutes
      })
    } finally {
      setSubmitting(false)
    }
  }

  const urgencyTheme =
    item.urgency === 'urgent'
      ? {
          color: '#FB7185',
          badgeBg: 'rgba(244, 63, 94, 0.16)',
          badgeBorder: 'rgba(244, 63, 94, 0.34)',
          aura: 'radial-gradient(280px circle at 14% -18%, rgba(244, 63, 94, 0.24), transparent 68%)',
          hairline: 'linear-gradient(90deg, #F43F5E 0%, #FB923C 52%, #F43F5E 100%)',
          label: '紧急',
          pulse: true,
          icon: AlertTriangle
        }
      : item.urgency === 'high'
        ? {
            color: '#FBBF24',
            badgeBg: 'rgba(245, 158, 11, 0.15)',
            badgeBorder: 'rgba(245, 158, 11, 0.32)',
            aura: 'radial-gradient(280px circle at 14% -18%, rgba(245, 158, 11, 0.2), transparent 68%)',
            hairline: 'linear-gradient(90deg, #F59E0B 0%, #FDE047 50%, #FB923C 100%)',
            label: '重要',
            pulse: true,
            icon: BellRing
          }
        : {
            color: palette.secondary,
            badgeBg: palette.soft,
            badgeBorder: `${palette.primary}3D`,
            aura: `radial-gradient(280px circle at 14% -18%, ${palette.soft}, transparent 70%)`,
            hairline: `linear-gradient(90deg, ${palette.primary} 0%, ${palette.secondary} 100%)`,
            label: '',
            pulse: false,
            icon: Sparkles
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
    onPrev,
    onNext,
    total,
    actions: item.interaction.actions,
    interactionType: item.interaction.type
  })
  latestHandlersRef.current = {
    handleDismiss,
    submitAction,
    onPrev,
    onNext,
    total,
    actions: item.interaction.actions,
    interactionType: item.interaction.type
  }

  // Keyboard shortcuts when bubble is focused (IME-safe; ArrowLeft/Right paginate, 1-9/custom shortcut, Esc blurs input first then dismisses)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return
      const targetEl = e.target as HTMLElement | null
      const tag = targetEl?.tagName
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA'
      const cur = latestHandlersRef.current

      if (e.key === 'Escape') {
        e.preventDefault()
        if (inInput) {
          targetEl?.blur()
          return
        }
        void cur.handleDismiss()
        return
      }
      if (!inInput && cur.total > 1 && e.key === 'ArrowLeft') {
        e.preventDefault()
        cur.onPrev()
        return
      }
      if (!inInput && cur.total > 1 && e.key === 'ArrowRight') {
        e.preventDefault()
        cur.onNext()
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

  const isRichMd = React.useMemo(
    () => hasRichMarkdownSyntax(item.message) || item.message.length > 140,
    [item.message]
  )

  const showInput =
    item.interaction.type === 'text_input' || item.interaction.type === 'actions_with_input'
  const actions = item.interaction.actions ?? []

  return (
    <motion.div
      layout
      role="region"
      aria-label={item.title}
      initial={{ opacity: 0, scale: 0.92, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: 8 }}
      transition={{ type: 'spring', stiffness: 440, damping: 32, mass: 0.78 }}
      data-interactive="true"
      className="dp-glass-bubble relative w-[396px] max-w-[396px] shrink-0 overflow-hidden rounded-[24px] select-text"
      style={{
        boxShadow:
          item.urgency === 'urgent'
            ? '0 26px 60px -14px rgba(2,6,18,0.82), 0 0 0 1.5px rgba(244,63,94,0.52), 0 0 28px -8px rgba(244,63,94,0.34), inset 0 1px 0 rgba(255,255,255,0.24)'
            : item.urgency === 'high'
              ? '0 26px 60px -14px rgba(2,6,18,0.78), 0 0 0 1px rgba(245,158,11,0.38), inset 0 1px 0 rgba(255,255,255,0.24)'
              : undefined
      }}
    >
      {/* Subtle atmospheric ambient corner aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: urgencyTheme.aura }}
      />

      {/* Luminous specular top hairline */}
      <div
        aria-hidden="true"
        className="relative h-[2.5px] w-full opacity-95"
        style={{ background: urgencyTheme.hairline }}
      />

      <div className="relative px-4 pt-3.5 pb-3.5">
        {/* Top Metadata Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-[3px] text-[10.5px] font-semibold tracking-tight"
              style={{
                background: urgencyTheme.badgeBg,
                borderColor: urgencyTheme.badgeBorder,
                color: urgencyTheme.color
              }}
            >
              <span className="relative flex h-1.5 w-1.5 shrink-0">
                {urgencyTheme.pulse && (
                  <span
                    className="dp-animate-ring absolute inline-flex h-full w-full rounded-full"
                    style={{ background: urgencyTheme.color }}
                  />
                )}
                <span
                  className="relative inline-flex h-1.5 w-1.5 rounded-full"
                  style={{ background: urgencyTheme.color }}
                />
              </span>
              <UrgencyIcon className="h-3 w-3 shrink-0" />
              <span className="max-w-[126px] truncate">{item.source}</span>
            </span>

            {urgencyTheme.label && (
              <span
                className="rounded-full px-1.5 py-[2px] text-[10px] font-semibold"
                style={{
                  background: urgencyTheme.badgeBg,
                  color: urgencyTheme.color
                }}
              >
                {urgencyTheme.label}
              </span>
            )}

            <span className="text-[11px] font-medium" style={{ color: 'var(--dp-text-muted)' }}>
              {formatRelativeTime(item.createdAt)}
            </span>
          </div>

          <div
            className="relative flex shrink-0 items-center gap-1"
            onMouseLeave={() => setHeaderTip(null)}
          >
            {headerTip && !showSnoozeMenu && (
              <div
                className="pointer-events-none absolute top-full right-0 z-30 mt-1 whitespace-nowrap rounded-lg border px-2 py-0.5 text-[10.5px] font-medium shadow-lg backdrop-blur-md"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-elevated)',
                  color: 'var(--dp-text-primary)'
                }}
              >
                {headerTip}
              </div>
            )}

            {total > 1 && (
              <div
                className="flex items-center gap-0.5 rounded-full border px-1 py-0.5 text-[10.5px]"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-secondary)'
                }}
              >
                <button
                  type="button"
                  onMouseEnter={() => setHeaderTip('上一条 (←)')}
                  onClick={onPrev}
                  className="cursor-pointer rounded-full p-0.5 transition hover:bg-[var(--dp-hover-bg)]"
                  aria-label="上一条"
                >
                  <ChevronLeft className="h-3 w-3" />
                </button>
                <span className="dp-tabular px-1 font-semibold">
                  {index + 1}/{total}
                </span>
                <button
                  type="button"
                  onMouseEnter={() => setHeaderTip('下一条 (→)')}
                  onClick={onNext}
                  className="cursor-pointer rounded-full p-0.5 transition hover:bg-[var(--dp-hover-bg)]"
                  aria-label="下一条"
                >
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* Universal Snooze (for async notifications) */}
            {item.waitMode !== 'sync' && (
              <div className="relative">
                <button
                  type="button"
                  disabled={submitting}
                  onMouseEnter={() => setHeaderTip('稍后提醒（延后）')}
                  onClick={() => {
                    setHeaderTip(null)
                    setShowSnoozeMenu((s) => !s)
                  }}
                  aria-label="稍后提醒"
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border border-transparent transition hover:border-[var(--dp-border)] hover:bg-[var(--dp-hover-bg)]"
                  style={{ color: showSnoozeMenu ? palette.secondary : 'var(--dp-text-muted)' }}
                >
                  <Clock className="h-3.5 w-3.5" />
                </button>
                {showSnoozeMenu && (
                  <div
                    className="absolute right-0 top-7 z-30 flex flex-col gap-0.5 rounded-xl border p-1 shadow-xl backdrop-blur-xl"
                    style={{
                      borderColor: 'var(--dp-border-strong)',
                      background: 'var(--dp-bg-elevated)',
                      minWidth: '94px'
                    }}
                  >
                    {[
                      { label: '10 分钟后', mins: 10 },
                      { label: '30 分钟后', mins: 30 },
                      { label: '1 小时后', mins: 60 }
                    ].map((opt) => (
                      <button
                        key={opt.mins}
                        type="button"
                        onClick={() => void handleQuickSnooze(opt.mins)}
                        className="cursor-pointer rounded-lg px-2.5 py-1 text-left text-[11px] font-medium transition hover:bg-[var(--dp-hover-bg)]"
                        style={{ color: 'var(--dp-text-primary)' }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Collapse without dismissing */}
            {onCollapse && (
              <button
                type="button"
                onMouseEnter={() => setHeaderTip('暂存收起（不忽略）')}
                onClick={onCollapse}
                aria-label="暂时收起"
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border border-transparent transition hover:border-[var(--dp-border)] hover:bg-[var(--dp-hover-bg)]"
                style={{ color: 'var(--dp-text-muted)' }}
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              onMouseEnter={() => setHeaderTip('忽略并关闭 (Esc)')}
              onClick={() => void handleDismiss()}
              disabled={submitting}
              aria-label="忽略通知"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border border-transparent transition hover:border-rose-500/25 hover:bg-rose-500/12 hover:text-rose-400"
              style={{ color: 'var(--dp-text-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Title */}
        <h3
          className="mt-2.5 text-[15px] font-semibold tracking-[-0.015em] leading-[1.35]"
          style={{ color: 'var(--dp-text-primary)' }}
        >
          {item.title}
        </h3>

        {/* Markdown-capable Message Surface */}
        <div
          className={`mt-2 ${
            isRichMd
              ? 'rounded-2xl border px-3 py-2.5'
              : ''
          }`}
          style={
            isRichMd
              ? {
                  borderColor: 'var(--dp-border)',
                  background: 'var(--dp-md-surface)'
                }
              : undefined
          }
        >
          <div className="dp-scroll dp-scroll-fade max-h-[250px] pr-1">
            <RichMessage
              text={item.message}
              links={item.links}
              compact
              className="text-[12.5px]"
            />
          </div>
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
                      className="flex h-3.5 w-3.5 items-center justify-center rounded-[5px] border transition"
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
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold text-white transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
              style={{
                background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
                boxShadow: `0 10px 22px -8px ${palette.glow}, inset 0 1px 0 rgba(255,255,255,0.24)`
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
              className="flex items-end gap-1.5 rounded-2xl border p-1.5 transition focus-within:ring-2"
              style={
                {
                  background: 'var(--dp-bg-input)',
                  borderColor: validationError ? '#FB7185' : 'var(--dp-border-strong)',
                  '--tw-ring-color': `${palette.primary}55`
                } as React.CSSProperties
              }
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
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    item.interaction.type === 'text_input'
                  ) {
                    e.preventDefault()
                    void submitTextOnly()
                  } else if (
                    e.key === 'Enter' &&
                    (e.metaKey || e.ctrlKey) &&
                    item.interaction.type === 'actions_with_input' &&
                    actions[0]
                  ) {
                    e.preventDefault()
                    void submitAction(actions[0])
                  }
                }}
                placeholder={item.interaction.inputPlaceholder || '输入你的回复内容...'}
                className="w-full resize-none bg-transparent px-2 py-1 text-xs leading-relaxed outline-none placeholder:opacity-55"
                style={{ color: 'var(--dp-text-primary)' }}
              />
              {aiConfig && (
                <VoiceInputButton
                  aiConfig={aiConfig}
                  size="sm"
                  onTranscript={(spoken) => {
                    setValidationError(null)
                    setText((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))
                  }}
                />
              )}
              {item.interaction.type === 'text_input' && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitTextOnly()}
                  className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-white transition hover:brightness-110 active:scale-95 disabled:opacity-50"
                  style={{
                    background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
                    boxShadow: `0 6px 14px -4px ${palette.glow}`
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
                    className={`flex grow shrink-0 max-w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold whitespace-nowrap transition active:scale-[0.97] disabled:opacity-50 ${getActionButtonClass(
                      effectiveStyle
                    )}`}
                    style={
                      isPrimary
                        ? {
                            background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
                            boxShadow: `0 10px 22px -8px ${palette.glow}, inset 0 1px 0 rgba(255,255,255,0.24)`
                          }
                        : effectiveStyle === 'success'
                          ? {
                              boxShadow:
                                '0 10px 20px -8px rgba(16,185,129,0.45), inset 0 1px 0 rgba(255,255,255,0.22)'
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
                      <kbd
                        className="shrink-0 rounded-md border px-1.5 py-[1px] font-mono text-[9.5px] opacity-85"
                        style={{
                          borderColor:
                            isPrimary || effectiveStyle === 'success'
                              ? 'rgba(255,255,255,0.22)'
                              : 'var(--dp-border-strong)',
                          background:
                            isPrimary || effectiveStyle === 'success'
                              ? 'rgba(0,0,0,0.22)'
                              : 'var(--dp-bg-surface)'
                        }}
                      >
                        {act.shortcut}
                      </kbd>
                    )}
                  </button>
                )
              })}
            </div>
          )}

        {/* Live Timeout Countdown Bar for expiring / sync notifications */}
        {remainingSec !== null && item.expiresAt && (() => {
          const totalSec = Math.max(
            1,
            Math.round(
              (new Date(item.expiresAt).getTime() - new Date(item.createdAt).getTime()) / 1000
            )
          )
          const pct = Math.max(0, Math.min(100, (remainingSec / totalSec) * 100))
          return (
            <div className="mt-2.5 space-y-1">
              <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--dp-text-muted)' }}>
                <span>剩余响应时间</span>
                <span className="dp-tabular font-mono font-semibold" style={{ color: remainingSec <= 15 ? '#FB7185' : palette.secondary }}>
                  {remainingSec >= 60
                    ? `${Math.floor(remainingSec / 60)}m ${String(remainingSec % 60).padStart(2, '0')}s`
                    : `${remainingSec}s`}
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full" style={{ background: 'var(--dp-border)' }}>
                <div
                  className="h-full rounded-full transition-all duration-1000"
                  style={{
                    width: `${pct}%`,
                    background: remainingSec <= 15 ? '#FB7185' : `linear-gradient(90deg, ${palette.primary}, ${palette.secondary})`
                  }}
                />
              </div>
            </div>
          )
        })()}

        {/* Subtle Integration Footer */}
        {(item.waitMode === 'sync' || callbackHost || item.todoId || scriptRun) && (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-[10.5px]"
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
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3 w-3" style={{ color: palette.secondary }} />
                发起方正在同步等待你的回复
              </span>
            ) : callbackHost ? (
              <span className="inline-flex max-w-full items-center gap-1.5 truncate">
                <Webhook className="h-3 w-3 shrink-0" style={{ color: palette.primary }} />
                <span className="truncate">回复后自动回调 → {callbackHost}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3 w-3" style={{ color: palette.secondary }} />
                定时待办强提醒
              </span>
            )}

            <span className="shrink-0 text-[10px] opacity-60">Esc 忽略</span>
          </div>
        )}
      </div>
    </motion.div>
  )
}
