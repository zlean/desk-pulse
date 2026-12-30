import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BellRing,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flag,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Save,
  Search,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
  XCircle
} from 'lucide-react'
import type {
  AppStateSnapshot,
  ScriptRunRecord,
  TodoItem,
  TodoPriority,
  TodoRepeat
} from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import {
  computeNextCronDate,
  formatRepeatSummary,
  parseCronExpression
} from '@shared/schedule'
import { getBridge } from '@renderer/lib/ipc'
import {
  formatCountdown,
  formatRelativeTime,
  formatScheduleTime,
  parseQuickTodoInput,
  toDatetimeLocalValue
} from '@renderer/lib/time'
import { RichMessage } from '@renderer/components/common/RichMessage'
import { VoiceInputButton } from '@renderer/components/common/VoiceInputButton'
import {
  createEmptyScriptDraft,
  draftToScriptConfig,
  scriptConfigToDraft,
  TodoScriptEditor,
  TRIGGER_MODE_META,
  validateScriptDraft,
  type TodoScriptDraft
} from './TodoScriptEditor'

interface TodosViewProps {
  snapshot: AppStateSnapshot
}

type TodoFilter = 'active' | 'scheduled' | 'script' | 'high' | 'completed'

const PRIORITY_META: Record<TodoPriority, { label: string; color: string }> = {
  high: { label: '高优先级', color: '#FB7185' },
  medium: { label: '普通', color: '#38BDF8' },
  low: { label: '低', color: '#94A3B8' }
}

const REPEAT_OPTIONS: Array<{ value: TodoRepeat; label: string }> = [
  { value: 'none', label: '不重复' },
  { value: 'hourly', label: '每小时' },
  { value: 'daily', label: '每天' },
  { value: 'weekdays', label: '工作日 (周一至周五)' },
  { value: 'weekly', label: '每周' },
  { value: 'interval', label: '固定间隔 (分钟)' },
  { value: 'cron', label: 'Cron 表达式' }
]

const CRON_PRESETS = [
  { label: '工作日 09:00', expr: '0 9 * * 1-5' },
  { label: '每天 18:00', expr: '0 18 * * *' },
  { label: '每 30 分钟', expr: '*/30 * * * *' },
  { label: '每小时整点', expr: '0 * * * *' }
]

const TRIGGER_SOURCE_LABELS: Record<ScriptRunRecord['triggerSource'], string> = {
  schedule: '定时触发',
  manual: '手动运行',
  retry: '气泡重试',
  api: 'API/CLI'
}

function formatRunDuration(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`
}

function getScriptShortName(todo: TodoItem): string {
  if (!todo.script?.enabled) return ''
  if (todo.script.mode === 'inline') return '内联代码'
  const raw = todo.script.scriptPath?.trim() || ''
  if (!raw) return '未指定脚本'
  const parts = raw.split(/[\\/]/)
  return parts[parts.length - 1] || raw
}

interface EditDraft {
  id: string
  title: string
  notes: string
  tagsInput: string
  manualDue: string
  priority: TodoPriority
  repeat: TodoRepeat
  intervalMinutes: string
  cronExpression: string
  script: TodoScriptDraft
}

function parseTagsInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，\s]+/)
        .map((s) => s.replace(/^#/, '').trim())
        .filter(Boolean)
    )
  )
}

export const TodosView: React.FC<TodosViewProps> = ({ snapshot }) => {
  const defaultTimeout = snapshot.settings.scriptDefaultTimeoutSeconds ?? 60

  const [quickText, setQuickText] = useState('')
  const [notes, setNotes] = useState('')
  const [tagsInput, setTagsInput] = useState('')
  const [manualDue, setManualDue] = useState('')
  const [priority, setPriority] = useState<TodoPriority>('medium')
  const [repeat, setRepeat] = useState<TodoRepeat>('none')
  const [intervalMinutes, setIntervalMinutes] = useState('30')
  const [cronExpression, setCronExpression] = useState('0 9 * * 1-5')
  const [scriptDraft, setScriptDraft] = useState<TodoScriptDraft>(() =>
    createEmptyScriptDraft(defaultTimeout)
  )
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [filter, setFilter] = useState<TodoFilter>('active')
  const [search, setSearch] = useState('')
  const [aiParsing, setAiParsing] = useState(false)
  const [aiNotice, setAiNotice] = useState<string | null>(null)
  const [actionToast, setActionToast] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [confirmClearCompleted, setConfirmClearCompleted] = useState(false)
  const [, setClockTick] = useState(0)

  const [expandedLogsIds, setExpandedLogsIds] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<EditDraft | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
  const [copiedRunId, setCopiedRunId] = useState<string | null>(null)

  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[snapshot.settings.accent] ?? ACCENT_TOKENS.iris

  // Keep relative countdown badges fresh every 30s without waiting for IPC state changes
  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((n) => n + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  // Auto-dismiss transient feedback toast
  useEffect(() => {
    if (!actionToast) return
    const timer = window.setTimeout(() => setActionToast(null), 3500)
    return () => window.clearTimeout(timer)
  }, [actionToast])

  useEffect(() => {
    if (!confirmDeleteId) return
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 4000)
    return () => window.clearTimeout(timer)
  }, [confirmDeleteId])

  useEffect(() => {
    if (!confirmClearCompleted) return
    const timer = window.setTimeout(() => setConfirmClearCompleted(false), 4000)
    return () => window.clearTimeout(timer)
  }, [confirmClearCompleted])

  const runsByTodo = useMemo(() => {
    const map = new Map<string, ScriptRunRecord[]>()
    for (const run of snapshot.scriptRuns ?? []) {
      const list = map.get(run.todoId)
      if (list) list.push(run)
      else map.set(run.todoId, [run])
    }
    return map
  }, [snapshot.scriptRuns])

  const parsedPreview = useMemo(() => {
    if (!quickText.trim()) return null
    return parseQuickTodoInput(quickText)
  }, [quickText])

  const cronValidation = useMemo(() => {
    if (repeat !== 'cron') return null
    const parsed = parseCronExpression(cronExpression)
    if (!parsed.valid) return { valid: false, error: parsed.error }
    const nextIso = computeNextCronDate(cronExpression)
    return { valid: true, nextIso }
  }, [repeat, cronExpression])

  const editCronValidation = useMemo(() => {
    if (!editing || editing.repeat !== 'cron') return null
    const parsed = parseCronExpression(editing.cronExpression)
    if (!parsed.valid) return { valid: false, error: parsed.error }
    const nextIso = computeNextCronDate(editing.cronExpression)
    return { valid: true, nextIso }
  }, [editing])

  const handleCreate = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!quickText.trim()) return
    setFormError(null)

    const scriptErr = validateScriptDraft(scriptDraft)
    if (scriptErr) {
      setFormError(scriptErr)
      setShowAdvanced(true)
      return
    }

    if (repeat === 'cron') {
      const parsedCron = parseCronExpression(cronExpression)
      if (!parsedCron.valid) {
        setFormError(parsedCron.error || 'Cron 表达式无效')
        setShowAdvanced(true)
        return
      }
    }

    const parsed = parseQuickTodoInput(quickText)
    const dueIso =
      repeat === 'cron'
        ? manualDue
          ? new Date(manualDue).toISOString()
          : computeNextCronDate(cronExpression)
        : manualDue
          ? new Date(manualDue).toISOString()
          : parsed.dueAt

    const intervalNum = Number.parseInt(intervalMinutes.trim(), 10)

    await bridge.createTodo({
      title: parsed.title,
      notes: notes.trim() || undefined,
      dueAt: dueIso,
      remindAt: dueIso,
      priority: parsed.priority ?? priority,
      repeat,
      repeatIntervalMinutes:
        repeat === 'interval' && Number.isFinite(intervalNum) ? intervalNum : undefined,
      cronExpression: repeat === 'cron' ? cronExpression.trim() : undefined,
      script: draftToScriptConfig(scriptDraft),
      tags: parseTagsInput(tagsInput)
    })

    setQuickText('')
    setNotes('')
    setTagsInput('')
    setManualDue('')
    setRepeat('none')
    setIntervalMinutes('30')
    setPriority('medium')
    setScriptDraft(createEmptyScriptDraft(defaultTimeout))
    setAiNotice(null)
    setFormError(null)
  }

  const handleAiSmartAdd = async (overrideText?: string): Promise<void> => {
    const raw = (overrideText ?? quickText).trim()
    if (!raw || aiParsing) return
    setFormError(null)
    const scriptErr = validateScriptDraft(scriptDraft)
    if (scriptErr) {
      setFormError(scriptErr)
      setShowAdvanced(true)
      return
    }
    setAiParsing(true)
    setAiNotice(null)
    try {
      const parsed = await bridge.parseCapture(raw, 'todo')
      if (parsed.items.length === 0) {
        setAiNotice('未识别到待办内容')
        return
      }
      const manualDueIso = manualDue ? new Date(manualDue).toISOString() : undefined
      const fallbackIntervalNum = Number.parseInt(intervalMinutes.trim(), 10)
      const manualTags = parseTagsInput(tagsInput)
      const mergedItems = parsed.items.map((it) => {
        if (it.kind !== 'todo') return it
        const aiHasRepeat = Boolean(it.repeat && it.repeat !== 'none')
        const effectiveRepeat = aiHasRepeat ? it.repeat! : repeat
        return {
          ...it,
          remindAt: it.remindAt || manualDueIso,
          priority: it.priority !== 'medium' ? it.priority : priority,
          repeat: effectiveRepeat,
          repeatIntervalMinutes:
            effectiveRepeat === 'interval'
              ? it.repeatIntervalMinutes ??
                (Number.isFinite(fallbackIntervalNum) ? fallbackIntervalNum : 30)
              : undefined,
          cronExpression:
            effectiveRepeat === 'cron'
              ? it.cronExpression ?? (cronExpression.trim() || undefined)
              : undefined,
          content: it.content || notes.trim() || undefined,
          tags: Array.from(new Set([...(it.tags ?? []), ...manualTags]))
        }
      })

      let todosCreated = 0
      let notesCreated = 0
      const attachedScript = draftToScriptConfig(scriptDraft)
      if (attachedScript) {
        // Attach the enabled Python script draft to the first parsed todo
        let scriptAttached = false
        for (const it of mergedItems) {
          if (it.kind === 'todo') {
            await bridge.createTodo({
              title: it.title,
              notes: it.content,
              dueAt: it.remindAt,
              remindAt: it.remindAt,
              priority: it.priority ?? 'medium',
              repeat: it.repeat ?? 'none',
              repeatIntervalMinutes: it.repeatIntervalMinutes,
              cronExpression: it.cronExpression,
              tags: it.tags,
              script: !scriptAttached ? attachedScript : undefined
            })
            scriptAttached = true
            todosCreated += 1
          } else {
            await bridge.createNote({
              title: it.title,
              content: it.content || it.title,
              category: it.category ?? 'daily',
              tags: it.tags,
              source: 'ai'
            })
            notesCreated += 1
          }
        }
      } else {
        const res = await bridge.commitParsedItems(mergedItems)
        todosCreated = res.todosCreated
        notesCreated = res.notesCreated
      }

      setQuickText('')
      setNotes('')
      setTagsInput('')
      setManualDue('')
      setRepeat('none')
      setPriority('medium')
      if (attachedScript) {
        setScriptDraft(createEmptyScriptDraft(defaultTimeout))
      }
      setAiNotice(
        `${parsed.warning ? `${parsed.warning} · ` : ''}已通过${
          parsed.engine === 'llm' ? ' AI 模型' : '本地语义引擎'
        }创建 ${todosCreated} 条待办${attachedScript ? '（已挂载 Python 脚本）' : ''}${
          notesCreated > 0 ? ` + ${notesCreated} 条随手记` : ''
        }`
      )
    } catch (err) {
      setAiNotice(err instanceof Error ? err.message : 'AI 解析失败')
    } finally {
      setAiParsing(false)
    }
  }

  const openEditor = (todo: TodoItem): void => {
    setEditError(null)
    setEditing({
      id: todo.id,
      title: todo.title,
      notes: todo.notes || '',
      tagsInput: (todo.tags ?? []).join(', '),
      manualDue: toDatetimeLocalValue(todo.remindAt ?? todo.dueAt),
      priority: todo.priority,
      repeat: todo.repeat,
      intervalMinutes: String(todo.repeatIntervalMinutes ?? 30),
      cronExpression: todo.cronExpression || '0 9 * * 1-5',
      script: scriptConfigToDraft(todo.script, defaultTimeout)
    })
  }

  const saveEditor = async (): Promise<void> => {
    if (!editing) return
    setEditError(null)
    if (!editing.title.trim()) {
      setEditError('任务标题不能为空')
      return
    }
    const scriptErr = validateScriptDraft(editing.script)
    if (scriptErr) {
      setEditError(scriptErr)
      return
    }
    if (editing.repeat === 'cron') {
      const parsedCron = parseCronExpression(editing.cronExpression)
      if (!parsedCron.valid) {
        setEditError(parsedCron.error || 'Cron 表达式无效')
        return
      }
    }

    const dueIso = editing.manualDue
      ? new Date(editing.manualDue).toISOString()
      : editing.repeat === 'cron'
        ? (computeNextCronDate(editing.cronExpression) ?? null)
        : null

    const intervalNum = Number.parseInt(editing.intervalMinutes.trim(), 10)
    await bridge.updateTodo({
      id: editing.id,
      title: editing.title.trim(),
      notes: editing.notes.trim(),
      tags: parseTagsInput(editing.tagsInput),
      dueAt: dueIso,
      remindAt: dueIso,
      priority: editing.priority,
      repeat: editing.repeat,
      repeatIntervalMinutes:
        editing.repeat === 'interval' && Number.isFinite(intervalNum) ? intervalNum : null,
      cronExpression: editing.repeat === 'cron' ? editing.cronExpression.trim() : null,
      script: draftToScriptConfig(editing.script) ?? null
    })
    setEditing(null)
  }

  const handleToggleComplete = async (todo: TodoItem): Promise<void> => {
    const nextCompleted = !todo.completed
    const updated = await bridge.updateTodo({ id: todo.id, completed: nextCompleted })
    if (nextCompleted && todo.repeat !== 'none') {
      const nextTime = updated?.remindAt ? `（下次：${formatScheduleTime(updated.remindAt)}）` : ''
      setActionToast(`「${todo.title}」本次已完成，已自动推进到下一周期${nextTime}`)
    }
  }

  const handleDeleteTodo = async (todo: TodoItem): Promise<void> => {
    if (todo.script?.enabled && confirmDeleteId !== todo.id) {
      setConfirmDeleteId(todo.id)
      return
    }
    setConfirmDeleteId(null)
    await bridge.deleteTodo(todo.id)
  }

  const handleClearCompleted = async (): Promise<void> => {
    if (!confirmClearCompleted) {
      setConfirmClearCompleted(true)
      return
    }
    setConfirmClearCompleted(false)
    const completed = snapshot.todos.filter((t) => t.completed)
    await Promise.all(completed.map((t) => bridge.deleteTodo(t.id)))
    setActionToast(`已清理 ${completed.length} 条已完成待办`)
  }

  const triggerTodoNow = async (todo: TodoItem): Promise<void> => {
    if (todo.script?.enabled) {
      setExpandedLogsIds((prev) => ({ ...prev, [todo.id]: true }))
    }
    await bridge.triggerTodo(todo.id, { mode: 'full', triggerSource: 'manual' })
  }

  const runScriptOnly = async (todo: TodoItem): Promise<void> => {
    setExpandedLogsIds((prev) => ({ ...prev, [todo.id]: true }))
    await bridge.triggerTodo(todo.id, { mode: 'script_only', triggerSource: 'manual' })
  }

  const toggleLogs = (todoId: string): void => {
    setExpandedLogsIds((prev) => ({ ...prev, [todoId]: !prev[todoId] }))
  }

  const copyRunOutput = async (run: ScriptRunRecord): Promise<void> => {
    const content = [
      run.error ? `[ERROR] ${run.error}` : '',
      run.stdout ? `[STDOUT]\n${run.stdout}` : '',
      run.stderr ? `[STDERR]\n${run.stderr}` : ''
    ]
      .filter(Boolean)
      .join('\n\n')
    await navigator.clipboard.writeText(content || '(无输出)')
    setCopiedRunId(run.id)
    setTimeout(() => setCopiedRunId(null), 1500)
  }

  const filteredTodos = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = snapshot.todos.filter((t) => {
      if (filter === 'completed' && !t.completed) return false
      if (filter !== 'completed' && t.completed) return false
      if (filter === 'scheduled' && !t.remindAt) return false
      if (filter === 'script' && !t.script?.enabled) return false
      if (filter === 'high' && t.priority !== 'high') return false
      if (!q) return true
      return (
        t.title.toLowerCase().includes(q) ||
        (t.notes ?? '').toLowerCase().includes(q) ||
        (t.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      )
    })
    return list.sort((a, b) => {
      if (a.remindAt && b.remindAt) {
        return new Date(a.remindAt).getTime() - new Date(b.remindAt).getTime()
      }
      if (a.remindAt) return -1
      if (b.remindAt) return 1
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })
  }, [snapshot.todos, filter, search])

  const quickTimePresets = [
    { label: '5 分钟后', minutes: 5 },
    { label: '30 分钟后', minutes: 30 },
    { label: '1 小时后', minutes: 60 }
  ]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
          待办与定时任务
        </h1>
        <p className="mt-1 text-[13px]" style={{ color: 'var(--dp-text-secondary)' }}>
          支持自然时间提醒、周期/Cron 定时与联动执行 Python 脚本（通知同时跑脚本、先跑脚本再带结果通知或静默自动化）。
        </p>
      </div>

      {/* Quick Add Composer */}
      <form onSubmit={(e) => void handleCreate(e)} className="dp-glass-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
            style={{ background: 'var(--dp-accent-soft)', color: palette.primary }}
          >
            <Plus className="h-4 w-4" />
          </div>
          <input
            type="text"
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder="输入待办或定时任务，例如：明天 09:30 同步日报、每天 18:00 跑巡检脚本 !高"
            className="min-w-[200px] flex-1 bg-transparent text-[14px] font-medium outline-none placeholder:opacity-50"
            style={{ color: 'var(--dp-text-primary)' }}
          />
          <VoiceInputButton
            aiConfig={snapshot.settings.ai}
            size="sm"
            onStatus={setAiNotice}
            onTranscript={(spoken) => {
              const combined = quickText.trim() ? `${quickText.trim()} ${spoken}` : spoken
              setQuickText(combined)
              void handleAiSmartAdd(combined)
            }}
          />
          <button
            type="button"
            disabled={!quickText.trim() || aiParsing}
            onClick={() => void handleAiSmartAdd()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition hover:brightness-110 disabled:opacity-40"
            style={{
              borderColor: `${palette.primary}66`,
              background: 'var(--dp-accent-soft)',
              color: palette.secondary
            }}
            title="使用配置的 AI 小模型自动纠错口语、提取定时提醒并拆解多条待办"
          >
            {aiParsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            AI 解析
          </button>
          <button
            type="button"
            onClick={() => {
              if (!scriptDraft.enabled) {
                setScriptDraft((prev) => ({ ...prev, enabled: true }))
                setShowAdvanced(true)
              } else {
                setShowAdvanced(true)
              }
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:brightness-110"
            style={{
              borderColor: scriptDraft.enabled ? palette.primary : 'var(--dp-border-strong)',
              background: scriptDraft.enabled ? 'var(--dp-accent-soft)' : 'transparent',
              color: scriptDraft.enabled ? palette.secondary : 'var(--dp-text-secondary)'
            }}
            title="为此定时任务挂载 Python 脚本"
          >
            <Terminal className="h-3.5 w-3.5" />
            {scriptDraft.enabled ? '已挂载 Python' : '+ Python 脚本'}
          </button>
          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            className="cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-medium transition"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: showAdvanced ? 'var(--dp-accent-soft)' : 'transparent',
              color: 'var(--dp-text-secondary)'
            }}
          >
            {showAdvanced ? '收起选项' : '定时与脚本'}
          </button>
          <button
            type="submit"
            disabled={!quickText.trim()}
            className="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110 disabled:opacity-40"
            style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
          >
            添加任务
          </button>
        </div>

        {aiNotice && (
          <p className="text-[11.5px]" style={{ color: palette.secondary }}>
            {aiNotice}
          </p>
        )}

        {formError && (
          <p className="text-[11.5px] font-medium text-rose-400">
            {formError}
          </p>
        )}

        {/* Live NLP Parse Preview & Quick Time Shortcuts */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {parsedPreview?.dueAt && !manualDue && repeat !== 'cron' && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
              >
                <Sparkles className="h-3 w-3" />
                识别到提醒：{formatScheduleTime(parsedPreview.dueAt)}
              </span>
            )}
            {parsedPreview?.priority === 'high' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-400">
                <Flag className="h-3 w-3" />
                识别为高优先级
              </span>
            )}
            {manualDue && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{ background: 'var(--dp-accent-soft)', color: palette.primary }}
              >
                <Calendar className="h-3 w-3" />
                {formatScheduleTime(new Date(manualDue).toISOString())}
              </span>
            )}
            {repeat !== 'none' && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{ background: 'var(--dp-bg-input)', color: 'var(--dp-text-secondary)' }}
              >
                <Repeat className="h-3 w-3" />
                {formatRepeatSummary({
                  repeat,
                  repeatIntervalMinutes: Number.parseInt(intervalMinutes, 10) || 30,
                  cronExpression
                })}
              </span>
            )}
            {scriptDraft.enabled && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{ background: 'rgba(16,185,129,0.16)', color: '#34D399' }}
              >
                <Terminal className="h-3 w-3" />
                {TRIGGER_MODE_META[scriptDraft.triggerMode].shortLabel}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              快捷定时：
            </span>
            {quickTimePresets.map((preset) => (
              <button
                key={preset.minutes}
                type="button"
                onClick={() => {
                  const target = new Date(Date.now() + preset.minutes * 60 * 1000)
                  setManualDue(toDatetimeLocalValue(target.toISOString()))
                  setShowAdvanced(true)
                }}
                className="cursor-pointer rounded-lg border px-2 py-0.5 text-[11px] transition hover:brightness-110"
                style={{
                  borderColor: 'var(--dp-border)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-secondary)'
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Advanced Options Drawer */}
        {showAdvanced && (
          <div
            className="space-y-3 border-t pt-3"
            style={{ borderColor: 'var(--dp-border)' }}
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  {repeat === 'cron' ? '首次触发时间（留空自动按 Cron 计算）' : '提醒 / 执行时间'}
                </label>
                <input
                  type="datetime-local"
                  value={manualDue}
                  onChange={(e) => setManualDue(e.target.value)}
                  className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border-strong)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  优先级
                </label>
                <div className="flex gap-1.5">
                  {(['low', 'medium', 'high'] as TodoPriority[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPriority(p)}
                      className="flex-1 cursor-pointer rounded-xl border py-1.5 text-xs font-medium transition"
                      style={{
                        borderColor: priority === p ? PRIORITY_META[p].color : 'var(--dp-border)',
                        background: priority === p ? `${PRIORITY_META[p].color}22` : 'var(--dp-bg-input)',
                        color: priority === p ? PRIORITY_META[p].color : 'var(--dp-text-secondary)'
                      }}
                    >
                      {PRIORITY_META[p].label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  重复周期
                </label>
                <select
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value as TodoRepeat)}
                  className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border-strong)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-primary)'
                  }}
                >
                  {REPEAT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Interval Minutes Config */}
            {repeat === 'interval' && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  每隔
                </span>
                <input
                  type="number"
                  min={1}
                  max={10080}
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(e.target.value)}
                  className="dp-tabular w-24 rounded-xl border px-2.5 py-1 font-mono text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border-strong)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
                <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  分钟执行一次 · 常用：
                </span>
                {[5, 15, 30, 60, 120].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setIntervalMinutes(String(m))}
                    className="cursor-pointer rounded-lg border px-2 py-0.5 text-[11px]"
                    style={{
                      borderColor: intervalMinutes === String(m) ? palette.primary : 'var(--dp-border)',
                      background:
                        intervalMinutes === String(m) ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)',
                      color: 'var(--dp-text-secondary)'
                    }}
                  >
                    {m >= 60 ? `${m / 60}小时` : `${m}分钟`}
                  </button>
                ))}
              </div>
            )}

            {/* Cron Config */}
            {repeat === 'cron' && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={cronExpression}
                    onChange={(e) => setCronExpression(e.target.value)}
                    placeholder="分 时 日 月 周，多条用 ; 分隔，如：0,30 10-17 * * *; 0 18 * * *"
                    className="w-80 max-w-full rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
                    style={{
                      borderColor:
                        cronValidation && !cronValidation.valid
                          ? '#FB7185'
                          : 'var(--dp-border-strong)',
                      background: 'var(--dp-bg-input)',
                      color: 'var(--dp-text-primary)'
                    }}
                  />
                  {CRON_PRESETS.map((p) => (
                    <button
                      key={p.expr}
                      type="button"
                      onClick={() => setCronExpression(p.expr)}
                      className="cursor-pointer rounded-lg border px-2 py-1 text-[11px] transition hover:brightness-110"
                      style={{
                        borderColor: cronExpression === p.expr ? palette.primary : 'var(--dp-border)',
                        background:
                          cronExpression === p.expr ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)',
                        color: 'var(--dp-text-secondary)'
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                {cronValidation && (
                  <p
                    className="text-[11px]"
                    style={{ color: cronValidation.valid ? '#34D399' : '#FB7185' }}
                  >
                    {cronValidation.valid
                      ? `下次触发：${formatScheduleTime(cronValidation.nextIso)}`
                      : cronValidation.error}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-8">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  备注说明（支持粘贴 https:// 链接，提醒气泡里可直接点击跳转）
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="可选：补充背景或相关文档链接..."
                  className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border-strong)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>
              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  标签（逗号或空格分隔）
                </label>
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="#巡检 #工作"
                  className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border-strong)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>
            </div>

            {/* Python Script Linkage Editor */}
            <TodoScriptEditor
              draft={scriptDraft}
              onChange={setScriptDraft}
              accent={snapshot.settings.accent}
              globalPythonPath={snapshot.settings.pythonPath}
            />
          </div>
        )}
      </form>

      {actionToast && (
        <div
          className="flex items-center justify-between rounded-2xl border px-4 py-2.5 text-xs font-medium"
          style={{
            borderColor: `${palette.primary}55`,
            background: 'var(--dp-accent-soft)',
            color: palette.secondary
          }}
        >
          <span>{actionToast}</span>
          <button
            type="button"
            onClick={() => setActionToast(null)}
            className="cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Filter Tabs & Search */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'active', label: `进行中 (${snapshot.todos.filter((t) => !t.completed).length})` },
              {
                id: 'scheduled',
                label: `已设强提醒 (${snapshot.todos.filter((t) => !t.completed && t.remindAt).length})`
              },
              {
                id: 'script',
                label: `Python 脚本 (${snapshot.todos.filter((t) => !t.completed && t.script?.enabled).length})`
              },
              {
                id: 'high',
                label: `高优先级 (${snapshot.todos.filter((t) => !t.completed && t.priority === 'high').length})`
              },
              { id: 'completed', label: `已完成 (${snapshot.todos.filter((t) => t.completed).length})` }
            ] as Array<{ id: TodoFilter; label: string }>
          ).map((t) => {
            const active = filter === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className="cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition"
                style={{
                  borderColor: active ? palette.primary : 'var(--dp-border)',
                  background: active ? 'var(--dp-accent-soft)' : 'var(--dp-bg-surface)',
                  color: active ? 'var(--dp-text-primary)' : 'var(--dp-text-secondary)'
                }}
              >
                {t.label}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-2">
          {filter === 'completed' && snapshot.todos.some((t) => t.completed) && (
            <button
              type="button"
              onClick={() => void handleClearCompleted()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:brightness-110"
              style={{
                borderColor: confirmClearCompleted ? 'rgba(244,63,94,0.5)' : 'var(--dp-border-strong)',
                background: confirmClearCompleted ? 'rgba(244,63,94,0.14)' : 'var(--dp-bg-surface)',
                color: confirmClearCompleted ? '#FB7185' : 'var(--dp-text-secondary)'
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {confirmClearCompleted ? '再次点击确认清理' : '清理已完成'}
            </button>
          )}

          <div
            className="flex items-center gap-2 rounded-xl border px-3 py-1.5"
            style={{ borderColor: 'var(--dp-border-strong)', background: 'var(--dp-bg-surface)' }}
          >
            <Search className="h-3.5 w-3.5 opacity-60" style={{ color: 'var(--dp-text-muted)' }} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索任务或标签..."
              className="w-36 bg-transparent text-xs outline-none"
              style={{ color: 'var(--dp-text-primary)' }}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--dp-hover-bg)]"
                style={{ color: 'var(--dp-text-muted)' }}
                title="清除搜索"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Todo List */}
      {filteredTodos.length === 0 ? (
        <div className="dp-glass-card flex flex-col items-center justify-center rounded-3xl px-6 py-14 text-center">
          <Clock className="mb-3 h-8 w-8 opacity-40" style={{ color: palette.primary }} />
          <p className="text-sm font-medium" style={{ color: 'var(--dp-text-primary)' }}>
            {filter === 'script' ? '还没有配置 Python 脚本定时任务' : '这里还没有待办与定时任务'}
          </p>
          <p className="mt-1 text-xs" style={{ color: 'var(--dp-text-muted)' }}>
            {filter === 'script'
              ? '点击上方「+ Python 脚本」即可为定时任务挂载本地 .py 文件或内联 Python 代码。'
              : '在上方输入框快速创建，或者使用 CLI / MCP 让 AI 帮你创建定时提醒与自动化脚本。'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredTodos.map((todo) => {
            const countdown = !todo.completed ? formatCountdown(todo.remindAt) : null
            const pMeta = PRIORITY_META[todo.priority]
            const hasScript = Boolean(todo.script?.enabled)
            const todoRuns = runsByTodo.get(todo.id) ?? []
            const latestRun = todoRuns[0]
            const runningRun = todoRuns.find((r) => r.status === 'running')
            const isLogsOpen = Boolean(expandedLogsIds[todo.id])
            const isEditingThis = editing?.id === todo.id

            return (
              <div
                key={todo.id}
                className="dp-glass-card group rounded-2xl p-4 transition"
                style={{
                  borderColor: isEditingThis
                    ? `${palette.primary}88`
                    : runningRun
                      ? 'rgba(56,189,248,0.45)'
                      : undefined
                }}
              >
                <div className="flex items-start gap-3.5">
                  <button
                    type="button"
                    onClick={() => void handleToggleComplete(todo)}
                    className="mt-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full border-2 transition"
                    style={{
                      borderColor: todo.completed ? '#10B981' : pMeta.color,
                      background: todo.completed ? '#10B981' : 'transparent'
                    }}
                    title={
                      todo.completed
                        ? '恢复为未完成'
                        : todo.repeat !== 'none'
                          ? '完成本次并推进到下一周期'
                          : '标记已完成'
                    }
                  >
                    {todo.completed && <Check className="h-3 w-3 text-white" />}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[14px] font-medium ${todo.completed ? 'line-through opacity-50' : ''}`}
                        style={{ color: 'var(--dp-text-primary)' }}
                      >
                        {todo.title}
                      </span>

                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                        style={{ background: `${pMeta.color}1F`, color: pMeta.color }}
                      >
                        {pMeta.label}
                      </span>

                      {todo.repeat !== 'none' && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px]"
                          style={{ background: 'var(--dp-bg-input)', color: 'var(--dp-text-secondary)' }}
                        >
                          <Repeat className="h-2.5 w-2.5" />
                          {formatRepeatSummary(todo)}
                        </span>
                      )}

                      {todo.paused && !todo.completed && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-400">
                          <Pause className="h-2.5 w-2.5" />
                          已暂停
                        </span>
                      )}

                      {hasScript && todo.script && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                          style={{
                            background: 'rgba(16,185,129,0.14)',
                            color: '#34D399'
                          }}
                          title={
                            todo.script.mode === 'file'
                              ? todo.script.scriptPath
                              : '内联 Python 脚本'
                          }
                        >
                          <Terminal className="h-2.5 w-2.5" />
                          <span>{TRIGGER_MODE_META[todo.script.triggerMode].shortLabel}</span>
                          <span className="opacity-70">·</span>
                          <span className="max-w-[140px] truncate font-mono text-[10px]">
                            {getScriptShortName(todo)}
                          </span>
                        </span>
                      )}
                    </div>

                    {todo.notes && (
                      <RichMessage
                        text={todo.notes}
                        compact
                        className="mt-1 text-xs opacity-80"
                      />
                    )}

                    {/* Schedule & Latest Script Run Status Strip */}
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                      {todo.remindAt && (
                        <>
                          <span
                            className={`inline-flex items-center gap-1 ${todo.paused ? 'opacity-55' : ''}`}
                            style={{ color: 'var(--dp-text-secondary)' }}
                          >
                            <Calendar className="h-3 w-3 opacity-70" />
                            {formatScheduleTime(todo.remindAt)}
                          </span>
                          {countdown && !todo.paused && (
                            <span
                              className="dp-tabular rounded-full px-2 py-0.5 font-medium"
                              style={{
                                background: countdown.overdue
                                  ? 'rgba(244,63,94,0.16)'
                                  : 'var(--dp-accent-soft)',
                                color: countdown.overdue ? '#FB7185' : palette.secondary
                              }}
                            >
                              {countdown.text}
                            </span>
                          )}
                        </>
                      )}

                      {(todo.tags ?? []).map((tag) => {
                        const isTagActive = search.trim().toLowerCase() === tag.toLowerCase()
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => setSearch(isTagActive ? '' : tag)}
                            className="cursor-pointer rounded-md px-1.5 py-0.5 text-[10.5px] transition hover:brightness-115"
                            style={{
                              background: isTagActive ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)',
                              color: isTagActive ? palette.secondary : 'var(--dp-text-muted)'
                            }}
                            title={isTagActive ? '取消标签筛选' : `按 #${tag} 筛选`}
                          >
                            #{tag}
                          </button>
                        )
                      })}

                      {(hasScript || todoRuns.length > 0) && (
                        <button
                          type="button"
                          onClick={() => toggleLogs(todo.id)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition hover:brightness-115"
                          style={{
                            borderColor:
                              latestRun?.status === 'running'
                                ? 'rgba(56,189,248,0.45)'
                                : latestRun?.status === 'success'
                                  ? 'rgba(16,185,129,0.35)'
                                  : latestRun?.status === 'failed' || latestRun?.status === 'timeout'
                                    ? 'rgba(244,63,94,0.4)'
                                    : 'var(--dp-border)',
                            background:
                              latestRun?.status === 'running'
                                ? 'rgba(56,189,248,0.14)'
                                : latestRun?.status === 'success'
                                  ? 'rgba(16,185,129,0.12)'
                                  : latestRun?.status === 'failed' || latestRun?.status === 'timeout'
                                    ? 'rgba(244,63,94,0.12)'
                                    : 'var(--dp-bg-input)',
                            color:
                              latestRun?.status === 'running'
                                ? '#38BDF8'
                                : latestRun?.status === 'success'
                                  ? '#34D399'
                                  : latestRun?.status === 'failed' || latestRun?.status === 'timeout'
                                    ? '#FB7185'
                                    : 'var(--dp-text-muted)'
                          }}
                          title="点击展开/收起 Python 脚本执行日志"
                        >
                          {latestRun?.status === 'running' ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              <span>脚本运行中...</span>
                            </>
                          ) : latestRun?.status === 'success' ? (
                            <>
                              <CheckCircle2 className="h-3 w-3" />
                              <span>
                                上次成功 {formatRunDuration(latestRun.durationMs)} ·{' '}
                                {formatRelativeTime(latestRun.finishedAt || latestRun.startedAt)}
                              </span>
                            </>
                          ) : latestRun?.status === 'timeout' ? (
                            <>
                              <AlertTriangle className="h-3 w-3" />
                              <span>
                                上次超时 ·{' '}
                                {formatRelativeTime(latestRun.finishedAt || latestRun.startedAt)}
                              </span>
                            </>
                          ) : latestRun?.status === 'failed' ? (
                            <>
                              <XCircle className="h-3 w-3" />
                              <span>
                                上次失败
                                {latestRun.exitCode !== undefined && latestRun.exitCode !== null
                                  ? ` (exit ${latestRun.exitCode})`
                                  : ''}{' '}
                                · {formatRelativeTime(latestRun.finishedAt || latestRun.startedAt)}
                              </span>
                            </>
                          ) : latestRun?.status === 'cancelled' ? (
                            <>
                              <Square className="h-2.5 w-2.5" />
                              <span>已手动停止</span>
                            </>
                          ) : (
                            <>
                              <Terminal className="h-3 w-3" />
                              <span>尚未执行 · 点击查看日志</span>
                            </>
                          )}
                          {todoRuns.length > 0 && (
                            <span className="opacity-70">({todoRuns.length})</span>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="flex shrink-0 items-center gap-1 opacity-80 transition group-hover:opacity-100">
                    {hasScript &&
                      (runningRun ? (
                        <button
                          type="button"
                          onClick={() => void bridge.cancelScriptRun(runningRun.id)}
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl bg-rose-500/15 text-rose-400 transition hover:bg-rose-500/25"
                          title="停止正在运行的 Python 脚本"
                        >
                          <Square className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void runScriptOnly(todo)}
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition hover:bg-emerald-500/15"
                          style={{ color: '#34D399' }}
                          title="立即测试运行此任务的 Python 脚本"
                        >
                          <Play className="h-3.5 w-3.5" />
                        </button>
                      ))}

                    {todo.repeat !== 'none' && !todo.completed && (
                      <button
                        type="button"
                        onClick={() =>
                          void bridge.updateTodo({ id: todo.id, paused: !todo.paused })
                        }
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition hover:bg-[var(--dp-hover-bg)]"
                        style={{ color: todo.paused ? '#FBBF24' : 'var(--dp-text-secondary)' }}
                        title={todo.paused ? '恢复周期调度' : '暂停周期调度'}
                      >
                        {todo.paused ? (
                          <Play className="h-3.5 w-3.5" />
                        ) : (
                          <Pause className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}

                    {!todo.completed && (
                      <button
                        type="button"
                        onClick={() => void triggerTodoNow(todo)}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition hover:bg-[var(--dp-hover-bg)]"
                        style={{ color: palette.secondary }}
                        title={
                          hasScript
                            ? '立即按策略触发任务（提醒 + Python 脚本）'
                            : '立即在桌宠弹出此待办提醒'
                        }
                      >
                        <BellRing className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => (isEditingThis ? setEditing(null) : openEditor(todo))}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition hover:bg-[var(--dp-hover-bg)]"
                      style={{
                        color: isEditingThis ? palette.primary : 'var(--dp-text-secondary)'
                      }}
                      title="编辑任务、定时周期与 Python 脚本"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDeleteTodo(todo)}
                      className={`flex h-8 cursor-pointer items-center justify-center rounded-xl transition ${
                        confirmDeleteId === todo.id
                          ? 'bg-rose-500/20 px-2 text-[11px] font-semibold text-rose-400'
                          : 'w-8 hover:bg-rose-500/15 hover:text-rose-400'
                      }`}
                      style={
                        confirmDeleteId === todo.id
                          ? undefined
                          : { color: 'var(--dp-text-muted)' }
                      }
                      title={
                        confirmDeleteId === todo.id
                          ? '再次点击确认删除此含脚本的任务'
                          : '删除任务'
                      }
                    >
                      {confirmDeleteId === todo.id ? '确认删除' : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Inline Full Editor Drawer */}
                {isEditingThis && editing && (
                  <div
                    className="mt-4 space-y-3 border-t pt-4"
                    style={{ borderColor: 'var(--dp-border)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                        编辑任务与 Python 脚本联动
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        className="cursor-pointer rounded-lg p-1 hover:bg-[var(--dp-hover-bg)]"
                        style={{ color: 'var(--dp-text-muted)' }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                      <div className="md:col-span-5">
                        <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                          任务标题
                        </label>
                        <input
                          type="text"
                          value={editing.title}
                          onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                          className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                          style={{
                            borderColor: 'var(--dp-border-strong)',
                            background: 'var(--dp-bg-input)',
                            color: 'var(--dp-text-primary)'
                          }}
                        />
                      </div>

                      <div className="md:col-span-4">
                        <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                          备注说明
                        </label>
                        <input
                          type="text"
                          value={editing.notes}
                          onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                          placeholder="可选说明或 https:// 链接"
                          className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                          style={{
                            borderColor: 'var(--dp-border-strong)',
                            background: 'var(--dp-bg-input)',
                            color: 'var(--dp-text-primary)'
                          }}
                        />
                      </div>

                      <div className="md:col-span-3">
                        <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                          标签（逗号或空格分隔）
                        </label>
                        <input
                          type="text"
                          value={editing.tagsInput}
                          onChange={(e) => setEditing({ ...editing, tagsInput: e.target.value })}
                          placeholder="#工作 #巡检"
                          className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                          style={{
                            borderColor: 'var(--dp-border-strong)',
                            background: 'var(--dp-bg-input)',
                            color: 'var(--dp-text-primary)'
                          }}
                        />
                      </div>

                      <div className="md:col-span-4">
                        <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                          下次触发时间
                        </label>
                        <input
                          type="datetime-local"
                          value={editing.manualDue}
                          onChange={(e) => setEditing({ ...editing, manualDue: e.target.value })}
                          className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                          style={{
                            borderColor: 'var(--dp-border-strong)',
                            background: 'var(--dp-bg-input)',
                            color: 'var(--dp-text-primary)'
                          }}
                        />
                      </div>

                      <div className="md:col-span-4">
                        <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                          优先级
                        </label>
                        <div className="flex gap-1.5">
                          {(['low', 'medium', 'high'] as TodoPriority[]).map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => setEditing({ ...editing, priority: p })}
                              className="flex-1 cursor-pointer rounded-xl border py-1.5 text-xs font-medium transition"
                              style={{
                                borderColor:
                                  editing.priority === p ? PRIORITY_META[p].color : 'var(--dp-border)',
                                background:
                                  editing.priority === p
                                    ? `${PRIORITY_META[p].color}22`
                                    : 'var(--dp-bg-input)',
                                color:
                                  editing.priority === p
                                    ? PRIORITY_META[p].color
                                    : 'var(--dp-text-secondary)'
                              }}
                            >
                              {PRIORITY_META[p].label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="md:col-span-4">
                        <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                          重复周期
                        </label>
                        <select
                          value={editing.repeat}
                          onChange={(e) =>
                            setEditing({ ...editing, repeat: e.target.value as TodoRepeat })
                          }
                          className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
                          style={{
                            borderColor: 'var(--dp-border-strong)',
                            background: 'var(--dp-bg-input)',
                            color: 'var(--dp-text-primary)'
                          }}
                        >
                          {REPEAT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {editing.repeat === 'interval' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                          每隔
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={10080}
                          value={editing.intervalMinutes}
                          onChange={(e) =>
                            setEditing({ ...editing, intervalMinutes: e.target.value })
                          }
                          className="dp-tabular w-24 rounded-xl border px-2.5 py-1 font-mono text-xs outline-none"
                          style={{
                            borderColor: 'var(--dp-border-strong)',
                            background: 'var(--dp-bg-input)',
                            color: 'var(--dp-text-primary)'
                          }}
                        />
                        <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                          分钟执行一次
                        </span>
                      </div>
                    )}

                    {editing.repeat === 'cron' && (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={editing.cronExpression}
                            onChange={(e) =>
                              setEditing({ ...editing, cronExpression: e.target.value })
                            }
                            placeholder="分 时 日 月 周，多条用 ; 分隔"
                            className="w-80 max-w-full rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
                            style={{
                              borderColor:
                                editCronValidation && !editCronValidation.valid
                                  ? '#FB7185'
                                  : 'var(--dp-border-strong)',
                              background: 'var(--dp-bg-input)',
                              color: 'var(--dp-text-primary)'
                            }}
                          />
                          {CRON_PRESETS.map((p) => (
                            <button
                              key={p.expr}
                              type="button"
                              onClick={() =>
                                setEditing({
                                  ...editing,
                                  cronExpression: p.expr,
                                  manualDue: ''
                                })
                              }
                              className="cursor-pointer rounded-lg border px-2 py-1 text-[11px]"
                              style={{
                                borderColor:
                                  editing.cronExpression === p.expr
                                    ? palette.primary
                                    : 'var(--dp-border)',
                                background: 'var(--dp-bg-input)',
                                color: 'var(--dp-text-secondary)'
                              }}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                        {editCronValidation && (
                          <p
                            className="text-[11px]"
                            style={{ color: editCronValidation.valid ? '#34D399' : '#FB7185' }}
                          >
                            {editCronValidation.valid
                              ? `按 Cron 计算下次触发：${formatScheduleTime(editCronValidation.nextIso)}`
                              : editCronValidation.error}
                          </p>
                        )}
                      </div>
                    )}

                    <TodoScriptEditor
                      draft={editing.script}
                      onChange={(nextScript) => setEditing({ ...editing, script: nextScript })}
                      accent={snapshot.settings.accent}
                      globalPythonPath={snapshot.settings.pythonPath}
                    />

                    {editError && (
                      <p className="text-[11.5px] font-medium text-rose-400">{editError}</p>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        className="cursor-pointer rounded-xl border px-3.5 py-1.5 text-xs font-medium"
                        style={{
                          borderColor: 'var(--dp-border-strong)',
                          color: 'var(--dp-text-secondary)'
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveEditor()}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold text-white shadow-md transition hover:brightness-110"
                        style={{
                          background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`
                        }}
                      >
                        <Save className="h-3.5 w-3.5" />
                        保存修改
                      </button>
                    </div>
                  </div>
                )}

                {/* Expandable Script Execution Log Drawer */}
                {isLogsOpen && (
                  <div
                    className="mt-3.5 space-y-2.5 border-t pt-3.5"
                    style={{ borderColor: 'var(--dp-border)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                        <Terminal className="h-3.5 w-3.5" style={{ color: palette.secondary }} />
                        <span>Python 脚本执行日志（最近 {Math.min(todoRuns.length, 5)} 次）</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {hasScript && !runningRun && (
                          <button
                            type="button"
                            onClick={() => void runScriptOnly(todo)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:brightness-115"
                            style={{
                              borderColor: 'rgba(16,185,129,0.4)',
                              background: 'rgba(16,185,129,0.12)',
                              color: '#34D399'
                            }}
                          >
                            <Play className="h-3 w-3" />
                            立即运行
                          </button>
                        )}
                        {todoRuns.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void bridge.clearScriptRuns(todo.id)}
                            className="cursor-pointer rounded-lg border px-2 py-1 text-[11px]"
                            style={{
                              borderColor: 'var(--dp-border)',
                              color: 'var(--dp-text-muted)'
                            }}
                          >
                            清空日志
                          </button>
                        )}
                      </div>
                    </div>

                    {todoRuns.length === 0 ? (
                      <div
                        className="rounded-xl border border-dashed px-3 py-4 text-center text-xs"
                        style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-muted)' }}
                      >
                        还没有运行记录，点击上方「立即运行」可立刻测试脚本输出。
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {todoRuns.slice(0, 5).map((run) => (
                          <div
                            key={run.id}
                            className="rounded-xl border p-3 space-y-2"
                            style={{
                              borderColor: 'var(--dp-border)',
                              background: 'var(--dp-bg-input)'
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold"
                                  style={{
                                    background:
                                      run.status === 'success'
                                        ? 'rgba(16,185,129,0.16)'
                                        : run.status === 'running'
                                          ? 'rgba(56,189,248,0.16)'
                                          : run.status === 'cancelled'
                                            ? 'var(--dp-bg-surface)'
                                            : 'rgba(244,63,94,0.16)',
                                    color:
                                      run.status === 'success'
                                        ? '#34D399'
                                        : run.status === 'running'
                                          ? '#38BDF8'
                                          : run.status === 'cancelled'
                                            ? 'var(--dp-text-muted)'
                                            : '#FB7185'
                                  }}
                                >
                                  {run.status === 'running' && (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  )}
                                  {run.status === 'success'
                                    ? '执行成功'
                                    : run.status === 'running'
                                      ? '运行中'
                                      : run.status === 'timeout'
                                        ? '执行超时'
                                        : run.status === 'cancelled'
                                          ? '已停止'
                                          : `失败 (exit ${run.exitCode ?? 'err'})`}
                                </span>
                                <span
                                  className="rounded-md px-1.5 py-0.5"
                                  style={{
                                    background: 'var(--dp-bg-surface)',
                                    color: 'var(--dp-text-secondary)'
                                  }}
                                >
                                  {TRIGGER_SOURCE_LABELS[run.triggerSource]}
                                </span>
                                {typeof run.durationMs === 'number' && (
                                  <span
                                    className="dp-tabular font-mono"
                                    style={{ color: 'var(--dp-text-muted)' }}
                                  >
                                    {formatRunDuration(run.durationMs)}
                                  </span>
                                )}
                                <span style={{ color: 'var(--dp-text-muted)' }}>
                                  {formatRelativeTime(run.startedAt)}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5">
                                {run.status === 'running' && (
                                  <button
                                    type="button"
                                    onClick={() => void bridge.cancelScriptRun(run.id)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-medium text-rose-400"
                                  >
                                    <Square className="h-2.5 w-2.5" />
                                    停止
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void copyRunOutput(run)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px]"
                                  style={{
                                    borderColor: 'var(--dp-border)',
                                    color: 'var(--dp-text-secondary)'
                                  }}
                                >
                                  {copiedRunId === run.id ? (
                                    <Check className="h-2.5 w-2.5 text-emerald-400" />
                                  ) : (
                                    <Copy className="h-2.5 w-2.5" />
                                  )}
                                  复制
                                </button>
                              </div>
                            </div>

                            <div
                              className="truncate font-mono text-[10.5px]"
                              style={{ color: 'var(--dp-text-muted)' }}
                              title={run.pythonCommand}
                            >
                              {run.pythonCommand} · {run.scriptLabel}
                            </div>

                            {run.error && (
                              <div className="rounded-lg bg-rose-500/12 px-2.5 py-1.5 text-[11.5px] text-rose-400">
                                {run.error}
                              </div>
                            )}

                            {run.stdout && (
                              <pre
                                className="dp-scroll max-h-40 overflow-auto rounded-lg border p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all"
                                style={{
                                  borderColor: 'var(--dp-border)',
                                  background: 'var(--dp-bg-surface)',
                                  color: 'var(--dp-text-primary)'
                                }}
                              >
                                {run.stdout}
                              </pre>
                            )}

                            {run.stderr && (
                              <pre
                                className="dp-scroll max-h-40 overflow-auto rounded-lg border border-rose-500/30 bg-rose-500/8 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-rose-300"
                              >
                                {run.stderr}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
