import type { AccentPalette, AiConfig, AppSettings, NoteCategory, PetPresetId, WidgetPresetId } from './types'

export const APP_VERSION = '0.2.5'
export const DEFAULT_GATEWAY_PORT = 47890
export const OVERLAY_LAYOUT_VERSION = 2

export const DEFAULT_AI_CONFIG: AiConfig = {
  llmBaseUrl: 'https://api.openai.com/v1',
  llmApiKey: '',
  llmModel: 'gpt-4o-mini',
  sttModel: ''
}

export const DEFAULT_SETTINGS: AppSettings = {
  displayMode: 'pet',
  petPreset: 'mochi',
  widgetPreset: 'pulse-pill',
  theme: 'dark',
  accent: 'iris',
  scale: 1,
  glassIntensity: 0.9,
  alwaysOnTop: true,
  soundEnabled: true,
  soundVolume: 0.65,
  launchAtLogin: false,
  powerSaveFps: true,
  dnd: {
    enabled: false,
    allowUrgent: true
  },
  gatewayHost: '0.0.0.0',
  gatewayPort: DEFAULT_GATEWAY_PORT,
  gatewayToken: '',
  gatewayAuthEnabled: false,
  globalShortcut: 'Alt+Shift+P',
  overlayLayoutVersion: OVERLAY_LAYOUT_VERSION,
  ai: DEFAULT_AI_CONFIG,
  pythonPath: '',
  scriptDefaultTimeoutSeconds: 60,
  deviceId: '',
  remoteChannels: []
}

export const ACCENT_TOKENS: Record<
  AccentPalette,
  {
    name: string
    primary: string
    secondary: string
    glow: string
    soft: string
  }
> = {
  iris: {
    name: '星耀紫蓝',
    primary: '#6366F1',
    secondary: '#38BDF8',
    glow: 'rgba(99, 102, 241, 0.42)',
    soft: 'rgba(99, 102, 241, 0.14)'
  },
  emerald: {
    name: '青瓷薄荷',
    primary: '#10B981',
    secondary: '#2DD4BF',
    glow: 'rgba(16, 185, 129, 0.4)',
    soft: 'rgba(16, 185, 129, 0.14)'
  },
  coral: {
    name: '珊瑚暖桃',
    primary: '#F43F5E',
    secondary: '#FB923C',
    glow: 'rgba(244, 63, 94, 0.4)',
    soft: 'rgba(244, 63, 94, 0.14)'
  },
  sky: {
    name: '晴空冰蓝',
    primary: '#0EA5E9',
    secondary: '#818CF8',
    glow: 'rgba(14, 165, 233, 0.42)',
    soft: 'rgba(14, 165, 233, 0.14)'
  },
  amber: {
    name: '琥珀暖金',
    primary: '#F59E0B',
    secondary: '#F97316',
    glow: 'rgba(245, 158, 11, 0.4)',
    soft: 'rgba(245, 158, 11, 0.14)'
  }
}

export const NOTE_CATEGORY_META: Record<
  NoteCategory,
  { label: string; color: string }
> = {
  daily: { label: '日常记录', color: '#38BDF8' },
  idea: { label: '灵感闪念', color: '#A78BFA' },
  meeting: { label: '会议纪要', color: '#F59E0B' },
  memo: { label: '重要备忘', color: '#FB7185' },
  link: { label: '收藏链接', color: '#10B981' }
}

export interface PetPresetMeta {
  id: Exclude<PetPresetId, 'custom' | 'blueprint'>
  name: string
  subtitle: string
  materialTag: string
  badgeColor: string
  description: string
}

export const PET_PRESETS: PetPresetMeta[] = [
  {
    id: 'mochi',
    name: 'Mochi 糯米机甲',
    subtitle: '陶瓷潮玩 · 表情屏萌宠',
    materialTag: '釉面陶瓷 + 镜面屏',
    badgeColor: '#6366F1',
    description: '圆润白瓷猫耳造型搭配灵动 LED 表情屏，随鼠标自然转动视线，收到消息时会轻盈弹跳并亮起情绪光环。'
  },
  {
    id: 'kumo',
    name: 'Kumo 云朵灵狐',
    subtitle: '盲盒微缩 · 温暖治愈系',
    materialTag: '细腻磨砂树脂 + 暖金饰件',
    badgeColor: '#FB923C',
    description: '柔和奶霜与浅杏色潮玩灵狐，配有蓬松云朵尾与浮空铃铛，专注时安静陪伴，紧急提醒时轻轻摇尾呼唤。'
  },
  {
    id: 'astra',
    name: 'Astra 星澄小灵',
    subtitle: '冰晶流光 · 悬浮星体灵',
    materialTag: '雾面晶透玻璃 + 鎏金星环',
    badgeColor: '#38BDF8',
    description: '通透冰蓝珠光材质搭配环绕轨道小星辰与迷你星冠，宛如 VisionOS 悬浮在桌面的未来艺术摆件。'
  }
]

export interface WidgetPresetMeta {
  id: WidgetPresetId
  name: string
  subtitle: string
  description: string
}

export const WIDGET_PRESETS: WidgetPresetMeta[] = [
  {
    id: 'pulse-pill',
    name: '灵动脉冲胶囊',
    subtitle: 'VisionOS 液态玻璃',
    description: '克制优雅的液态玻璃胶囊，实时显示在线心跳、待办数与未读强提醒，轻触即可展开交互。'
  },
  {
    id: 'zen-clock',
    name: '极简桌搭时钟',
    subtitle: '精致磨砂卡片',
    description: '桌面极简数字时钟与下一项待办倒计时卡片，日常是桌搭美学摆件，有消息瞬间化作交互面板。'
  },
  {
    id: 'ambient-orb',
    name: '流光微雕状态球',
    subtitle: '呼吸感微光晶体',
    description: '占地极小的液态渐变水晶球体，以柔和呼吸光晕传达系统静默、待办临近或紧急通知状态。'
  }
]

export const IPC_CHANNELS = {
  GET_STATE: 'deskpulse:get-state',
  STATE_UPDATED: 'deskpulse:state-updated',
  UPDATE_SETTINGS: 'deskpulse:update-settings',
  CREATE_NOTIFICATION: 'deskpulse:create-notification',
  RESPOND_NOTIFICATION: 'deskpulse:respond-notification',
  RETRY_CALLBACK: 'deskpulse:retry-callback',
  DELETE_NOTIFICATION: 'deskpulse:delete-notification',
  CLEAR_NOTIFICATIONS: 'deskpulse:clear-notifications',
  CREATE_TODO: 'deskpulse:create-todo',
  UPDATE_TODO: 'deskpulse:update-todo',
  DELETE_TODO: 'deskpulse:delete-todo',
  TRIGGER_TODO: 'deskpulse:trigger-todo',
  CANCEL_SCRIPT_RUN: 'deskpulse:cancel-script-run',
  CLEAR_SCRIPT_RUNS: 'deskpulse:clear-script-runs',
  DETECT_PYTHON: 'deskpulse:detect-python',
  PICK_PYTHON_FILE: 'deskpulse:pick-python-file',
  PICK_PYTHON_INTERPRETER: 'deskpulse:pick-python-interpreter',
  PICK_DIRECTORY: 'deskpulse:pick-directory',
  CREATE_NOTE: 'deskpulse:create-note',
  UPDATE_NOTE: 'deskpulse:update-note',
  DELETE_NOTE: 'deskpulse:delete-note',
  IMPORT_MODEL: 'deskpulse:import-model',
  IMPORT_MODEL_PATH: 'deskpulse:import-model-path',
  DELETE_MODEL: 'deskpulse:delete-model',
  READ_MODEL_BYTES: 'deskpulse:read-model-bytes',
  AI_PARSE_CAPTURE: 'deskpulse:ai-parse-capture',
  AI_COMMIT_PARSED: 'deskpulse:ai-commit-parsed',
  AI_TRANSCRIBE_AUDIO: 'deskpulse:ai-transcribe-audio',
  AI_TEST_LLM: 'deskpulse:ai-test-llm',
  AI_GENERATE_BLUEPRINT: 'deskpulse:ai-generate-blueprint',
  AI_SAVE_BLUEPRINT: 'deskpulse:ai-save-blueprint',
  AI_DELETE_BLUEPRINT: 'deskpulse:ai-delete-blueprint',
  CLEAR_CALLBACK_ECHOES: 'deskpulse:clear-callback-echoes',
  OPEN_DASHBOARD: 'deskpulse:open-dashboard',
  DASHBOARD_NAVIGATE: 'deskpulse:dashboard-navigate',
  OPEN_CAPTURE: 'deskpulse:open-capture',
  CLOSE_CAPTURE: 'deskpulse:close-capture',
  CAPTURE_SET_PINNED: 'deskpulse:capture-set-pinned',
  OVERLAY_SET_INTERACTIVE: 'deskpulse:overlay-set-interactive',
  BUBBLE_SET_INTERACTIVE: 'deskpulse:bubble-set-interactive',
  BUBBLE_RESIZE: 'deskpulse:bubble-resize',
  BUBBLE_SET_COLLAPSED: 'deskpulse:bubble-set-collapsed',
  OVERLAY_DRAG_START: 'deskpulse:overlay-drag-start',
  OVERLAY_DRAG_MOVE: 'deskpulse:overlay-drag-move',
  OVERLAY_DRAG_END: 'deskpulse:overlay-drag-end',
  WINDOW_MINIMIZE: 'deskpulse:window-minimize',
  WINDOW_MAXIMIZE: 'deskpulse:window-maximize',
  WINDOW_CLOSE: 'deskpulse:window-close',
  REGENERATE_TOKEN: 'deskpulse:regenerate-token',
  OPEN_DATA_DIR: 'deskpulse:open-data-dir',
  OPEN_EXTERNAL: 'deskpulse:open-external',
  TRIGGER_TEST_NOTIFICATION: 'deskpulse:trigger-test-notification',
  CHANNELS_RECONNECT: 'deskpulse:channels-reconnect',
  PET_CURSOR_GAZE: 'deskpulse:pet-cursor-gaze',
  CHECK_UPDATES: 'deskpulse:check-updates',
  EXPORT_BACKUP: 'deskpulse:export-backup',
  IMPORT_BACKUP: 'deskpulse:import-backup'
} as const
