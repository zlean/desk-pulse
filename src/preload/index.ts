import { contextBridge, ipcRenderer, webUtils } from 'electron'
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
import { IPC_CHANNELS } from '@shared/constants'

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

const api: DeskPulseBridge = {
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.GET_STATE),
  onStateUpdated: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: AppStateSnapshot) =>
      listener(snapshot)
    ipcRenderer.on(IPC_CHANNELS.STATE_UPDATED, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.STATE_UPDATED, handler)
  },
  onDashboardNavigate: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, tab: DashboardTab) => listener(tab)
    ipcRenderer.on(IPC_CHANNELS.DASHBOARD_NAVIGATE, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.DASHBOARD_NAVIGATE, handler)
  },
  onPetCursorGaze: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, gaze: { x: number; y: number }) =>
      listener(gaze)
    ipcRenderer.on(IPC_CHANNELS.PET_CURSOR_GAZE, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PET_CURSOR_GAZE, handler)
  },
  updateSettings: (patch) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_SETTINGS, patch),
  regenerateToken: () => ipcRenderer.invoke(IPC_CHANNELS.REGENERATE_TOKEN),
  createNotification: (input) => ipcRenderer.invoke(IPC_CHANNELS.CREATE_NOTIFICATION, input),
  respondNotification: (input) => ipcRenderer.invoke(IPC_CHANNELS.RESPOND_NOTIFICATION, input),
  retryCallback: (id) => ipcRenderer.invoke(IPC_CHANNELS.RETRY_CALLBACK, id),
  deleteNotification: (id) => ipcRenderer.invoke(IPC_CHANNELS.DELETE_NOTIFICATION, id),
  clearNotifications: (onlyResolved = false) =>
    ipcRenderer.invoke(IPC_CHANNELS.CLEAR_NOTIFICATIONS, onlyResolved),
  createTodo: (input) => ipcRenderer.invoke(IPC_CHANNELS.CREATE_TODO, input),
  updateTodo: (input) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_TODO, input),
  deleteTodo: (id) => ipcRenderer.invoke(IPC_CHANNELS.DELETE_TODO, id),
  triggerTodo: (id, options) => ipcRenderer.invoke(IPC_CHANNELS.TRIGGER_TODO, { id, options }),
  cancelScriptRun: (runId) => ipcRenderer.invoke(IPC_CHANNELS.CANCEL_SCRIPT_RUN, runId),
  clearScriptRuns: (todoId) => ipcRenderer.invoke(IPC_CHANNELS.CLEAR_SCRIPT_RUNS, todoId),
  detectPython: (preferredPath) => ipcRenderer.invoke(IPC_CHANNELS.DETECT_PYTHON, preferredPath),
  pickPythonFile: () => ipcRenderer.invoke(IPC_CHANNELS.PICK_PYTHON_FILE),
  pickPythonInterpreter: () => ipcRenderer.invoke(IPC_CHANNELS.PICK_PYTHON_INTERPRETER),
  pickDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.PICK_DIRECTORY),
  createNote: (input) => ipcRenderer.invoke(IPC_CHANNELS.CREATE_NOTE, input),
  updateNote: (input) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_NOTE, input),
  deleteNote: (id) => ipcRenderer.invoke(IPC_CHANNELS.DELETE_NOTE, id),
  importModel: () => ipcRenderer.invoke(IPC_CHANNELS.IMPORT_MODEL),
  importModelFile: (file: File) => {
    const filePath = webUtils.getPathForFile(file)
    if (!filePath) return Promise.reject(new Error('无法读取拖拽文件路径，请点击按钮选择 .glb 文件'))
    return ipcRenderer.invoke(IPC_CHANNELS.IMPORT_MODEL_PATH, filePath)
  },
  deleteModel: (id) => ipcRenderer.invoke(IPC_CHANNELS.DELETE_MODEL, id),
  readModelBytes: (id) => ipcRenderer.invoke(IPC_CHANNELS.READ_MODEL_BYTES, id),
  parseCapture: (text, hint) => ipcRenderer.invoke(IPC_CHANNELS.AI_PARSE_CAPTURE, { text, hint }),
  commitParsedItems: (items) => ipcRenderer.invoke(IPC_CHANNELS.AI_COMMIT_PARSED, items),
  transcribeAudio: (bytes, mimeType) =>
    ipcRenderer.invoke(IPC_CHANNELS.AI_TRANSCRIBE_AUDIO, { bytes, mimeType }),
  testLlmConnection: (override) => ipcRenderer.invoke(IPC_CHANNELS.AI_TEST_LLM, override),
  generatePetBlueprint: (prompt) => ipcRenderer.invoke(IPC_CHANNELS.AI_GENERATE_BLUEPRINT, prompt),
  savePetBlueprint: (blueprint, activate = true) =>
    ipcRenderer.invoke(IPC_CHANNELS.AI_SAVE_BLUEPRINT, { blueprint, activate }),
  deletePetBlueprint: (id) => ipcRenderer.invoke(IPC_CHANNELS.AI_DELETE_BLUEPRINT, id),
  clearCallbackEchoes: () => ipcRenderer.invoke(IPC_CHANNELS.CLEAR_CALLBACK_ECHOES),
  openDashboard: (tab) => ipcRenderer.invoke(IPC_CHANNELS.OPEN_DASHBOARD, tab),
  openCapture: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_CAPTURE),
  closeCapture: () => ipcRenderer.invoke(IPC_CHANNELS.CLOSE_CAPTURE),
  setCapturePinned: (pinned) => ipcRenderer.send(IPC_CHANNELS.CAPTURE_SET_PINNED, pinned),
  openDataDir: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_DATA_DIR),
  openExternal: (url) => ipcRenderer.invoke(IPC_CHANNELS.OPEN_EXTERNAL, url),
  triggerTestNotification: () => ipcRenderer.invoke(IPC_CHANNELS.TRIGGER_TEST_NOTIFICATION),
  reconnectChannels: (channelId) => ipcRenderer.invoke(IPC_CHANNELS.CHANNELS_RECONNECT, channelId),
  checkUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.CHECK_UPDATES),
  exportBackup: () => ipcRenderer.invoke(IPC_CHANNELS.EXPORT_BACKUP),
  importBackup: () => ipcRenderer.invoke(IPC_CHANNELS.IMPORT_BACKUP),
  setOverlayInteractive: (interactive) =>
    ipcRenderer.send(IPC_CHANNELS.OVERLAY_SET_INTERACTIVE, interactive),
  setBubbleInteractive: (interactive) =>
    ipcRenderer.send(IPC_CHANNELS.BUBBLE_SET_INTERACTIVE, interactive),
  resizeBubble: (width, height) =>
    ipcRenderer.send(IPC_CHANNELS.BUBBLE_RESIZE, { width, height }),
  setBubbleCollapsed: (collapsed) =>
    ipcRenderer.send(IPC_CHANNELS.BUBBLE_SET_COLLAPSED, collapsed),
  startOverlayDrag: () => ipcRenderer.send(IPC_CHANNELS.OVERLAY_DRAG_START),
  moveOverlayDrag: () => ipcRenderer.send(IPC_CHANNELS.OVERLAY_DRAG_MOVE),
  endOverlayDrag: () => ipcRenderer.send(IPC_CHANNELS.OVERLAY_DRAG_END),
  minimizeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_MINIMIZE),
  maximizeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_MAXIMIZE),
  closeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_CLOSE)
}

contextBridge.exposeInMainWorld('deskpulse', api)
