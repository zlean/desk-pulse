import React, { useEffect, useState } from 'react'
import { Bell, CheckCircle2, Sparkles } from 'lucide-react'
import type { AccentPalette, NotificationUrgency, TodoItem, WidgetPresetId } from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { formatCountdown } from '@renderer/lib/time'

interface StaticWidgetProps {
  preset: WidgetPresetId
  accent: AccentPalette
  pendingCount: number
  urgency?: NotificationUrgency
  nextTodo?: TodoItem
  scale?: number
  bubbleCollapsed?: boolean
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export const StaticWidget: React.FC<StaticWidgetProps> = ({
  preset,
  accent,
  pendingCount,
  urgency,
  nextTodo,
  scale = 1,
  bubbleCollapsed = true
}) => {
  const [now, setNow] = useState(() => new Date())
  const palette = ACCENT_TOKENS[accent] ?? ACCENT_TOKENS.iris

  useEffect(() => {
    if (preset === 'ambient-orb') return
    let timer: ReturnType<typeof setTimeout> | null = null
    const scheduleNextMinute = (): void => {
      const msUntilNextMinute = 60_000 - (Date.now() % 60_000) + 50
      timer = setTimeout(() => {
        setNow(new Date())
        scheduleNextMinute()
      }, msUntilNextMinute)
    }
    setNow(new Date())
    scheduleNextMinute()
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [preset])

  const isAlert = pendingCount > 0
  const stateColor =
    isAlert && urgency === 'urgent'
      ? '#FB7185'
      : isAlert && urgency === 'high'
        ? '#FBBF24'
        : palette.primary

  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS[now.getDay()]}`
  const countdown = nextTodo?.remindAt ? formatCountdown(nextTodo.remindAt) : null

  if (preset === 'ambient-orb') {
    return (
      <div
        className="relative flex items-center justify-center select-none"
        style={{ transform: `scale(${scale})` }}
      >
        {/* Outer breathing aura */}
        <div
          className={`pointer-events-none absolute h-20 w-20 rounded-full blur-xl transition-opacity duration-500 ${
            isAlert ? 'opacity-80' : 'opacity-40'
          }`}
          style={{
            background: `radial-gradient(circle, ${stateColor}, ${palette.secondary}, transparent 70%)`
          }}
        />
        {isAlert && (
          <div
            className="dp-animate-ring pointer-events-none absolute h-16 w-16 rounded-full border-2"
            style={{ borderColor: stateColor }}
          />
        )}

        {/* Liquid glass crystal sphere */}
        <div
          className="dp-float relative flex h-[68px] w-[68px] items-center justify-center rounded-full border shadow-2xl"
          style={{
            background: `radial-gradient(125% 125% at 30% 22%, rgba(255,255,255,0.45) 0%, ${stateColor}cc 38%, ${palette.secondary}88 78%, rgba(12,16,32,0.85) 100%)`,
            borderColor: 'rgba(255,255,255,0.34)',
            boxShadow: `0 18px 38px -10px ${palette.glow}, inset 0 2px 6px rgba(255,255,255,0.55)`
          }}
        >
          <div className="pointer-events-none absolute top-2 left-3.5 h-3.5 w-6 -rotate-25 rounded-full bg-white/45 blur-[2px]" />
          {isAlert ? (
            <div className="flex flex-col items-center text-white drop-shadow">
              <Bell className="h-5 w-5 animate-bounce" />
              <span className="dp-tabular text-[10px] font-bold leading-none">{pendingCount}</span>
            </div>
          ) : (
            <Sparkles className="h-5 w-5 text-white/95 drop-shadow" />
          )}
        </div>
      </div>
    )
  }

  if (preset === 'zen-clock') {
    return (
      <div
        className="dp-glass-pill relative w-[184px] overflow-hidden rounded-[22px] px-4 py-3.5 select-none"
        style={{
          transform: `scale(${scale})`,
          boxShadow: isAlert
            ? `0 20px 44px -12px rgba(2,6,18,0.6), 0 0 0 1.5px ${stateColor}88`
            : undefined
        }}
      >
        {/* Top specular micro-sheen */}
        <div
          className="pointer-events-none absolute inset-x-4 top-0 h-[1.5px] rounded-full opacity-75"
          style={{
            background: `linear-gradient(90deg, transparent, ${stateColor}, ${palette.secondary}, transparent)`
          }}
        />

        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium tracking-wide" style={{ color: 'var(--dp-text-secondary)' }}>
            {dateLabel}
          </span>
          <span className="relative flex h-2.5 w-2.5 items-center justify-center">
            {isAlert && (
              <span
                className="dp-animate-ring absolute inline-flex h-full w-full rounded-full"
                style={{ backgroundColor: stateColor }}
              />
            )}
            <span
              className="relative inline-flex h-2 w-2 rounded-full"
              style={{ backgroundColor: stateColor }}
            />
          </span>
        </div>

        <div
          className="dp-tabular mt-1 text-[34px] font-semibold tracking-tight leading-none"
          style={{ color: 'var(--dp-text-primary)' }}
        >
          {hh}
          <span className="mx-0.5 opacity-55">:</span>
          {mm}
        </div>

        <div
          className="mt-2.5 flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px]"
          style={{
            background: isAlert ? `${stateColor}22` : 'var(--dp-accent-soft)',
            color: isAlert ? stateColor : 'var(--dp-text-secondary)'
          }}
        >
          {isAlert ? (
            <>
              <Bell className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-semibold">{pendingCount} 条待处理强提醒</span>
            </>
          ) : nextTodo ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: palette.secondary }} />
              <span className="truncate flex-1">{nextTodo.title}</span>
              {countdown && (
                <span className="dp-tabular shrink-0 font-medium opacity-80">{countdown.text}</span>
              )}
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: palette.primary }} />
              <span className="truncate">桌面网关在线 · 一切静好</span>
            </>
          )}
        </div>
      </div>
    )
  }

  // Default: VisionOS Liquid-Glass Pulse Pill
  return (
    <div
      className="dp-glass-pill relative flex items-center gap-3 rounded-full px-3.5 py-2.5 select-none"
      style={{
        transform: `scale(${scale})`,
        boxShadow: isAlert
          ? `0 20px 44px -10px rgba(2,6,18,0.65), 0 0 0 1.5px ${stateColor}99`
          : undefined
      }}
    >
      {/* Glowing liquid core emblem */}
      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center">
        {isAlert && (
          <span
            className="dp-animate-ring absolute inset-0 rounded-full border-2"
            style={{ borderColor: stateColor }}
          />
        )}
        <div
          className="flex h-9 w-9 items-center justify-center rounded-full shadow-inner"
          style={{
            background: `linear-gradient(135deg, ${stateColor}, ${palette.secondary})`,
            boxShadow: `0 6px 16px -4px ${palette.glow}`
          }}
        >
          {isAlert ? (
            <Bell className="h-4 w-4 text-white" />
          ) : (
            <Sparkles className="h-4 w-4 text-white" />
          )}
        </div>
      </div>

      <div className="min-w-0 pr-1">
        <div className="flex items-center gap-1.5">
          <span className="text-[12.5px] font-semibold leading-tight" style={{ color: 'var(--dp-text-primary)' }}>
            {isAlert ? `${pendingCount} 条强提醒` : 'DeskPulse'}
          </span>
          <span
            className="dp-tabular rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
            style={{
              background: isAlert ? `${stateColor}28` : 'var(--dp-accent-soft)',
              color: isAlert ? stateColor : palette.secondary
            }}
          >
            {hh}:{mm}
          </span>
        </div>
        <p className="mt-0.5 max-w-[126px] truncate text-[11px]" style={{ color: 'var(--dp-text-secondary)' }}>
          {isAlert
            ? bubbleCollapsed
              ? '点击展开并立即处理'
              : '气泡已展开 · 点击收起'
            : nextTodo
              ? nextTodo.title
              : '实时守候外部推送'}
        </p>
      </div>
    </div>
  )
}
