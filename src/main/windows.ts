import { BrowserWindow, powerMonitor, screen, shell } from 'electron'
import path from 'path'
import type { DashboardTab, NotificationItem, OverlayPosition, OverlayQuadrant } from '@shared/types'
import { IPC_CHANNELS, OVERLAY_LAYOUT_VERSION } from '@shared/constants'
import {
  BUBBLE_DEFAULT_HEIGHT,
  BUBBLE_DEFAULT_WIDTH,
  BUBBLE_SHADOW_PAD,
  PET_WINDOW_HEIGHT,
  PET_WINDOW_WIDTH,
  SCREEN_EDGE_MARGIN,
  type BubblePlacement,
  type Rect,
  clampPetPosition,
  computeBubbleLayout,
  computeDefaultPetPosition
} from './overlayLayout'
import type { DeskPulseStore } from './store'
import { createAppWindowIcon } from './tray'

function openSafeExternalUrl(rawUrl: string): void {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      void shell.openExternal(parsed.toString())
    }
  } catch {
    // ignore malformed URL
  }
}

function attachSafeNavigationGuards(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternalUrl(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const currentUrl = win.webContents.getURL()
    const allowedOrigin = process.env.ELECTRON_RENDERER_URL
      ? new URL(process.env.ELECTRON_RENDERER_URL).origin
      : null
    try {
      const next = new URL(targetUrl)
      if (next.protocol === 'file:' && currentUrl.startsWith('file:')) return
      if (allowedOrigin && next.origin === allowedOrigin) return
    } catch {
      // block invalid target
    }
    event.preventDefault()
    openSafeExternalUrl(targetUrl)
  })
}

export class WindowManager {
  private petWin: BrowserWindow | null = null
  private bubbleWin: BrowserWindow | null = null
  private captureWin: BrowserWindow | null = null
  private dashboardWin: BrowserWindow | null = null

  private ghostHideTimer: NodeJS.Timeout | null = null
  private gazeTimer: NodeJS.Timeout | null = null
  private gazePausedByPower = false
  private lastCursorScreen = { x: Number.NaN, y: Number.NaN, movedAt: 0 }
  private lastGaze = { x: Number.NaN, y: Number.NaN }
  private isQuitting = false
  private bubbleCollapsed = false
  private capturePinned = false
  private bubblePlacement: BubblePlacement = 'above'
  private bubbleSize = { width: BUBBLE_DEFAULT_WIDTH, height: BUBBLE_DEFAULT_HEIGHT }
  private currentQuadrant: OverlayQuadrant = { horizontal: 'right', vertical: 'bottom' }

  private dragOrigin: {
    cursorX: number
    cursorY: number
    winX: number
    winY: number
  } | null = null

  private readonly store: DeskPulseStore
  private readonly onLayoutChange: () => void
  private readonly onDisplayMetricsChanged: () => void
  private readonly onPowerPause = (): void => {
    this.gazePausedByPower = true
    this.stopGazeTracking()
  }
  private readonly onPowerResume = (): void => {
    this.gazePausedByPower = false
    this.syncGazeTracking()
  }

  constructor(store: DeskPulseStore, onLayoutChange: () => void) {
    this.store = store
    this.onLayoutChange = onLayoutChange
    this.onDisplayMetricsChanged = () => {
      this.ensurePetInBounds()
      this.repositionBubble(false)
    }
  }

  attachScreenListeners(): void {
    screen.on('display-metrics-changed', this.onDisplayMetricsChanged)
    screen.on('display-removed', this.onDisplayMetricsChanged)
    try {
      powerMonitor.on('suspend', this.onPowerPause)
      powerMonitor.on('lock-screen', this.onPowerPause)
      powerMonitor.on('resume', this.onPowerResume)
      powerMonitor.on('unlock-screen', this.onPowerResume)
    } catch {}
  }

  detachScreenListeners(): void {
    screen.removeListener('display-metrics-changed', this.onDisplayMetricsChanged)
    screen.removeListener('display-removed', this.onDisplayMetricsChanged)
    try {
      powerMonitor.removeListener('suspend', this.onPowerPause)
      powerMonitor.removeListener('lock-screen', this.onPowerPause)
      powerMonitor.removeListener('resume', this.onPowerResume)
      powerMonitor.removeListener('unlock-screen', this.onPowerResume)
    } catch {}
    this.stopGazeTracking()
  }

  private scheduleNextGazeTick(): void {
    if (this.gazeTimer || this.isQuitting || this.gazePausedByPower) return
    const settings = this.store.getSettings()
    const activeMs = settings.powerSaveFps ? 65 : 40
    const idleMs = 200
    const isIdle = Date.now() - this.lastCursorScreen.movedAt > 1500
    const delay = isIdle ? idleMs : activeMs

    this.gazeTimer = setTimeout(() => {
      this.gazeTimer = null
      if (
        this.isQuitting ||
        this.gazePausedByPower ||
        !this.petWin ||
        this.petWin.isDestroyed() ||
        !this.petWin.isVisible() ||
        this.store.getSettings().displayMode === 'widget'
      ) {
        this.stopGazeTracking()
        return
      }
      try {
        const cursor = screen.getCursorScreenPoint()
        if (cursor.x !== this.lastCursorScreen.x || cursor.y !== this.lastCursorScreen.y) {
          this.lastCursorScreen = { x: cursor.x, y: cursor.y, movedAt: Date.now() }
          const b = this.petWin.getBounds()
          const cx = b.x + b.width / 2
          const cy = b.y + b.height * 0.44
          const nx = Math.round(Math.tanh((cursor.x - cx) / 360) * 1000) / 1000
          const ny = Math.round(Math.tanh((cursor.y - cy) / 260) * 1000) / 1000
          if (
            Number.isNaN(this.lastGaze.x) ||
            Math.abs(nx - this.lastGaze.x) >= 0.004 ||
            Math.abs(ny - this.lastGaze.y) >= 0.004
          ) {
            this.lastGaze = { x: nx, y: ny }
            if (!this.petWin.webContents.isDestroyed()) {
              this.petWin.webContents.send(IPC_CHANNELS.PET_CURSOR_GAZE, { x: nx, y: ny })
            }
          }
        }
      } catch {}
      this.scheduleNextGazeTick()
    }, delay)
  }

  private startGazeTracking(): void {
    if (this.gazeTimer || this.isQuitting || this.gazePausedByPower) return
    this.lastCursorScreen.movedAt = Date.now()
    this.scheduleNextGazeTick()
  }

  private stopGazeTracking(): void {
    if (this.gazeTimer) {
      clearTimeout(this.gazeTimer)
      this.gazeTimer = null
    }
    this.lastGaze = { x: Number.NaN, y: Number.NaN }
  }

  private syncGazeTracking(): void {
    const shouldTrack = Boolean(
      !this.isQuitting &&
        !this.gazePausedByPower &&
        this.petWin &&
        !this.petWin.isDestroyed() &&
        this.petWin.isVisible() &&
        this.store.getSettings().displayMode !== 'widget'
    )
    if (shouldTrack) this.startGazeTracking()
    else this.stopGazeTracking()
  }

  setQuitting(flag: boolean): void {
    this.isQuitting = flag
  }

  getQuadrant(): OverlayQuadrant {
    return { ...this.currentQuadrant }
  }

  isBubbleCollapsed(): boolean {
    return this.bubbleCollapsed
  }

  getBubblePlacement(): BubblePlacement {
    return this.bubblePlacement
  }

  getOverlayWindow(): BrowserWindow | null {
    return this.petWin
  }

  getBubbleWindow(): BrowserWindow | null {
    return this.bubbleWin
  }

  getDashboardWindow(): BrowserWindow | null {
    return this.dashboardWin
  }

  private getRendererUrl(route: 'overlay' | 'bubble' | 'capture' | 'dashboard', query?: string): string {
    const suffix = query ? `#/${route}?${query}` : `#/${route}`
    if (process.env.ELECTRON_RENDERER_URL) {
      return `${process.env.ELECTRON_RENDERER_URL}${suffix}`
    }
    return `file://${path.join(__dirname, '../renderer/index.html')}${suffix}`
  }

  private getPetDisplayWorkArea(pos?: OverlayPosition): Rect {
    if (pos) {
      const display = screen.getDisplayNearestPoint({
        x: Math.round(pos.x + PET_WINDOW_WIDTH / 2),
        y: Math.round(pos.y + PET_WINDOW_HEIGHT / 2)
      })
      return display.workArea
    }
    if (this.petWin && !this.petWin.isDestroyed()) {
      const b = this.petWin.getBounds()
      const display = screen.getDisplayNearestPoint({
        x: Math.round(b.x + b.width / 2),
        y: Math.round(b.y + b.height / 2)
      })
      return display.workArea
    }
    return screen.getPrimaryDisplay().workArea
  }

  private updateQuadrantFromPosition(pos: OverlayPosition): void {
    const wa = this.getPetDisplayWorkArea(pos)
    const centerX = pos.x + PET_WINDOW_WIDTH / 2
    const centerY = pos.y + PET_WINDOW_HEIGHT / 2
    const next: OverlayQuadrant = {
      horizontal: centerX >= wa.x + wa.width / 2 ? 'right' : 'left',
      vertical: centerY >= wa.y + wa.height / 2 ? 'bottom' : 'top'
    }
    if (
      next.horizontal !== this.currentQuadrant.horizontal ||
      next.vertical !== this.currentQuadrant.vertical
    ) {
      this.currentQuadrant = next
      this.onLayoutChange()
    }
  }

  private resolveInitialPetPosition(): OverlayPosition {
    const settings = this.store.getSettings()
    const primaryWa = screen.getPrimaryDisplay().workArea

    // Migrate cleanly from legacy v1 single-window saved coordinates
    if (!settings.overlayPosition || settings.overlayLayoutVersion !== OVERLAY_LAYOUT_VERSION) {
      const fresh = computeDefaultPetPosition(primaryWa)
      this.store.updateSettings({
        overlayPosition: fresh,
        overlayLayoutVersion: OVERLAY_LAYOUT_VERSION
      })
      return fresh
    }

    const wa = this.getPetDisplayWorkArea(settings.overlayPosition)
    return clampPetPosition(settings.overlayPosition, wa)
  }

  createOverlayWindows(): void {
    this.createPetWindow()
    this.createBubbleWindow()
  }

  private createPetWindow(): BrowserWindow {
    if (this.petWin && !this.petWin.isDestroyed()) {
      return this.petWin
    }

    const settings = this.store.getSettings()
    const pos = this.resolveInitialPetPosition()
    this.updateQuadrantFromPosition(pos)

    const win = new BrowserWindow({
      width: PET_WINDOW_WIDTH,
      height: PET_WINDOW_HEIGHT,
      x: pos.x,
      y: pos.y,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: settings.alwaysOnTop,
      backgroundColor: '#00000000',
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })

    this.applyOverlayLevel(win, settings.alwaysOnTop)
    // Electron `{ forward: true }` is unsupported on Linux and would make overlay permanently unclickable
    if (process.platform !== 'linux') {
      win.setIgnoreMouseEvents(true, { forward: true })
    }

    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    } else if (process.platform === 'linux') {
      win.setVisibleOnAllWorkspaces(true)
    }

    attachSafeNavigationGuards(win)

    win.once('ready-to-show', () => {
      this.syncOverlayVisibility()
    })

    win.on('show', () => {
      this.syncGazeTracking()
    })

    win.on('hide', () => {
      this.stopGazeTracking()
    })

    win.on('closed', () => {
      this.stopGazeTracking()
      this.petWin = null
    })

    void win.loadURL(this.getRendererUrl('overlay'))
    this.petWin = win
    return win
  }

  private createBubbleWindow(): BrowserWindow {
    if (this.bubbleWin && !this.bubbleWin.isDestroyed()) {
      return this.bubbleWin
    }

    const settings = this.store.getSettings()
    const petPos = this.resolveInitialPetPosition()
    const wa = this.getPetDisplayWorkArea(petPos)
    const initialLayout = computeBubbleLayout(
      { x: petPos.x, y: petPos.y, width: PET_WINDOW_WIDTH, height: PET_WINDOW_HEIGHT },
      this.bubbleSize,
      wa
    )
    this.bubblePlacement = initialLayout.placement

    const win = new BrowserWindow({
      width: initialLayout.bounds.width,
      height: initialLayout.bounds.height,
      x: initialLayout.bounds.x,
      y: initialLayout.bounds.y,
      minWidth: 120,
      minHeight: 80,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: settings.alwaysOnTop,
      backgroundColor: '#00000000',
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })

    this.applyOverlayLevel(win, settings.alwaysOnTop)
    // Electron `{ forward: true }` is unsupported on Linux and would make overlay permanently unclickable
    if (process.platform !== 'linux') {
      win.setIgnoreMouseEvents(true, { forward: true })
    }

    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    } else if (process.platform === 'linux') {
      win.setVisibleOnAllWorkspaces(true)
    }

    attachSafeNavigationGuards(win)

    win.once('ready-to-show', () => {
      this.syncOverlayVisibility()
    })

    win.on('closed', () => {
      this.bubbleWin = null
    })

    void win.loadURL(this.getRendererUrl('bubble'))
    this.bubbleWin = win
    return win
  }

  private applyOverlayLevel(win: BrowserWindow, alwaysOnTop: boolean): void {
    if (alwaysOnTop) {
      win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver')
    } else {
      win.setAlwaysOnTop(false)
    }
  }

  syncOverlaySettings(): void {
    const settings = this.store.getSettings()
    if (this.petWin && !this.petWin.isDestroyed()) {
      this.applyOverlayLevel(this.petWin, settings.alwaysOnTop)
    }
    if (this.bubbleWin && !this.bubbleWin.isDestroyed()) {
      this.applyOverlayLevel(this.bubbleWin, settings.alwaysOnTop)
    }
    this.syncOverlayVisibility()
  }

  setBubbleCollapsed(collapsed: boolean): void {
    if (this.bubbleCollapsed === collapsed) return
    this.bubbleCollapsed = collapsed
    this.syncOverlayVisibility()
    this.onLayoutChange()
  }

  onNotificationCreated(item?: NotificationItem): void {
    // Respect Do Not Disturb mode unless urgent bypass is allowed
    if (this.store.isDndActive(item?.urgency)) {
      this.onLayoutChange()
      return
    }
    this.bubbleCollapsed = false
    this.syncOverlayVisibility()
    this.onLayoutChange()
  }

  onDndEnded(): void {
    if (this.store.getPendingNotifications().length > 0) {
      this.bubbleCollapsed = false
      this.syncOverlayVisibility()
      this.onLayoutChange()
    }
  }

  private getPetBoundsSafe(): Rect {
    if (this.petWin && !this.petWin.isDestroyed()) {
      const [x, y] = this.petWin.getPosition()
      return { x, y, width: PET_WINDOW_WIDTH, height: PET_WINDOW_HEIGHT }
    }
    const pos = this.resolveInitialPetPosition()
    return { x: pos.x, y: pos.y, width: PET_WINDOW_WIDTH, height: PET_WINDOW_HEIGHT }
  }

  repositionBubble(positionOnly = false): void {
    if (!this.bubbleWin || this.bubbleWin.isDestroyed()) return
    const petBounds = this.getPetBoundsSafe()
    const wa = this.getPetDisplayWorkArea({ x: petBounds.x, y: petBounds.y })

    const maxAllowedH = Math.max(220, wa.height - SCREEN_EDGE_MARGIN * 2 + BUBBLE_SHADOW_PAD * 2)
    const targetSize = {
      width: Math.min(this.bubbleSize.width, wa.width - SCREEN_EDGE_MARGIN * 2 + BUBBLE_SHADOW_PAD * 2),
      height: Math.min(this.bubbleSize.height, maxAllowedH)
    }

    const layout = computeBubbleLayout(petBounds, targetSize, wa)
    const placementChanged = layout.placement !== this.bubblePlacement
    this.bubblePlacement = layout.placement

    if (positionOnly) {
      this.bubbleWin.setPosition(layout.bounds.x, layout.bounds.y, false)
    } else {
      const cur = this.bubbleWin.getBounds()
      const sizeChanged =
        Math.abs(cur.width - layout.bounds.width) >= 2 ||
        Math.abs(cur.height - layout.bounds.height) >= 2

      if (sizeChanged) {
        this.bubbleWin.setResizable(true)
        this.bubbleWin.setBounds(layout.bounds, false)
        this.bubbleWin.setResizable(false)
      } else {
        this.bubbleWin.setPosition(layout.bounds.x, layout.bounds.y, false)
      }
    }

    if (placementChanged) {
      this.onLayoutChange()
    }
  }

  updateBubbleSize(width: number, height: number): void {
    const cleanW = Math.max(280, Math.min(Math.ceil(width), 520))
    const cleanH = Math.max(140, Math.min(Math.ceil(height), 760))
    if (
      Math.abs(cleanW - this.bubbleSize.width) < 2 &&
      Math.abs(cleanH - this.bubbleSize.height) < 2
    ) {
      return
    }
    this.bubbleSize = { width: cleanW, height: cleanH }
    this.repositionBubble(false)
  }

  syncOverlayVisibility(): void {
    const settings = this.store.getSettings()
    const hasPending = this.store.getPendingNotifications().length > 0

    if (this.ghostHideTimer) {
      clearTimeout(this.ghostHideTimer)
      this.ghostHideTimer = null
    }

    // 1. Companion window visibility
    if (this.petWin && !this.petWin.isDestroyed()) {
      if (settings.displayMode === 'ghost' && !hasPending) {
        if (this.petWin.isVisible()) {
          this.ghostHideTimer = setTimeout(() => {
            if (
              this.petWin &&
              !this.petWin.isDestroyed() &&
              this.store.getSettings().displayMode === 'ghost' &&
              this.store.getPendingNotifications().length === 0
            ) {
              this.petWin.hide()
            }
          }, 360)
        }
      } else if (!this.petWin.isVisible()) {
        this.ensurePetInBounds()
        this.petWin.showInactive()
      }
    }

    // 2. Notification bubble window visibility
    if (this.bubbleWin && !this.bubbleWin.isDestroyed()) {
      const pending = this.store.getPendingNotifications()
      const hasVisiblePending = pending.some((n) => !this.store.isDndActive(n.urgency))
      const shouldShowBubble = hasVisiblePending && !this.bubbleCollapsed
      if (shouldShowBubble) {
        this.repositionBubble(false)
        if (!this.bubbleWin.isVisible()) {
          this.bubbleWin.showInactive()
        }
      } else if (this.bubbleWin.isVisible()) {
        this.bubbleWin.hide()
      }
    }

    this.syncGazeTracking()
  }

  ensurePetInBounds(): void {
    if (!this.petWin || this.petWin.isDestroyed()) return
    const [x, y] = this.petWin.getPosition()
    const wa = this.getPetDisplayWorkArea({ x, y })
    const clamped = clampPetPosition({ x, y }, wa)
    if (clamped.x !== x || clamped.y !== y) {
      this.petWin.setPosition(clamped.x, clamped.y, false)
      this.store.setOverlayPosition(clamped)
    }
    this.updateQuadrantFromPosition(clamped)
  }

  /**
   * Programmatically moves the companion window to an arbitrary target position
   * (clamped strictly inside display workArea) and updates the bubble layout immediately.
   */
  setPetPosition(target: OverlayPosition): {
    petBounds: Rect
    bubbleBounds: Rect | null
    visibleBubbleCard: Rect | null
    workArea: Rect
    placement: BubblePlacement
  } {
    const wa = this.getPetDisplayWorkArea(target)
    const clamped = clampPetPosition(target, wa)
    if (this.petWin && !this.petWin.isDestroyed()) {
      this.petWin.setPosition(clamped.x, clamped.y, false)
    }
    this.updateQuadrantFromPosition(clamped)
    this.store.setOverlayPosition(clamped)
    this.repositionBubble(false)

    const petBounds = this.getPetBoundsSafe()
    const bubbleBounds =
      this.bubbleWin && !this.bubbleWin.isDestroyed() ? this.bubbleWin.getBounds() : null
    const visibleBubbleCard = bubbleBounds
      ? {
          x: bubbleBounds.x + BUBBLE_SHADOW_PAD,
          y: bubbleBounds.y + BUBBLE_SHADOW_PAD,
          width: bubbleBounds.width - BUBBLE_SHADOW_PAD * 2,
          height: bubbleBounds.height - BUBBLE_SHADOW_PAD * 2
        }
      : null

    return {
      petBounds,
      bubbleBounds,
      visibleBubbleCard,
      workArea: wa,
      placement: this.bubblePlacement
    }
  }

  setOverlayInteractive(interactive: boolean): void {
    if (process.platform === 'linux') return
    if (!this.petWin || this.petWin.isDestroyed()) return
    if (interactive) {
      this.petWin.setIgnoreMouseEvents(false)
    } else {
      this.petWin.setIgnoreMouseEvents(true, { forward: true })
    }
  }

  setBubbleInteractive(interactive: boolean): void {
    if (process.platform === 'linux') return
    if (!this.bubbleWin || this.bubbleWin.isDestroyed()) return
    if (interactive) {
      this.bubbleWin.setIgnoreMouseEvents(false)
    } else {
      this.bubbleWin.setIgnoreMouseEvents(true, { forward: true })
    }
  }

  startOverlayDrag(): void {
    if (!this.petWin || this.petWin.isDestroyed()) return
    const cursor = screen.getCursorScreenPoint()
    const [winX, winY] = this.petWin.getPosition()
    this.dragOrigin = {
      cursorX: cursor.x,
      cursorY: cursor.y,
      winX,
      winY
    }
  }

  moveOverlayDrag(): void {
    if (!this.petWin || this.petWin.isDestroyed() || !this.dragOrigin) return
    const cursor = screen.getCursorScreenPoint()
    const rawPos: OverlayPosition = {
      x: this.dragOrigin.winX + (cursor.x - this.dragOrigin.cursorX),
      y: this.dragOrigin.winY + (cursor.y - this.dragOrigin.cursorY)
    }
    const display = screen.getDisplayNearestPoint(cursor)
    const nextPos = clampPetPosition(rawPos, display.workArea)
    this.petWin.setPosition(nextPos.x, nextPos.y, false)

    if (this.bubbleWin && !this.bubbleWin.isDestroyed() && this.bubbleWin.isVisible()) {
      this.repositionBubble(true)
    }
  }

  endOverlayDrag(): void {
    if (!this.petWin || this.petWin.isDestroyed()) {
      this.dragOrigin = null
      return
    }
    this.dragOrigin = null
    const [x, y] = this.petWin.getPosition()
    const wa = this.getPetDisplayWorkArea({ x, y })
    const pos = clampPetPosition({ x, y }, wa)
    this.petWin.setPosition(pos.x, pos.y, false)
    this.updateQuadrantFromPosition(pos)
    this.store.setOverlayPosition(pos)
    this.repositionBubble(false)
  }

  resetOverlayPosition(): void {
    const wa = screen.getPrimaryDisplay().workArea
    const pos = computeDefaultPetPosition(wa)
    this.setPetPosition(pos)
    if (
      this.petWin &&
      !this.petWin.isDestroyed() &&
      !this.petWin.isVisible() &&
      this.store.getSettings().displayMode !== 'ghost'
    ) {
      this.petWin.showInactive()
    }
  }

  openDashboard(tab?: DashboardTab): BrowserWindow {
    if (this.dashboardWin && !this.dashboardWin.isDestroyed()) {
      if (this.dashboardWin.isMinimized()) this.dashboardWin.restore()
      this.dashboardWin.show()
      this.dashboardWin.focus()
      if (tab) {
        this.dashboardWin.webContents.send(IPC_CHANNELS.DASHBOARD_NAVIGATE, tab)
      }
      return this.dashboardWin
    }

    const theme = this.store.getSettings().theme
    const bgColor = theme === 'light' ? '#F3F5FA' : '#0A0D14'

    const isMac = process.platform === 'darwin'
    const win = new BrowserWindow({
      width: 1180,
      height: 760,
      minWidth: 960,
      minHeight: 620,
      ...(isMac
        ? {
            titleBarStyle: 'hidden',
            trafficLightPosition: { x: 16, y: 17 }
          }
        : {
            frame: false,
            titleBarStyle: 'hidden'
          }),
      backgroundColor: bgColor,
      icon: process.platform === 'linux' ? createAppWindowIcon() : undefined,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    })

    attachSafeNavigationGuards(win)

    win.once('ready-to-show', () => {
      win.show()
      win.focus()
      if (tab) {
        win.webContents.send(IPC_CHANNELS.DASHBOARD_NAVIGATE, tab)
      }
    })

    win.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault()
        win.hide()
      }
    })

    win.on('closed', () => {
      this.dashboardWin = null
    })

    void win.loadURL(this.getRendererUrl('dashboard', tab ? `tab=${encodeURIComponent(tab)}` : undefined))
    this.dashboardWin = win
    return win
  }

  toggleCaptureWindow(): void {
    if (this.captureWin && !this.captureWin.isDestroyed() && this.captureWin.isVisible()) {
      this.captureWin.hide()
      return
    }
    this.openCaptureWindow()
  }

  openCaptureWindow(): BrowserWindow {
    const cursor = screen.getCursorScreenPoint()
    const wa = screen.getDisplayNearestPoint(cursor).workArea
    const winW = 640
    const winH = 470
    const x = Math.round(wa.x + (wa.width - winW) / 2)
    const y = Math.round(wa.y + Math.min(120, Math.max(40, wa.height * 0.14)))

    if (this.captureWin && !this.captureWin.isDestroyed()) {
      this.captureWin.setPosition(x, y, false)
      this.captureWin.show()
      this.captureWin.focus()
      return this.captureWin
    }

    const win = new BrowserWindow({
      width: winW,
      height: winH,
      x,
      y,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    })

    win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver')
    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    } else if (process.platform === 'linux') {
      win.setVisibleOnAllWorkspaces(true)
    }
    attachSafeNavigationGuards(win)

    win.once('ready-to-show', () => {
      win.show()
      win.focus()
    })

    win.on('blur', () => {
      if (!this.isQuitting && !this.capturePinned && win.isVisible()) {
        // Short grace delay prevents Windows Win+H voice typing bar or mic focus jitter from dismissing Capture
        setTimeout(() => {
          if (
            this.captureWin &&
            !this.captureWin.isDestroyed() &&
            !this.captureWin.isFocused() &&
            !this.capturePinned &&
            this.captureWin.isVisible()
          ) {
            this.captureWin.hide()
          }
        }, 220)
      }
    })

    win.on('closed', () => {
      this.captureWin = null
    })

    void win.loadURL(this.getRendererUrl('capture'))
    this.captureWin = win
    return win
  }

  setCapturePinned(pinned: boolean): void {
    this.capturePinned = pinned
  }

  closeCaptureWindow(): void {
    this.capturePinned = false
    if (this.captureWin && !this.captureWin.isDestroyed()) {
      this.captureWin.hide()
    }
  }

  broadcast(channel: string, payload: unknown): void {
    for (const win of [this.petWin, this.bubbleWin, this.captureWin, this.dashboardWin]) {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(channel, payload)
      }
    }
  }
}
