export type DisplayMode = 'pet' | 'widget' | 'ghost'
export type PetPresetId = 'mochi' | 'kumo' | 'astra' | 'custom' | 'blueprint'
export type WidgetPresetId = 'pulse-pill' | 'zen-clock' | 'ambient-orb'
export type ThemeMode = 'system' | 'light' | 'dark'
export type AccentPalette = 'iris' | 'emerald' | 'coral' | 'sky' | 'amber'

export type NotificationUrgency = 'normal' | 'high' | 'urgent'
export type InteractionType =
  | 'info'
  | 'confirm'
  | 'single_select'
  | 'multi_select'
  | 'text_input'
  | 'actions_with_input'

export type ActionStyle = 'primary' | 'secondary' | 'danger' | 'success'

export interface NotificationAction {
  id: string
  label: string
  style?: ActionStyle
  shortcut?: string
}

export interface NotificationInteraction {
  type: InteractionType
  actions?: NotificationAction[]
  inputPlaceholder?: string
  inputRequired?: boolean
  defaultText?: string
  submitLabel?: string
}

export interface CallbackConfig {
  url: string
  method?: 'POST' | 'PUT' | 'PATCH'
  headers?: Record<string, string>
  secret?: string
  metadata?: Record<string, unknown>
}

export interface CallbackDelivery {
  status: 'none' | 'pending' | 'delivered' | 'failed'
  attempts: number
  lastStatusCode?: number
  lastError?: string
  lastAttemptAt?: string
  deliveredAt?: string
  responsePreview?: string
}

export interface NotificationResponsePayload {
  outcome: 'responded' | 'dismissed' | 'timeout' | 'cancelled' | 'snoozed'
  actionId?: string
  selectedIds?: string[]
  text?: string
  snoozeMinutes?: number
  respondedAt: string
}

export interface NotificationLink {
  label?: string
  url: string
}

export interface NotificationItem {
  id: string
  source: string
  title: string
  message: string
  links?: NotificationLink[]
  urgency: NotificationUrgency
  interaction: NotificationInteraction
  callback?: CallbackConfig
  metadata?: Record<string, unknown>
  todoId?: string
  scriptRunId?: string
  waitMode: 'async' | 'sync'
  status: 'pending' | 'responded' | 'dismissed' | 'timeout' | 'cancelled'
  createdAt: string
  expiresAt?: string
  snoozeUntil?: string
  response?: NotificationResponsePayload
  callbackDelivery: CallbackDelivery
}

export interface CreateNotificationInput {
  source?: string
  title: string
  message: string
  links?: NotificationLink[]
  urgency?: NotificationUrgency
  interaction?: Partial<NotificationInteraction>
  callback?: CallbackConfig
  metadata?: Record<string, unknown>
  todoId?: string
  scriptRunId?: string
  waitForResponse?: boolean
  timeoutSeconds?: number
}

export interface RespondNotificationInput {
  id: string
  outcome: 'responded' | 'dismissed' | 'snoozed'
  actionId?: string
  selectedIds?: string[]
  text?: string
  snoozeMinutes?: number
}

export type TodoPriority = 'low' | 'medium' | 'high'
export type TodoRepeat =
  | 'none'
  | 'hourly'
  | 'daily'
  | 'weekdays'
  | 'weekly'
  | 'interval'
  | 'cron'

export type PythonScriptMode = 'file' | 'inline'
export type ScriptTriggerMode = 'notify_and_run' | 'run_then_notify' | 'script_only'
export type ScriptRunStatus = 'running' | 'success' | 'failed' | 'timeout' | 'cancelled'
export type ScriptRunTriggerSource = 'schedule' | 'manual' | 'retry' | 'api'

export interface TodoScriptConfig {
  enabled: boolean
  mode: PythonScriptMode
  scriptPath?: string
  inlineCode?: string
  args?: string
  cwd?: string
  pythonPath?: string
  env?: Record<string, string>
  timeoutSeconds?: number
  triggerMode: ScriptTriggerMode
  notifyOnFailure?: boolean
  notifyOnComplete?: boolean
}

export interface ScriptRunRecord {
  id: string
  todoId: string
  todoTitle: string
  triggerSource: ScriptRunTriggerSource
  triggerMode: ScriptTriggerMode
  mode: PythonScriptMode
  scriptLabel: string
  pythonCommand: string
  status: ScriptRunStatus
  startedAt: string
  finishedAt?: string
  durationMs?: number
  exitCode?: number | null
  signal?: string | null
  stdout: string
  stderr: string
  error?: string
}

export interface PythonEnvInfo {
  available: boolean
  command?: string
  resolvedPath?: string
  version?: string
  error?: string
}

export interface TodoItem {
  id: string
  title: string
  notes?: string
  dueAt?: string
  remindAt?: string
  priority: TodoPriority
  repeat: TodoRepeat
  repeatIntervalMinutes?: number
  cronExpression?: string
  paused?: boolean
  completed: boolean
  completedAt?: string
  remindedAt?: string
  lastTriggeredAt?: string
  script?: TodoScriptConfig
  tags: string[]
  createdAt: string
  updatedAt: string
}

export interface CreateTodoInput {
  title: string
  notes?: string
  dueAt?: string
  remindAt?: string
  priority?: TodoPriority
  repeat?: TodoRepeat
  repeatIntervalMinutes?: number
  cronExpression?: string
  paused?: boolean
  script?: TodoScriptConfig
  tags?: string[]
}

export interface UpdateTodoInput {
  id: string
  title?: string
  notes?: string
  dueAt?: string | null
  remindAt?: string | null
  priority?: TodoPriority
  repeat?: TodoRepeat
  repeatIntervalMinutes?: number | null
  cronExpression?: string | null
  paused?: boolean
  completed?: boolean
  script?: TodoScriptConfig | null
  tags?: string[]
}

export interface TriggerTodoOptions {
  mode?: 'full' | 'script_only'
  triggerSource?: ScriptRunTriggerSource
  wait?: boolean
}

export interface TriggerTodoResult {
  ok: boolean
  todoId: string
  notificationId?: string
  scriptRun?: ScriptRunRecord
  error?: string
}

export type NoteCategory = 'daily' | 'idea' | 'meeting' | 'memo' | 'link'

export interface NoteItem {
  id: string
  title?: string
  content: string
  category: NoteCategory
  tags: string[]
  pinned: boolean
  source: 'manual' | 'ai' | 'api'
  createdAt: string
  updatedAt: string
}

export interface CreateNoteInput {
  title?: string
  content: string
  category?: NoteCategory
  tags?: string[]
  pinned?: boolean
  source?: NoteItem['source']
}

export interface UpdateNoteInput {
  id: string
  title?: string
  content?: string
  category?: NoteCategory
  tags?: string[]
  pinned?: boolean
}

export interface CustomModelEntry {
  id: string
  name: string
  filePath: string
  fileName: string
  addedAt: string
}

export type BlueprintArchetype = 'bot' | 'critter' | 'spirit' | 'bear' | 'bunny' | 'dragon'
export type BlueprintEars = 'cat' | 'bunny' | 'bear' | 'fox' | 'horns' | 'antenna' | 'none'
export type BlueprintAccessory = 'halo' | 'crown' | 'sprout' | 'headphones' | 'star' | 'visor' | 'none'
export type BlueprintMaterial = 'ceramic' | 'matte_vinyl' | 'frosted_glass' | 'metallic' | 'iridescent'
export type BlueprintEyeStyle = 'led' | 'bead' | 'starry' | 'happy'
export type BlueprintOrbitCharm = 'stars' | 'rings' | 'orbs' | 'none'

export interface CustomPetBlueprint {
  id: string
  name: string
  tagline: string
  prompt: string
  archetype: BlueprintArchetype
  ears: BlueprintEars
  accessory: BlueprintAccessory
  material: BlueprintMaterial
  eyeStyle: BlueprintEyeStyle
  orbitCharm: BlueprintOrbitCharm
  primaryColor: string
  secondaryColor: string
  accentGlowColor: string
  blushColor: string
  createdAt: string
}

export interface AiConfig {
  llmBaseUrl: string
  llmApiKey: string
  llmModel: string
  sttModel: string
}

export interface AiParsedItem {
  kind: 'todo' | 'note'
  title: string
  content?: string
  remindAt?: string
  priority?: TodoPriority
  repeat?: TodoRepeat
  repeatIntervalMinutes?: number
  cronExpression?: string
  category?: NoteCategory
  tags?: string[]
}

export interface AiParseResult {
  engine: 'llm' | 'offline'
  summary: string
  items: AiParsedItem[]
  warning?: string
}

export interface CallbackEchoRecord {
  id: string
  receivedAt: string
  method: string
  path: string
  headers: Record<string, string>
  body: unknown
}

export interface OverlayPosition {
  x: number
  y: number
}

export interface OverlayQuadrant {
  horizontal: 'left' | 'right'
  vertical: 'top' | 'bottom'
}

export interface RemoteChannelConfig {
  id: string
  name: string
  enabled: boolean
  streamUrl: string
  subscriber?: string
  topics: string[]
  authToken?: string
  headers?: Record<string, string>
}

export interface RemoteChannelStatus {
  id: string
  name: string
  enabled: boolean
  state: 'disabled' | 'connecting' | 'connected' | 'reconnecting' | 'error'
  streamUrl: string
  observedIp?: string
  lastEventId: number
  lastConnectedAt?: string
  lastError?: string
}

export interface DndConfig {
  enabled: boolean
  until?: string
  allowUrgent?: boolean
}

export interface AppUpdateInfo {
  currentVersion: string
  latestVersion?: string
  hasUpdate: boolean
  releaseUrl?: string
  releaseNotes?: string
  publishedAt?: string
  error?: string
}

export interface AppSettings {
  displayMode: DisplayMode
  petPreset: PetPresetId
  customModelId?: string
  customBlueprintId?: string
  widgetPreset: WidgetPresetId
  theme: ThemeMode
  accent: AccentPalette
  scale: number
  glassIntensity: number
  alwaysOnTop: boolean
  soundEnabled: boolean
  soundVolume: number
  launchAtLogin: boolean
  powerSaveFps: boolean
  dnd?: DndConfig
  gatewayHost: '0.0.0.0' | '127.0.0.1'
  gatewayPort: number
  gatewayToken: string
  gatewayAuthEnabled: boolean
  globalShortcut: string
  overlayPosition?: OverlayPosition
  overlayLayoutVersion?: number
  ai: AiConfig
  pythonPath?: string
  scriptDefaultTimeoutSeconds?: number
  deviceId: string
  remoteChannels: RemoteChannelConfig[]
}

export interface GatewayStatus {
  running: boolean
  host: string
  port: number
  baseUrl: string
  lanUrls: string[]
  error?: string
}

export interface AppStateSnapshot {
  settings: AppSettings
  notifications: NotificationItem[]
  todos: TodoItem[]
  notes: NoteItem[]
  scriptRuns: ScriptRunRecord[]
  customModels: CustomModelEntry[]
  customBlueprints: CustomPetBlueprint[]
  callbackEchoes: CallbackEchoRecord[]
  gateway: GatewayStatus
  remoteChannelStatuses: RemoteChannelStatus[]
  quadrant: OverlayQuadrant
  bubbleCollapsed: boolean
  bubblePlacement: 'above' | 'below' | 'left' | 'right'
  shortcutError?: string
  mcpServerPath: string
  cliPath?: string
  platform: string
  dataDir: string
  version: string
}

export type DashboardTab =
  | 'notifications'
  | 'todos'
  | 'notes'
  | 'appearance'
  | 'integrations'
  | 'settings'
