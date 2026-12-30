import { Menu, Tray, nativeImage } from 'electron'
import zlib from 'zlib'
import type { DashboardTab, DisplayMode } from '@shared/types'
import type { DeskPulseStore } from './store'

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

/**
 * Generates a crisp glowing indigo-cyan rounded DeskPulse badge PNG buffer
 * so the tray and Linux window icon work identically on Windows, macOS, and Linux.
 */
function generateTrayPng(hasPending: boolean, size = 32): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const scale = size / 32

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0
    for (let x = 0; x < size; x++) {
      const dx = (x - cx) / scale
      const dy = (y - cy) / scale
      const dist = Math.sqrt(dx * dx + dy * dy)
      const px = rowStart + 1 + x * 4

      // Outer gradient orb
      if (dist <= 13.5) {
        const edgeAlpha = dist > 12.2 ? Math.max(0, 1 - (dist - 12.2) / 1.3) : 1
        const t = (x + y) / (size * 2)
        // Indigo (#6366F1) to Sky Cyan (#38BDF8)
        let r = Math.round(99 * (1 - t) + 56 * t)
        let g = Math.round(102 * (1 - t) + 189 * t)
        let b = Math.round(241 * (1 - t) + 248 * t)

        // Inner bright pulse ring
        if (dist >= 6.4 && dist <= 8.6) {
          const ringStrength = 1 - Math.abs(dist - 7.5) / 1.15
          r = Math.round(r + (255 - r) * ringStrength * 0.9)
          g = Math.round(g + (255 - g) * ringStrength * 0.9)
          b = Math.round(b + (255 - b) * ringStrength * 0.9)
        }

        // Center spark
        if (dist <= 3.6) {
          const core = Math.max(0, 1 - dist / 3.6)
          r = Math.round(r + (255 - r) * core)
          g = Math.round(g + (255 - g) * core)
          b = Math.round(b + (255 - b) * core)
        }

        raw[px] = r
        raw[px + 1] = g
        raw[px + 2] = b
        raw[px + 3] = Math.round(255 * edgeAlpha)
      }

      // Red-coral unread dot at top-right when notifications are pending
      if (hasPending) {
        const bdx = x / scale - 24.5
        const bdy = y / scale - 7.5
        const bDist = Math.sqrt(bdx * bdx + bdy * bdy)
        if (bDist <= 5.2) {
          const alpha = bDist > 4.2 ? Math.max(0, 1 - (bDist - 4.2)) : 1
          raw[px] = 244
          raw[px + 1] = 63
          raw[px + 2] = 94
          raw[px + 3] = Math.round(255 * alpha)
        }
      }
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const compressed = zlib.deflateSync(raw)
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

export function createAppWindowIcon(): Electron.NativeImage {
  return nativeImage.createFromBuffer(generateTrayPng(false, 64))
}

export interface TrayActions {
  openDashboard: (tab?: DashboardTab) => void
  openCapture: () => void
  setDisplayMode: (mode: DisplayMode) => void
  triggerTestNotification: () => void
  toggleSound: () => void
  toggleAlwaysOnTop: () => void
  setDndMinutes: (minutes: number | null) => void
  resetOverlayPosition: () => void
  quit: () => void
}

export class DeskPulseTray {
  private tray: Tray | null = null
  private lastPendingFlag: boolean | null = null
  private readonly store: DeskPulseStore
  private readonly actions: TrayActions

  constructor(store: DeskPulseStore, actions: TrayActions) {
    this.store = store
    this.actions = actions
  }

  init(): void {
    const icon = nativeImage.createFromBuffer(generateTrayPng(false)).resize({
      width: 18,
      height: 18
    })
    this.tray = new Tray(icon)
    this.tray.setToolTip('DeskPulse · 桌面强提醒与萌宠助手')
    this.tray.on('click', () => {
      this.actions.openDashboard()
    })
    this.refresh()
  }

  refresh(): void {
    if (!this.tray) return
    const settings = this.store.getSettings()
    const pendingCount = this.store.getPendingNotifications().length
    const hasPending = pendingCount > 0

    if (this.lastPendingFlag !== hasPending) {
      this.lastPendingFlag = hasPending
      const icon = nativeImage.createFromBuffer(generateTrayPng(hasPending)).resize({
        width: 18,
        height: 18
      })
      this.tray.setImage(icon)
    }

    this.tray.setToolTip(
      hasPending
        ? `DeskPulse · ${pendingCount} 条待处理强提醒`
        : `DeskPulse · 运行中 (端口 ${settings.gatewayPort})`
    )

    const menu = Menu.buildFromTemplate([
      {
        label: hasPending ? `DeskPulse · ${pendingCount} 条待处理提醒` : 'DeskPulse · 桌面强提醒网关',
        enabled: false
      },
      { type: 'separator' },
      {
        label: '快捷 AI 语音/文本速记 (Spotlight)',
        click: () => this.actions.openCapture()
      },
      {
        label: '打开控制台',
        click: () => this.actions.openDashboard()
      },
      {
        label: '待办与定时任务',
        click: () => this.actions.openDashboard('todos')
      },
      {
        label: '日常随手记',
        click: () => this.actions.openDashboard('notes')
      },
      {
        label: '外观与萌宠工坊',
        click: () => this.actions.openDashboard('appearance')
      },
      { type: 'separator' },
      {
        label: '桌面显示模式',
        submenu: [
          {
            label: '灵动 3D 萌宠',
            type: 'radio',
            checked: settings.displayMode === 'pet',
            click: () => this.actions.setDisplayMode('pet')
          },
          {
            label: '精致静态挂件',
            type: 'radio',
            checked: settings.displayMode === 'widget',
            click: () => this.actions.setDisplayMode('widget')
          },
          {
            label: '消息唤起模式（平时隐藏）',
            type: 'radio',
            checked: settings.displayMode === 'ghost',
            click: () => this.actions.setDisplayMode('ghost')
          }
        ]
      },
      {
        label: '发送一条测试强提醒',
        click: () => this.actions.triggerTestNotification()
      },
      { type: 'separator' },
      {
        label: '始终置顶',
        type: 'checkbox',
        checked: settings.alwaysOnTop,
        click: () => this.actions.toggleAlwaysOnTop()
      },
      {
        label: this.store.isDndActive() ? '勿扰模式（已开启）' : '勿扰 / 专注模式',
        submenu: [
          {
            label: '关闭勿扰',
            type: 'radio',
            checked: !this.store.isDndActive(),
            click: () => this.actions.setDndMinutes(null)
          },
          {
            label: '勿扰 30 分钟',
            click: () => this.actions.setDndMinutes(30)
          },
          {
            label: '勿扰 1 小时',
            click: () => this.actions.setDndMinutes(60)
          },
          {
            label: '勿扰 2 小时',
            click: () => this.actions.setDndMinutes(120)
          },
          {
            label: '持续勿扰（直到手动关闭）',
            click: () => this.actions.setDndMinutes(0)
          }
        ]
      },
      {
        label: '提醒音效',
        type: 'checkbox',
        checked: settings.soundEnabled,
        click: () => this.actions.toggleSound()
      },
      {
        label: '重置桌面挂件位置',
        click: () => this.actions.resetOverlayPosition()
      },
      { type: 'separator' },
      {
        label: '退出 DeskPulse',
        click: () => this.actions.quit()
      }
    ])

    this.tray.setContextMenu(menu)
  }

  destroy(): void {
    this.tray?.destroy()
    this.tray = null
  }
}
