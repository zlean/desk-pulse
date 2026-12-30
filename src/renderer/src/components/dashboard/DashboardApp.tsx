import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  BellOff,
  CheckSquare,
  EyeOff,
  LayoutGrid,
  Minus,
  Moon,
  Palette,
  Radio,
  Send,
  Settings,
  Sparkles,
  Square,
  StickyNote,
  Sun,
  Webhook,
  X
} from 'lucide-react'
import type { AppStateSnapshot, DashboardTab, DisplayMode } from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { NotificationsView } from './NotificationsView'
import { TodosView } from './TodosView'
import { NotesView } from './NotesView'
import { IntegrationsView } from './IntegrationsView'
import { SettingsView } from './SettingsView'

// Lazy-load 3D Appearance Studio so opening the Dashboard on other tabs loads zero Three.js
const AppearanceView = React.lazy(() =>
  import('./AppearanceView').then((m) => ({ default: m.AppearanceView }))
)

interface DashboardAppProps {
  snapshot: AppStateSnapshot
  resolvedTheme: 'light' | 'dark'
}

const NAV_ITEMS: Array<{
  id: DashboardTab
  label: string
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>
}> = [
  { id: 'notifications', label: '通知中心', icon: Bell },
  { id: 'todos', label: '待办与定时任务', icon: CheckSquare },
  { id: 'notes', label: '日常随手记', icon: StickyNote },
  { id: 'appearance', label: '外观与 3D 工坊', icon: Palette },
  { id: 'integrations', label: '接入与调试', icon: Webhook },
  { id: 'settings', label: '偏好设置', icon: Settings }
]

const MODE_OPTIONS: Array<{
  id: DisplayMode
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: 'pet', label: '萌宠', icon: Sparkles },
  { id: 'widget', label: '挂件', icon: LayoutGrid },
  { id: 'ghost', label: '唤起', icon: EyeOff }
]

const VALID_TABS: DashboardTab[] = [
  'notifications',
  'todos',
  'notes',
  'appearance',
  'integrations',
  'settings'
]

function getInitialDashboardTab(): DashboardTab {
  const hash = window.location.hash
  const qIdx = hash.indexOf('?')
  if (qIdx >= 0) {
    const params = new URLSearchParams(hash.slice(qIdx + 1))
    const tab = params.get('tab') as DashboardTab | null
    if (tab && VALID_TABS.includes(tab)) return tab
  }
  return 'notifications'
}

export const DashboardApp: React.FC<DashboardAppProps> = ({ snapshot, resolvedTheme }) => {
  const [activeTab, setActiveTab] = useState<DashboardTab>(getInitialDashboardTab)
  const [dndMenuOpen, setDndMenuOpen] = useState(false)
  const [, setDndTick] = useState(0)
  const dndMenuRef = useRef<HTMLDivElement | null>(null)
  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[snapshot.settings.accent] ?? ACCENT_TOKENS.iris
  const isMac = snapshot.platform === 'darwin'

  useEffect(() => {
    return bridge.onDashboardNavigate((tab) => {
      setActiveTab(tab)
    })
  }, [bridge])

  // Cmd/Ctrl + 1..6 quick tab navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return
      }
      const idx = Number.parseInt(e.key, 10) - 1
      if (idx >= 0 && idx < NAV_ITEMS.length) {
        e.preventDefault()
        setActiveTab(NAV_ITEMS[idx].id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Close DND popover on click outside
  useEffect(() => {
    if (!dndMenuOpen) return
    const onClickOutside = (e: MouseEvent): void => {
      if (dndMenuRef.current && !dndMenuRef.current.contains(e.target as Node)) {
        setDndMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onClickOutside)
    return () => window.removeEventListener('mousedown', onClickOutside)
  }, [dndMenuOpen])

  // Refresh DND countdown label every 30s while timed DND is active
  const dnd = snapshot.settings.dnd
  useEffect(() => {
    if (!dnd?.enabled || !dnd.until) return
    const timer = window.setInterval(() => setDndTick((t) => t + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [dnd?.enabled, dnd?.until])

  const dndActive = Boolean(
    dnd?.enabled && (!dnd.until || new Date(dnd.until).getTime() > Date.now())
  )
  const dndRemainingLabel = (() => {
    if (!dndActive) return ''
    if (!dnd?.until) return '勿扰中'
    const diffMin = Math.max(1, Math.ceil((new Date(dnd.until).getTime() - Date.now()) / 60_000))
    return diffMin >= 60 ? `勿扰 ${Math.floor(diffMin / 60)}h${diffMin % 60 ? `${diffMin % 60}m` : ''}` : `勿扰 ${diffMin}m`
  })()

  const applyDndPreset = (minutes: number | null): void => {
    if (minutes === 0) {
      void bridge.updateSettings({
        dnd: { enabled: false, until: undefined, allowUrgent: dnd?.allowUrgent ?? true }
      })
    } else if (minutes === null) {
      void bridge.updateSettings({
        dnd: { enabled: true, until: undefined, allowUrgent: dnd?.allowUrgent ?? true }
      })
    } else {
      void bridge.updateSettings({
        dnd: {
          enabled: true,
          until: new Date(Date.now() + minutes * 60_000).toISOString(),
          allowUrgent: dnd?.allowUrgent ?? true
        }
      })
    }
    setDndMenuOpen(false)
  }

  const pendingCount = useMemo(
    () => snapshot.notifications.filter((n) => n.status === 'pending').length,
    [snapshot.notifications]
  )

  const activeTodoCount = useMemo(
    () => snapshot.todos.filter((t) => !t.completed).length,
    [snapshot.todos]
  )

  const toggleTheme = (): void => {
    const next = resolvedTheme === 'dark' ? 'light' : 'dark'
    void bridge.updateSettings({ theme: next })
  }

  return (
    <div className="dp-dashboard-bg flex h-full w-full flex-col overflow-hidden select-none">
      {/* Custom Commercial Frameless Titlebar */}
      <header
        className={`dp-titlebar-drag flex h-12 shrink-0 items-center justify-between border-b pr-4 ${
          isMac ? 'pl-[86px]' : 'pl-4'
        }`}
        style={{
          borderColor: 'var(--dp-border)',
          background: 'var(--dp-bg-sidebar)'
        }}
      >
        {/* Brand Identity */}
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-7 w-7 items-center justify-center rounded-xl shadow-md"
            style={{
              background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
              boxShadow: `0 6px 16px -4px ${palette.glow}`
            }}
          >
            <Sparkles className="h-3.5 w-3.5 text-white" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-[13.5px] font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
              DeskPulse
            </span>
            <span
              className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
              style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
            >
              Studio v{snapshot.version}
            </span>
          </div>
        </div>

        {/* Center Live Gateway Heartbeat Pill */}
        <div className="dp-no-drag hidden items-center gap-2 md:flex">
          <button
            type="button"
            onClick={() => setActiveTab('integrations')}
            className="flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-[11.5px] transition hover:brightness-110"
            style={{
              borderColor: 'var(--dp-border)',
              background: 'var(--dp-bg-surface)',
              color: 'var(--dp-text-secondary)'
            }}
          >
            <span className="relative flex h-2 w-2">
              {snapshot.gateway.running && (
                <span className="dp-animate-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />
              )}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  snapshot.gateway.running ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
            </span>
            <Radio className="h-3 w-3 opacity-70" />
            <span className="dp-tabular font-mono text-[11px]">
              {snapshot.gateway.running
                ? `${snapshot.gateway.host}:${snapshot.gateway.port}`
                : '网关离线'}
            </span>
          </button>
        </div>

        {/* Right Quick Actions & Window Controls */}
        <div className="dp-no-drag flex items-center gap-1.5">
          {/* DND Quick Toggle Dropdown */}
          <div className="relative" ref={dndMenuRef}>
            <button
              type="button"
              onClick={() => setDndMenuOpen((o) => !o)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition hover:brightness-110"
              style={{
                borderColor: dndActive ? 'rgba(245,158,11,0.45)' : 'var(--dp-border)',
                background: dndActive ? 'rgba(245,158,11,0.14)' : 'var(--dp-bg-surface)',
                color: dndActive ? '#FBBF24' : 'var(--dp-text-secondary)'
              }}
              title="勿扰模式：开启后自动静音并收起非紧急气泡"
            >
              <BellOff className="h-3 w-3" />
              <span>{dndActive ? dndRemainingLabel : '勿扰'}</span>
            </button>

            {dndMenuOpen && (
              <div
                className="dp-glass-strong absolute top-full right-0 z-50 mt-1.5 w-52 rounded-2xl border p-2 shadow-2xl"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-surface)'
                }}
              >
                <div className="px-2 py-1 text-[10.5px] font-semibold" style={{ color: 'var(--dp-text-muted)' }}>
                  勿扰模式（暂停非紧急弹窗）
                </div>
                <div className="mt-1 space-y-0.5">
                  {[
                    { label: '开启 30 分钟', minutes: 30 },
                    { label: '开启 1 小时', minutes: 60 },
                    { label: '开启 2 小时', minutes: 120 },
                    { label: '持续开启直至手动关闭', minutes: null }
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => applyDndPreset(opt.minutes)}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs transition hover:bg-[var(--dp-hover-bg)]"
                      style={{ color: 'var(--dp-text-primary)' }}
                    >
                      <span>{opt.label}</span>
                    </button>
                  ))}
                  {dndActive && (
                    <button
                      type="button"
                      onClick={() => applyDndPreset(0)}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-emerald-400 transition hover:bg-emerald-500/12"
                    >
                      <span>立即关闭勿扰</span>
                    </button>
                  )}
                </div>
                <label
                  className="mt-1.5 flex cursor-pointer items-center justify-between border-t px-2 pt-2 text-[11px]"
                  style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-secondary)' }}
                >
                  <span>允许紧急提醒穿透</span>
                  <input
                    type="checkbox"
                    checked={dnd?.allowUrgent !== false}
                    onChange={(e) =>
                      void bridge.updateSettings({
                        dnd: {
                          enabled: Boolean(dnd?.enabled),
                          until: dnd?.until,
                          allowUrgent: e.target.checked
                        }
                      })
                    }
                    style={{ accentColor: palette.primary }}
                  />
                </label>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void bridge.openCapture()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition hover:brightness-110"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-accent-soft)',
              color: palette.secondary
            }}
            title={`唤起 AI 桌面快捷速记 (${snapshot.settings.globalShortcut})`}
          >
            <Sparkles className="h-3 w-3" />
            <span>AI 速记</span>
          </button>

          <button
            type="button"
            onClick={() => void bridge.triggerTestNotification()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium text-white shadow-sm transition hover:brightness-110 active:scale-[0.98]"
            style={{
              background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`
            }}
            title="立即在桌宠/挂件上发送一条带链接和回调的测试强提醒"
          >
            <Send className="h-3 w-3" />
            <span>试发提醒</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition hover:brightness-110"
            style={{
              borderColor: 'var(--dp-border)',
              background: 'var(--dp-bg-surface)',
              color: 'var(--dp-text-secondary)'
            }}
            title={resolvedTheme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          >
            {resolvedTheme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {!isMac && (
            <>
              <div className="mx-1 h-4 w-[1px]" style={{ background: 'var(--dp-border)' }} />

              <button
                type="button"
                onClick={() => bridge.minimizeWindow()}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-[var(--dp-hover-bg)]"
                style={{ color: 'var(--dp-text-secondary)' }}
                title="最小化"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => bridge.maximizeWindow()}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-[var(--dp-hover-bg)]"
                style={{ color: 'var(--dp-text-secondary)' }}
                title="最大化/还原"
              >
                <Square className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => bridge.closeWindow()}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-rose-500/20 hover:text-rose-400"
                style={{ color: 'var(--dp-text-secondary)' }}
                title="隐藏到系统托盘"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex min-h-0 flex-1">
        {/* Left Navigation Sidebar */}
        <aside
          className="flex w-[224px] shrink-0 flex-col justify-between border-r p-3"
          style={{
            borderColor: 'var(--dp-border)',
            background: 'var(--dp-bg-sidebar)'
          }}
        >
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              const isActive = activeTab === item.id
              const badge =
                item.id === 'notifications'
                  ? pendingCount
                  : item.id === 'todos'
                    ? activeTodoCount
                    : item.id === 'notes'
                      ? snapshot.notes.length
                      : 0

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition"
                  style={{
                    background: isActive ? 'var(--dp-accent-soft)' : 'transparent',
                    color: isActive ? 'var(--dp-text-primary)' : 'var(--dp-text-secondary)',
                    boxShadow: isActive ? `inset 0 0 0 1px ${palette.primary}44` : undefined
                  }}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className="h-4 w-4"
                      style={{ color: isActive ? palette.primary : 'var(--dp-text-muted)' }}
                    />
                    <span>{item.label}</span>
                  </span>
                  {badge > 0 && (
                    <span
                      className="dp-tabular rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                      style={{
                        background:
                          item.id === 'notifications' ? palette.primary : 'var(--dp-bg-surface)',
                        color: item.id === 'notifications' ? '#FFFFFF' : 'var(--dp-text-secondary)'
                      }}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {/* Bottom Quick Display Mode Switcher */}
          <div className="space-y-2.5">
            <div
              className="rounded-2xl border p-2.5"
              style={{
                borderColor: 'var(--dp-border)',
                background: 'var(--dp-bg-surface)'
              }}
            >
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[11px] font-medium" style={{ color: 'var(--dp-text-muted)' }}>
                  桌面形态
                </span>
                <span className="text-[10.5px] font-medium" style={{ color: palette.secondary }}>
                  {snapshot.settings.displayMode === 'pet'
                    ? '3D 萌宠'
                    : snapshot.settings.displayMode === 'widget'
                      ? '静态挂件'
                      : '消息唤起'}
                </span>
              </div>
              <div
                className="grid grid-cols-3 gap-1 rounded-xl p-1"
                style={{ background: 'var(--dp-bg-input)' }}
              >
                {MODE_OPTIONS.map((opt) => {
                  const Icon = opt.icon
                  const selected = snapshot.settings.displayMode === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void bridge.updateSettings({ displayMode: opt.id })}
                      className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg py-1.5 text-[10.5px] font-medium transition"
                      style={{
                        background: selected ? palette.primary : 'transparent',
                        color: selected ? '#FFFFFF' : 'var(--dp-text-secondary)'
                      }}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </aside>

        {/* Active View Area */}
        <main className="dp-scroll min-w-0 flex-1 p-6 select-text">
          <div className="mx-auto max-w-[1040px]">
            {activeTab === 'notifications' && <NotificationsView snapshot={snapshot} />}
            {activeTab === 'todos' && <TodosView snapshot={snapshot} />}
            {activeTab === 'notes' && <NotesView snapshot={snapshot} />}
            {activeTab === 'appearance' && (
              <Suspense
                fallback={
                  <div
                    className="dp-glass-card flex h-64 items-center justify-center rounded-2xl text-xs"
                    style={{ color: 'var(--dp-text-secondary)' }}
                  >
                    正在加载 3D 外观工坊...
                  </div>
                }
              >
                <AppearanceView snapshot={snapshot} />
              </Suspense>
            )}
            {activeTab === 'integrations' && <IntegrationsView snapshot={snapshot} />}
            {activeTab === 'settings' && <SettingsView snapshot={snapshot} />}
          </div>
        </main>
      </div>
    </div>
  )
}
