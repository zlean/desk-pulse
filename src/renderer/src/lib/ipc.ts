import type {
  AiConfig,
  AiParsedItem,
  AiParseResult,
  AppSettings,
  AppStateSnapshot,
  AppUpdateInfo,
  CreateNoteInput,
  CreateNotificationInput,
  CreateTodoInput,
  CustomModelEntry,
  CustomPetBlueprint,
  DashboardTab,
  NoteItem,
  NotificationItem,
  PythonEnvInfo,
  RespondNotificationInput,
  TodoItem,
  TriggerTodoOptions,
  TriggerTodoResult,
  UpdateNoteInput,
  UpdateTodoInput
} from '@shared/types'
import { APP_VERSION, DEFAULT_SETTINGS } from '@shared/constants'

export interface DeskPulseBridge {
  getState: () => Promise<AppStateSnapshot>
  onStateUpdated: (listener: (snapshot: AppStateSnapshot) => void) => () => void
  onDashboardNavigate: (listener: (tab: DashboardTab) => void) => () => void
  onPetCursorGaze: (listener: (gaze: { x: number; y: number }) => void) => () => void
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppStateSnapshot>
  regenerateToken: () => Promise<AppStateSnapshot>
  createNotification: (input: CreateNotificationInput) => Promise<NotificationItem>
  respondNotification: (input: RespondNotificationInput) => Promise<NotificationItem | undefined>
  retryCallback: (id: string) => Promise<AppStateSnapshot>
  deleteNotification: (id: string) => Promise<AppStateSnapshot>
  clearNotifications: (onlyResolved?: boolean) => Promise<AppStateSnapshot>
  createTodo: (input: CreateTodoInput) => Promise<TodoItem>
  updateTodo: (input: UpdateTodoInput) => Promise<TodoItem | undefined>
  deleteTodo: (id: string) => Promise<boolean>
  triggerTodo: (id: string, options?: TriggerTodoOptions) => Promise<TriggerTodoResult>
  cancelScriptRun: (runId: string) => Promise<boolean>
  clearScriptRuns: (todoId?: string) => Promise<AppStateSnapshot>
  detectPython: (preferredPath?: string) => Promise<PythonEnvInfo>
  pickPythonFile: () => Promise<string | null>
  pickPythonInterpreter: () => Promise<string | null>
  pickDirectory: () => Promise<string | null>
  createNote: (input: CreateNoteInput) => Promise<NoteItem>
  updateNote: (input: UpdateNoteInput) => Promise<NoteItem | undefined>
  deleteNote: (id: string) => Promise<boolean>
  importModel: () => Promise<CustomModelEntry | null>
  importModelFile: (file: File) => Promise<CustomModelEntry>
  deleteModel: (id: string) => Promise<AppStateSnapshot>
  readModelBytes: (id: string) => Promise<Uint8Array | null>
  parseCapture: (text: string, hint?: 'auto' | 'todo' | 'note') => Promise<AiParseResult>
  commitParsedItems: (items: AiParsedItem[]) => Promise<{ todosCreated: number; notesCreated: number }>
  transcribeAudio: (
    bytes: Uint8Array,
    mimeType?: string
  ) => Promise<{ ok: boolean; text?: string; error?: string }>
  testLlmConnection: (override?: Partial<AiConfig>) => Promise<{
    ok: boolean
    latencyMs?: number
    model?: string
    reply?: string
    error?: string
  }>
  generatePetBlueprint: (prompt: string) => Promise<{
    blueprint: CustomPetBlueprint
    engine: 'llm' | 'offline'
    warning?: string
  }>
  savePetBlueprint: (blueprint: CustomPetBlueprint, activate?: boolean) => Promise<CustomPetBlueprint>
  deletePetBlueprint: (id: string) => Promise<AppStateSnapshot>
  clearCallbackEchoes: () => Promise<AppStateSnapshot>
  openDashboard: (tab?: DashboardTab) => Promise<void>
  openCapture: () => Promise<void>
  closeCapture: () => Promise<void>
  setCapturePinned: (pinned: boolean) => void
  openDataDir: () => Promise<void>
  openExternal: (url: string) => Promise<boolean>
  triggerTestNotification: () => Promise<void>
  reconnectChannels: (channelId?: string) => Promise<AppStateSnapshot>
  checkUpdates: () => Promise<AppUpdateInfo>
  exportBackup: () => Promise<{ ok: boolean; filePath?: string; error?: string }>
  importBackup: () => Promise<{ ok: boolean; error?: string; summary?: string }>
  setOverlayInteractive: (interactive: boolean) => void
  setBubbleInteractive: (interactive: boolean) => void
  resizeBubble: (width: number, height: number) => void
  setBubbleCollapsed: (collapsed: boolean) => void
  startOverlayDrag: () => void
  moveOverlayDrag: () => void
  endOverlayDrag: () => void
  minimizeWindow: () => void
  maximizeWindow: () => void
  closeWindow: () => void
}

declare global {
  interface Window {
    deskpulse?: DeskPulseBridge
  }
}

const fallbackState: AppStateSnapshot = {
  settings: DEFAULT_SETTINGS,
  notifications: [],
  todos: [],
  notes: [],
  scriptRuns: [],
  customModels: [],
  customBlueprints: [],
  callbackEchoes: [],
  gateway: { running: false, host: '0.0.0.0', port: 47890, baseUrl: 'http://127.0.0.1:47890', lanUrls: [] },
  remoteChannelStatuses: [],
  quadrant: { horizontal: 'right', vertical: 'bottom' },
  bubbleCollapsed: false,
  bubblePlacement: 'above',
  mcpServerPath: 'mcp/server.mjs',
  platform: 'web',
  dataDir: '',
  version: APP_VERSION
}

export function getBridge(): DeskPulseBridge {
  if (window.deskpulse) return window.deskpulse

  return {
    getState: async () => fallbackState,
    onStateUpdated: () => () => undefined,
    onDashboardNavigate: () => () => undefined,
    onPetCursorGaze: () => () => undefined,
    updateSettings: async (patch) => {
      fallbackState.settings = { ...fallbackState.settings, ...patch }
      return fallbackState
    },
    regenerateToken: async () => fallbackState,
    createNotification: async (input) => ({
      id: crypto.randomUUID(),
      source: input.source ?? 'Preview',
      title: input.title,
      message: input.message,
      links: input.links,
      urgency: input.urgency ?? 'normal',
      interaction: { type: 'confirm', actions: [{ id: 'ack', label: '知道了', style: 'primary' }] },
      waitMode: 'async',
      status: 'pending',
      createdAt: new Date().toISOString(),
      callbackDelivery: { status: 'none', attempts: 0 }
    }),
    respondNotification: async () => undefined,
    retryCallback: async () => fallbackState,
    deleteNotification: async () => fallbackState,
    clearNotifications: async () => fallbackState,
    createTodo: async (input) => ({
      id: crypto.randomUUID(),
      title: input.title,
      priority: input.priority ?? 'medium',
      repeat: input.repeat ?? 'none',
      completed: false,
      tags: input.tags ?? [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }),
    updateTodo: async () => undefined,
    deleteTodo: async () => true,
    triggerTodo: async (todoId) => ({ ok: false, todoId, error: 'Browser preview mode' }),
    cancelScriptRun: async () => false,
    clearScriptRuns: async () => fallbackState,
    detectPython: async () => ({ available: false, error: 'Browser preview mode' }),
    pickPythonFile: async () => null,
    pickPythonInterpreter: async () => null,
    pickDirectory: async () => null,
    createNote: async (input) => ({
      id: crypto.randomUUID(),
      title: input.title,
      content: input.content,
      category: input.category ?? 'daily',
      tags: input.tags ?? [],
      pinned: Boolean(input.pinned),
      source: input.source ?? 'manual',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }),
    updateNote: async () => undefined,
    deleteNote: async () => true,
    importModel: async () => null,
    importModelFile: async () => {
      throw new Error('Browser preview mode')
    },
    deleteModel: async () => fallbackState,
    readModelBytes: async () => null,
    parseCapture: async (text) => ({
      engine: 'offline',
      summary: '预览模式',
      items: [{ kind: 'note', title: text, content: text, category: 'daily', tags: [] }]
    }),
    commitParsedItems: async () => ({ todosCreated: 0, notesCreated: 0 }),
    transcribeAudio: async () => ({ ok: false, error: 'Browser preview mode' }),
    testLlmConnection: async () => ({ ok: false, error: 'Browser preview mode' }),
    generatePetBlueprint: async (prompt) => ({
      engine: 'offline',
      blueprint: {
        id: crypto.randomUUID(),
        name: '预览潮玩',
        tagline: '釉面陶瓷 · 定制',
        prompt,
        archetype: 'bot',
        ears: 'cat',
        accessory: 'halo',
        material: 'ceramic',
        eyeStyle: 'led',
        orbitCharm: 'stars',
        primaryColor: '#E0E7FF',
        secondaryColor: '#C7D2FE',
        accentGlowColor: '#6366F1',
        blushColor: '#FDA4AF',
        createdAt: new Date().toISOString()
      }
    }),
    savePetBlueprint: async (bp) => bp,
    deletePetBlueprint: async () => fallbackState,
    clearCallbackEchoes: async () => fallbackState,
    openDashboard: async () => undefined,
    openCapture: async () => undefined,
    closeCapture: async () => undefined,
    setCapturePinned: () => undefined,
    openDataDir: async () => undefined,
    openExternal: async (url) => {
      window.open(url, '_blank', 'noopener,noreferrer')
      return true
    },
    triggerTestNotification: async () => undefined,
    reconnectChannels: async () => fallbackState,
    checkUpdates: async () => ({ currentVersion: APP_VERSION, hasUpdate: false }),
    exportBackup: async () => ({ ok: false, error: 'Browser preview mode' }),
    importBackup: async () => ({ ok: false, error: 'Browser preview mode' }),
    setOverlayInteractive: () => undefined,
    setBubbleInteractive: () => undefined,
    resizeBubble: () => undefined,
    setBubbleCollapsed: () => undefined,
    startOverlayDrag: () => undefined,
    moveOverlayDrag: () => undefined,
    endOverlayDrag: () => undefined,
    minimizeWindow: () => undefined,
    maximizeWindow: () => undefined,
    closeWindow: () => undefined
  }
}
