import React, { useEffect, useMemo, useState } from 'react'
import type { AppStateSnapshot } from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { OverlayApp } from '@renderer/components/overlay/OverlayApp'
import { BubbleWindowApp } from '@renderer/components/overlay/BubbleWindowApp'
import { CaptureWindowApp } from '@renderer/components/overlay/CaptureWindowApp'
import { DashboardApp } from '@renderer/components/dashboard/DashboardApp'

type AppRoute = 'overlay' | 'bubble' | 'capture' | 'dashboard'

function detectRoute(): AppRoute {
  if (window.location.hash.includes('bubble')) return 'bubble'
  if (window.location.hash.includes('capture')) return 'capture'
  if (window.location.hash.includes('overlay')) return 'overlay'
  return 'dashboard'
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<AppRoute>(detectRoute)
  const [snapshot, setSnapshot] = useState<AppStateSnapshot | null>(null)
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches
  )

  const bridge = useMemo(() => getBridge(), [])

  useEffect(() => {
    const onHash = (): void => setRoute(detectRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent): void => setSystemDark(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    let active = true
    void bridge.getState().then((initial) => {
      if (active) setSnapshot(initial)
    })
    const unsubscribe = bridge.onStateUpdated((next) => {
      if (active) setSnapshot(next)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [bridge])

  const resolvedTheme: 'light' | 'dark' = useMemo(() => {
    const mode = snapshot?.settings.theme ?? 'dark'
    if (mode === 'system') return systemDark ? 'dark' : 'light'
    return mode
  }, [snapshot?.settings.theme, systemDark])

  // Apply theme & accent tokens to root element + body mode class
  useEffect(() => {
    document.body.className = route === 'dashboard' ? 'mode-dashboard' : 'mode-overlay'
    document.documentElement.setAttribute('data-theme', resolvedTheme)

    const accent = ACCENT_TOKENS[snapshot?.settings.accent ?? 'iris'] ?? ACCENT_TOKENS.iris
    document.documentElement.style.setProperty('--dp-accent', accent.primary)
    document.documentElement.style.setProperty('--dp-accent-secondary', accent.secondary)
    document.documentElement.style.setProperty('--dp-accent-glow', accent.glow)
    document.documentElement.style.setProperty('--dp-accent-soft', accent.soft)
  }, [route, resolvedTheme, snapshot?.settings.accent])

  if (!snapshot) {
    if (route !== 'dashboard') return null
    return (
      <div className="dp-dashboard-bg flex h-full w-full items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm font-medium" style={{ color: 'var(--dp-text-secondary)' }}>
          <span className="h-2.5 w-2.5 animate-ping rounded-full bg-indigo-500" />
          正在连接 DeskPulse 桌面引擎...
        </div>
      </div>
    )
  }

  if (route === 'overlay') return <OverlayApp snapshot={snapshot} />
  if (route === 'bubble') return <BubbleWindowApp snapshot={snapshot} />
  if (route === 'capture') return <CaptureWindowApp snapshot={snapshot} />
  return <DashboardApp snapshot={snapshot} resolvedTheme={resolvedTheme} />
}
