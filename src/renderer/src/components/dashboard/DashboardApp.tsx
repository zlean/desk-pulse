import React, { useEffect, useMemo, useState } from 'react'
import {
  Bell,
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
import { AppearanceView } from './AppearanceView'
import { IntegrationsView } from './IntegrationsView'
import { SettingsView } from './SettingsView'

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
  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[snapshot.settings.accent] ?? ACCENT_TOKENS.iris
  const isMac = snapshot.platform === 'darwin'

  useEffect(() => {
    return bridge.onDashboardNavigate((tab) => {
      setActiveTab(tab)
    })
  }, [bridge])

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
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-white/10"
                style={{ color: 'var(--dp-text-secondary)' }}
                title="最小化"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => bridge.maximizeWindow()}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-white/10"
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
            {activeTab === 'appearance' && <AppearanceView snapshot={snapshot} />}
            {activeTab === 'integrations' && <IntegrationsView snapshot={snapshot} />}
            {activeTab === 'settings' && <SettingsView snapshot={snapshot} />}
          </div>
        </main>
      </div>
    </div>
  )
}
