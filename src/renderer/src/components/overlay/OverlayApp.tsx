import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CheckSquare, LayoutDashboard, Sparkles, Volume2, VolumeX } from 'lucide-react'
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
  const pendingNotifications = useMemo(
    () => notifications.filter((n) => n.status === 'pending'),
    [notifications]
  )

  const [hovered, setHovered] = useState(false)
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

  // Play chime & bounce pet when brand-new pending notifications arrive
  useEffect(() => {
    const newOnes = pendingNotifications.filter((n) => !seenNotifIdsRef.current.has(n.id))
    if (newOnes.length > 0) {
      for (const n of newOnes) seenNotifIdsRef.current.add(n.id)
      setHappyPulse((p) => p + 1)
      if (settings.soundEnabled) {
        playNotificationChime(newOnes[0].urgency, settings.soundVolume)
      }
    }
  }, [pendingNotifications, settings.soundEnabled, settings.soundVolume])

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
            onMouseLeave={() => setHovered(false)}
            onPointerDown={onCompanionPointerDown}
            onDoubleClick={() => {
              if (tapTimerRef.current) {
                window.clearTimeout(tapTimerRef.current)
                tapTimerRef.current = null
              }
              void bridge.openDashboard('notifications')
            }}
            className="group relative flex flex-col items-center cursor-grab active:cursor-grabbing"
          >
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
                />
              </div>
            )}

            {/* Minimal Frosted Hover Micro-Dock */}
            <motion.div
              initial={false}
              animate={{
                opacity: hovered ? 1 : 0,
                y: hovered ? 0 : 4,
                pointerEvents: hovered ? 'auto' : 'none'
              }}
              transition={{ duration: 0.16 }}
              className="dp-glass-pill -mt-1 flex items-center gap-1 rounded-full px-1.5 py-1"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void bridge.openCapture()
                }}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-white/12"
                style={{ color: palette.secondary }}
                title={`AI 速记待办/笔记 (${settings.globalShortcut})`}
              >
                <Sparkles className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void bridge.openDashboard('notifications')
                }}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-white/12"
                style={{ color: 'var(--dp-text-primary)' }}
                title="打开控制台（也可双击挂件）"
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void bridge.openDashboard('todos')
                }}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-white/12"
                style={{ color: 'var(--dp-text-primary)' }}
                title="待办与提醒"
              >
                <CheckSquare className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void bridge.updateSettings({ soundEnabled: !settings.soundEnabled })
                }}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition hover:bg-white/12"
                style={{
                  color: settings.soundEnabled ? 'var(--dp-text-primary)' : 'var(--dp-text-muted)'
                }}
                title={settings.soundEnabled ? '静音提醒音效' : '开启提醒音效'}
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
