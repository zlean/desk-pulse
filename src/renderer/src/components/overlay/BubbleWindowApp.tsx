import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import type { AppStateSnapshot, RespondNotificationInput } from '@shared/types'
import { getBridge } from '@renderer/lib/ipc'
import { playSuccessSound } from '@renderer/lib/sound'
import { NotificationBubble } from './NotificationBubble'

interface BubbleWindowAppProps {
  snapshot: AppStateSnapshot
}

const SHADOW_PAD = 20

/**
 * Decoupled Notification Bubble Window (#/bubble)
 * Automatically measures exact rendered bubble dimensions via ResizeObserver
 * and reports them to main process so the native window always fits snugly
 * inside the active display's workArea with soft feathered drop shadows and ZERO clipping.
 */
export const BubbleWindowApp: React.FC<BubbleWindowAppProps> = ({ snapshot }) => {
  const { settings, notifications, bubbleCollapsed } = snapshot
  const pendingNotifications = useMemo(() => {
    const nowMs = Date.now()
    const dnd = settings.dnd
    const dndActive = Boolean(
      dnd?.enabled && (!dnd.until || new Date(dnd.until).getTime() > nowMs)
    )
    return notifications.filter((n) => {
      if (n.status !== 'pending') return false
      if (n.snoozeUntil && new Date(n.snoozeUntil).getTime() > nowMs) return false
      if (dndActive && !(n.urgency === 'urgent' && dnd?.allowUrgent !== false)) return false
      return true
    })
  }, [notifications, settings.dnd])

  const [activeId, setActiveId] = useState<string | null>(
    () => pendingNotifications[0]?.id ?? null
  )
  const [inputFocused, setInputFocused] = useState(false)
  const measureRef = useRef<HTMLDivElement>(null)
  const lastInteractiveRef = useRef(false)
  const lastReportedSizeRef = useRef({ w: 0, h: 0 })

  const bridge = useMemo(() => getBridge(), [])

  // Keep user's active notification stable by ID so incoming notifications never wipe an in-progress draft
  useEffect(() => {
    if (pendingNotifications.length === 0) {
      if (activeId !== null) setActiveId(null)
      return
    }
    const stillExists = activeId && pendingNotifications.some((n) => n.id === activeId)
    if (!stillExists) {
      setActiveId(pendingNotifications[0].id)
    }
  }, [activeId, pendingNotifications])

  const activeIdx = useMemo(() => {
    if (!activeId) return 0
    const idx = pendingNotifications.findIndex((n) => n.id === activeId)
    return idx >= 0 ? idx : 0
  }, [activeId, pendingNotifications])

  const activeNotification = pendingNotifications[activeIdx]
  const activeScriptRun = useMemo(() => {
    if (!activeNotification?.scriptRunId) return undefined
    return (snapshot.scriptRuns ?? []).find((r) => r.id === activeNotification.scriptRunId)
  }, [activeNotification?.scriptRunId, snapshot.scriptRuns])

  // Report exact un-transformed CSS layout dimensions (unaffected by spring scale animation)
  const reportSize = useCallback(() => {
    const el = measureRef.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    if (w < 10 || h < 10) return
    const totalW = Math.ceil(w + SHADOW_PAD * 2)
    const totalH = Math.ceil(h + SHADOW_PAD * 2)
    if (
      Math.abs(totalW - lastReportedSizeRef.current.w) >= 2 ||
      Math.abs(totalH - lastReportedSizeRef.current.h) >= 2
    ) {
      lastReportedSizeRef.current = { w: totalW, h: totalH }
      bridge.resizeBubble(totalW, totalH)
    }
  }, [bridge])

  useLayoutEffect(() => {
    if (!activeNotification || bubbleCollapsed) return
    const el = measureRef.current
    if (!el) return

    reportSize()
    const raf = requestAnimationFrame(reportSize)
    const ro = new ResizeObserver(() => reportSize())
    ro.observe(el)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [activeNotification?.id, bubbleCollapsed, reportSize])

  // Shadow-margin transparent mouse passthrough: only the card itself captures clicks
  const syncInteractive = useCallback(
    (next: boolean) => {
      if (lastInteractiveRef.current === next) return
      lastInteractiveRef.current = next
      bridge.setBubbleInteractive(next)
    },
    [bridge]
  )

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent): void => {
      if (inputFocused) {
        syncInteractive(true)
        return
      }
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
      syncInteractive(Boolean(el?.closest('[data-interactive="true"]')))
    }

    const handleMouseLeave = (): void => {
      if (!inputFocused) {
        syncInteractive(false)
      }
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    document.addEventListener('mouseleave', handleMouseLeave)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('mouseleave', handleMouseLeave)
    }
  }, [inputFocused, syncInteractive])

  useEffect(() => {
    if (inputFocused) syncInteractive(true)
  }, [inputFocused, syncInteractive])

  const handleRespond = async (input: RespondNotificationInput): Promise<void> => {
    setInputFocused(false)
    if (settings.soundEnabled && input.outcome !== 'dismissed') {
      playSuccessSound(settings.soundVolume)
    }
    await bridge.respondNotification(input)
  }

  if (!activeNotification || bubbleCollapsed) return null

  return (
    <div
      className="flex h-full w-full items-start justify-start"
      style={{ padding: `${SHADOW_PAD}px` }}
    >
      <div ref={measureRef} className="inline-block">
        <AnimatePresence mode="wait">
          <NotificationBubble
            key={activeNotification.id}
            item={activeNotification}
            scriptRun={activeScriptRun}
            aiConfig={settings.ai}
            index={activeIdx}
            total={pendingNotifications.length}
            accent={settings.accent}
            onCollapse={() => bridge.setBubbleCollapsed(true)}
            onPrev={() => {
              const prevIdx = (activeIdx - 1 + pendingNotifications.length) % pendingNotifications.length
              setActiveId(pendingNotifications[prevIdx]?.id ?? null)
            }}
            onNext={() => {
              const nextIdx = (activeIdx + 1) % pendingNotifications.length
              setActiveId(pendingNotifications[nextIdx]?.id ?? null)
            }}
            onRespond={handleRespond}
            onFocusChange={setInputFocused}
          />
        </AnimatePresence>
      </div>
    </div>
  )
}
