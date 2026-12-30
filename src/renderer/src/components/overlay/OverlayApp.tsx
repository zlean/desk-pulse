import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BellOff, LayoutDashboard, Moon, Sparkles, Volume2, VolumeX } from 'lucide-react'
import type { AppStateSnapshot } from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { playNotificationChime, playPetTapSound } from '@renderer/lib/sound'
import { PetStage3D } from '@renderer/components/pets/PetStage3D'
import { StaticWidget } from '@renderer/components/widgets/StaticWidget'

interface OverlayAppProps {
  snapshot: AppStateSnapshot
}

/**
 * Compact Companion Window (#/overlay)
 * Hosts ONLY the 3D Designer-Toy Pet or Liquid-Glass Static Widget + hover micro-dock.
 * Notification bubbles live in a dedicated decoupled window (#/bubble) positioned cleanly
 * inside the active display's workArea so nothing is ever clipped at any screen edge.
 */
export const OverlayApp: React.FC<OverlayAppProps> = ({ snapshot }) => {
  const { settings, notifications, todos, customBlueprints, bubbleCollapsed } = snapshot
  const dndActive = useMemo(() => {
    const dnd = settings.dnd
    if (!dnd?.enabled) return false
    if (dnd.until && new Date(dnd.until).getTime() <= Date.now()) return false
    return true
  }, [settings.dnd])

  const pendingNotifications = useMemo(() => {
    const nowMs = Date.now()
    return notifications.filter((n) => {
      if (n.status !== 'pending') return false
      if (n.snoozeUntil && new Date(n.snoozeUntil).getTime() > nowMs) return false
      return true
    })
  }, [notifications])

  const [hovered, setHovered] = useState(false)
  const [dockTip, setDockTip] = useState<string | null>(null)
  const [happyPulse, setHappyPulse] = useState(0)
  const [isHappy, setIsHappy] = useState(false)

  const isDraggingRef = useRef(false)
  const dragStartPosRef = useRef({ x: 0, y: 0 })
  const didMoveRef = useRef(false)
  const lastInteractiveRef = useRef(false)
  const seenNotifIdsRef = useRef<Set<string>>(new Set(pendingNotifications.map((n) => n.id)))
  const happyTimerRef = useRef<number | null>(null)
  const tapTimerRef = useRef<number | null>(null)

  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[settings.accent] ?? ACCENT_TOKENS.iris

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (happyTimerRef.current) window.clearTimeout(happyTimerRef.current)
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current)
    }
  }, [])

  // Play chime & bounce pet when brand-new pending notifications arrive (respects DND)
  useEffect(() => {
    const newOnes = pendingNotifications.filter((n) => !seenNotifIdsRef.current.has(n.id))
    if (newOnes.length > 0) {
      for (const n of newOnes) seenNotifIdsRef.current.add(n.id)
      if (seenNotifIdsRef.current.size > 300) {
        const activeIds = new Set(pendingNotifications.map((n) => n.id))
        seenNotifIdsRef.current = activeIds
      }
      const allowUrgent = settings.dnd?.allowUrgent !== false
      const firstAudible = newOnes.find((n) => !dndActive || (n.urgency === 'urgent' && allowUrgent))
      if (firstAudible) {
        setHappyPulse((p) => p + 1)
        if (settings.soundEnabled) {
          playNotificationChime(firstAudible.urgency, settings.soundVolume)
        }
      }
    }
  }, [pendingNotifications, settings.soundEnabled, settings.soundVolume, dndActive, settings.dnd?.allowUrgent])

  const syncInteractive = useCallback(
    (next: boolean) => {
      if (lastInteractiveRef.current === next) return
      lastInteractiveRef.current = next
      bridge.setOverlayInteractive(next)
    },
    [bridge]
  )

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent): void => {
      if (isDraggingRef.current) {
        syncInteractive(true)
        return
      }
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
      syncInteractive(Boolean(el?.closest('[data-interactive="true"]')))
    }

    const handleMouseLeave = (): void => {
      if (!isDraggingRef.current) {
        syncInteractive(false)
      }
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    document.addEventListener('mouseleave', handleMouseLeave)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('mouseleave', handleMouseLeave)
    }
  }, [syncInteractive])

  const onCompanionPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('button')) return

    const captureTarget = e.currentTarget
    const pointerId = e.pointerId
    try {
      captureTarget.setPointerCapture(pointerId)
    } catch {
      // ignore if capture unavailable
    }

    isDraggingRef.current = true
    didMoveRef.current = false
    dragStartPosRef.current = { x: e.screenX, y: e.screenY }
    syncInteractive(true)
    bridge.startOverlayDrag()

    const finishDrag = (isCancel: boolean): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onCancel)
      try {
        if (captureTarget.hasPointerCapture(pointerId)) {
          captureTarget.releasePointerCapture(pointerId)
        }
      } catch {
        // ignore
      }
      if (!isDraggingRef.current) return
      isDraggingRef.current = false
      if (didMoveRef.current || isCancel) {
        bridge.endOverlayDrag()
      } else {
        // Debounce single tap so double-click to open Dashboard never triggers tap bounce/toggle twice
        if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current)
        tapTimerRef.current = window.setTimeout(() => {
          tapTimerRef.current = null
          handleCompanionTap()
        }, 210)
      }
    }

    const onMove = (ev: PointerEvent): void => {
      const dx = ev.screenX - dragStartPosRef.current.x
      const dy = ev.screenY - dragStartPosRef.current.y
      if (!didMoveRef.current && Math.hypot(dx, dy) >= 5) {
        didMoveRef.current = true
      }
      if (didMoveRef.current) {
        bridge.moveOverlayDrag()
      }
    }

    const onUp = (): void => finishDrag(false)
    const onCancel = (): void => finishDrag(true)

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onCancel)
  }

  const handleCompanionTap = (): void => {
    setHappyPulse((p) => p + 1)
    setIsHappy(true)
    if (happyTimerRef.current) window.clearTimeout(happyTimerRef.current)
    happyTimerRef.current = window.setTimeout(() => setIsHappy(false), 1600)

    if (settings.soundEnabled) {
      playPetTapSound(settings.soundVolume)
    }
    if (pendingNotifications.length > 0) {
      bridge.setBubbleCollapsed(!bubbleCollapsed)
    }
  }

  const activeNotification = pendingNotifications[0]
  const nextScheduledTodo = useMemo(() => {
    return todos
      .filter((t) => !t.completed && t.remindAt)
      .sort((a, b) => new Date(a.remindAt!).getTime() - new Date(b.remindAt!).getTime())[0]
  }, [todos])

  const activeBlueprint = useMemo(
    () => customBlueprints.find((b) => b.id === settings.customBlueprintId) ?? customBlueprints[0],
    [customBlueprints, settings.customBlueprintId]
  )

  const petMood: 'idle' | 'happy' | 'alert' =
    pendingNotifications.length > 0 ? 'alert' : isHappy ? 'happy' : 'idle'

  const isGhostIdle = settings.displayMode === 'ghost' && pendingNotifications.length === 0
  const petBoxSize = Math.round(Math.min(206, Math.max(124, 156 * settings.scale)))

  return (
    <div className="flex h-full w-full items-center justify-center p-2">
      <AnimatePresence>
        {!isGhostIdle && (
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ type: 'spring', stiffness: 360, damping: 26 }}
            data-interactive="true"
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => {
              setHovered(false)
              setDockTip(null)
            }}
            onPointerDown={onCompanionPointerDown}
            onDoubleClick={() => {
              if (tapTimerRef.current) {
                window.clearTimeout(tapTimerRef.current)
                tapTimerRef.current = null
              }
              void bridge.openDashboard()
            }}
            className="group relative flex flex-col items-center cursor-grab active:cursor-grabbing"
          >
            {/* DND Quiet Badge */}
            {dndActive && (
              <div
                className="pointer-events-none absolute top-1 left-2 z-20 flex h-5 items-center gap-1 rounded-full border px-1.5 text-[9.5px] font-semibold shadow-md backdrop-blur-md"
                style={{
                  borderColor: 'rgba(167,139,250,0.4)',
                  background: 'rgba(15,23,42,0.82)',
                  color: '#C4B5FD'
                }}
                title="勿扰模式已开启"
              >
                <Moon className="h-2.5 w-2.5" />
                <span>勿扰</span>
              </div>
            )}

            {/* Unread Counter Badge (click to expand/collapse bubble) */}
            {pendingNotifications.length > 0 && (
              <motion.button
                type="button"
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                onClick={(e) => {
                  e.stopPropagation()
                  bridge.setBubbleCollapsed(!bubbleCollapsed)
                }}
                className="absolute top-1 right-2 z-20 flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white shadow-lg transition hover:scale-110"
                style={{
                  background:
                    activeNotification?.urgency === 'urgent'
                      ? 'linear-gradient(135deg, #F43F5E, #FB7185)'
                      : `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`
                }}
                title={bubbleCollapsed ? '展开待处理提醒' : '暂时收起提醒气泡'}
              >
                {pendingNotifications.length}
              </motion.button>
            )}

            {/* 3D Designer-Toy Companion or Liquid-Glass Static Widget */}
            {settings.displayMode === 'widget' ? (
              <div className="p-1.5">
                <StaticWidget
                  preset={settings.widgetPreset}
                  accent={settings.accent}
                  pendingCount={pendingNotifications.length}
                  urgency={activeNotification?.urgency}
                  nextTodo={nextScheduledTodo}
                  scale={Math.min(settings.scale, 1.22)}
                  bubbleCollapsed={bubbleCollapsed}
                />
              </div>
            ) : (
              <div style={{ width: petBoxSize, height: petBoxSize }} className="relative select-none">
                <PetStage3D
                  preset={settings.petPreset}
                  customModelId={settings.customModelId}
                  customBlueprint={activeBlueprint}
                  accent={settings.accent}
                  mood={petMood}
                  urgency={activeNotification?.urgency}
                  pulseTrigger={happyPulse}
                  globalGaze
                  powerSaveFps={settings.powerSaveFps}
                />
              </div>
            )}

            {/* Minimal Frosted Hover Micro-Dock with Custom Floating Tooltip */}
            <motion.div
              initial={false}
              animate={{
                opacity: hovered ? 1 : 0,
                y: hovered ? 0 : 4,
                pointerEvents: hovered ? 'auto' : 'none'
              }}
              transition={{ duration: 0.16 }}
              onMouseLeave={() => setDockTip(null)}
              className="dp-glass-pill relative -mt-1 flex items-center gap-1 rounded-full px-1.5 py-1"
            >
              <AnimatePresence>
                {hovered && dockTip && (
                  <motion.div
                    key={dockTip}
                    initial={{ opacity: 0, y: 3, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 2, scale: 0.96 }}
                    transition={{ duration: 0.12 }}
                    className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-lg border px-2 py-1 text-[10.5px] font-medium shadow-lg backdrop-blur-md"
                    style={{
                      borderColor: 'var(--dp-border-strong)',
                      background: 'var(--dp-bg-elevated)',
                      color: 'var(--dp-text-primary)'
                    }}
                  >
                    {dockTip}
                  </motion.div>
                )}
              </AnimatePresence>

              <button
                type="button"
                aria-label="AI 快捷速记"
                onMouseEnter={() => setDockTip('AI 快捷速记')}
                onFocus={() => setDockTip('AI 快捷速记')}
                onClick={(e) => {
                  e.stopPropagation()
                  void bridge.openCapture()
                }}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-[var(--dp-hover-bg)]"
                style={{ color: palette.secondary }}
              >
                <Sparkles className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="打开主控台"
                onMouseEnter={() => setDockTip('打开主控台')}
                onFocus={() => setDockTip('打开主控台')}
                onClick={(e) => {
                  e.stopPropagation()
                  void bridge.openDashboard()
                }}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-[var(--dp-hover-bg)]"
                style={{ color: 'var(--dp-text-primary)' }}
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={dndActive ? '关闭勿扰模式' : '开启 1 小时勿扰'}
                onMouseEnter={() => setDockTip(dndActive ? '关闭勿扰模式' : '开启 1 小时勿扰')}
                onFocus={() => setDockTip(dndActive ? '关闭勿扰模式' : '开启 1 小时勿扰')}
                onClick={(e) => {
                  e.stopPropagation()
                  const nextTip = dndActive ? '开启 1 小时勿扰' : '关闭勿扰模式'
                  setDockTip(nextTip)
                  void bridge.updateSettings({
                    dnd: dndActive
                      ? { ...settings.dnd, enabled: false, until: undefined }
                      : {
                          ...settings.dnd,
                          enabled: true,
                          until: new Date(Date.now() + 60 * 60_000).toISOString()
                        }
                  })
                }}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-[var(--dp-hover-bg)]"
                style={{
                  color: dndActive ? '#C4B5FD' : 'var(--dp-text-muted)'
                }}
              >
                {dndActive ? <Moon className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                aria-label={settings.soundEnabled ? '静音提示音' : '开启提示音'}
                onMouseEnter={() => setDockTip(settings.soundEnabled ? '静音提示音' : '开启提示音')}
                onFocus={() => setDockTip(settings.soundEnabled ? '静音提示音' : '开启提示音')}
                onClick={(e) => {
                  e.stopPropagation()
                  setDockTip(settings.soundEnabled ? '开启提示音' : '静音提示音')
                  void bridge.updateSettings({ soundEnabled: !settings.soundEnabled })
                }}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-[var(--dp-hover-bg)]"
                style={{
                  color: settings.soundEnabled ? 'var(--dp-text-primary)' : 'var(--dp-text-muted)'
                }}
              >
                {settings.soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
