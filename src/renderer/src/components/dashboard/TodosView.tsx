import React, { useMemo, useState } from 'react'
import {
  BellRing,
  Calendar,
  Check,
  Clock,
  Flag,
  Loader2,
  Plus,
  Repeat,
  Sparkles,
  Trash2
} from 'lucide-react'
import type { AppStateSnapshot, TodoItem, TodoPriority, TodoRepeat } from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import {
  formatCountdown,
  formatScheduleTime,
  parseQuickTodoInput,
  toDatetimeLocalValue
} from '@renderer/lib/time'
import { RichMessage } from '@renderer/components/common/RichMessage'
import { VoiceInputButton } from '@renderer/components/common/VoiceInputButton'

interface TodosViewProps {
  snapshot: AppStateSnapshot
}

type TodoFilter = 'active' | 'scheduled' | 'high' | 'completed'

const PRIORITY_META: Record<TodoPriority, { label: string; color: string }> = {
  high: { label: '高优先级', color: '#FB7185' },
  medium: { label: '普通', color: '#38BDF8' },
  low: { label: '低', color: '#94A3B8' }
}

const REPEAT_LABELS: Record<TodoRepeat, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周'
}

export const TodosView: React.FC<TodosViewProps> = ({ snapshot }) => {
  const [quickText, setQuickText] = useState('')
  const [notes, setNotes] = useState('')
  const [manualDue, setManualDue] = useState('')
  const [priority, setPriority] = useState<TodoPriority>('medium')
  const [repeat, setRepeat] = useState<TodoRepeat>('none')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [filter, setFilter] = useState<TodoFilter>('active')
  const [aiParsing, setAiParsing] = useState(false)
  const [aiNotice, setAiNotice] = useState<string | null>(null)

  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[snapshot.settings.accent] ?? ACCENT_TOKENS.iris

  const parsedPreview = useMemo(() => {
    if (!quickText.trim()) return null
    return parseQuickTodoInput(quickText)
  }, [quickText])

  const handleCreate = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!quickText.trim()) return

    const parsed = parseQuickTodoInput(quickText)
    const dueIso = manualDue ? new Date(manualDue).toISOString() : parsed.dueAt
    await bridge.createTodo({
      title: parsed.title,
      notes: notes.trim() || undefined,
      dueAt: dueIso,
      remindAt: dueIso,
      priority: parsed.priority ?? priority,
      repeat
    })

    setQuickText('')
    setNotes('')
    setManualDue('')
    setRepeat('none')
    setPriority('medium')
    setAiNotice(null)
  }

  const handleAiSmartAdd = async (overrideText?: string): Promise<void> => {
    const raw = (overrideText ?? quickText).trim()
    if (!raw || aiParsing) return
    setAiParsing(true)
    setAiNotice(null)
    try {
      const parsed = await bridge.parseCapture(raw, 'todo')
      if (parsed.items.length === 0) {
        setAiNotice('未识别到待办内容')
        return
      }
      const manualDueIso = manualDue ? new Date(manualDue).toISOString() : undefined
      const mergedItems = parsed.items.map((it) =>
        it.kind === 'todo'
          ? {
              ...it,
              remindAt: it.remindAt || manualDueIso,
              priority: it.priority !== 'medium' ? it.priority : priority,
              repeat: it.repeat && it.repeat !== 'none' ? it.repeat : repeat,
              content: it.content || notes.trim() || undefined
            }
          : it
      )
      const res = await bridge.commitParsedItems(mergedItems)
      setQuickText('')
      setNotes('')
      setManualDue('')
      setRepeat('none')
      setPriority('medium')
      setAiNotice(
        `${parsed.warning ? `${parsed.warning} · ` : ''}已通过${
          parsed.engine === 'llm' ? ' AI 模型' : '本地语义引擎'
        }创建 ${res.todosCreated} 条待办${res.notesCreated > 0 ? ` + ${res.notesCreated} 条随手记` : ''}`
      )
    } catch (err) {
      setAiNotice(err instanceof Error ? err.message : 'AI 解析失败')
    } finally {
      setAiParsing(false)
    }
  }

  const triggerTodoNow = async (todo: TodoItem): Promise<void> => {
    await bridge.createNotification({
      source: 'Todo 提醒',
      title: todo.title,
      message: todo.notes || '手动触发的待办强提醒预览。',
      urgency: todo.priority === 'high' ? 'urgent' : 'high',
      todoId: todo.id,
      interaction: {
        type: 'single_select',
        actions: [
          { id: 'todo_complete', label: '已完成', style: 'success' },
          { id: 'snooze_10', label: '10分钟后', style: 'secondary' },
          { id: 'snooze_30', label: '30分钟后', style: 'secondary' }
        ]
      }
    })
  }

  const filteredTodos = useMemo(() => {
    const list = snapshot.todos.filter((t) => {
      if (filter === 'completed') return t.completed
      if (t.completed) return false
      if (filter === 'scheduled') return Boolean(t.remindAt)
      if (filter === 'high') return t.priority === 'high'
      return true
    })
    return list.sort((a, b) => {
      if (a.remindAt && b.remindAt) {
        return new Date(a.remindAt).getTime() - new Date(b.remindAt).getTime()
      }
      if (a.remindAt) return -1
      if (b.remindAt) return 1
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })
  }, [snapshot.todos, filter])

  const quickTimePresets = [
    { label: '5 分钟后', minutes: 5 },
    { label: '30 分钟后', minutes: 30 },
    { label: '1 小时后', minutes: 60 }
  ]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
          待办与到时强提醒
        </h1>
        <p className="mt-1 text-[13px]" style={{ color: 'var(--dp-text-secondary)' }}>
          支持自然时间快捷录入（如 <code className="rounded px-1.5 py-0.5 text-[11.5px]" style={{ background: 'var(--dp-bg-surface)' }}>10分钟后 参加站会</code> 或 <code className="rounded px-1.5 py-0.5 text-[11.5px]" style={{ background: 'var(--dp-bg-surface)' }}>明天 09:30 发周报 !高</code>），到点自动由桌宠弹出强提醒。
        </p>
      </div>

      {/* Quick Add Composer */}
      <form onSubmit={(e) => void handleCreate(e)} className="dp-glass-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2.5">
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
            placeholder="输入待办，例如：15分钟后 核对线上日志、明天 10:00 评审原型 !高"
            className="flex-1 bg-transparent text-[14px] font-medium outline-none placeholder:opacity-50"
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
            onClick={() => setShowAdvanced((s) => !s)}
            className="cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-medium transition"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: showAdvanced ? 'var(--dp-accent-soft)' : 'transparent',
              color: 'var(--dp-text-secondary)'
            }}
          >
            更多选项
          </button>
          <button
            type="submit"
            disabled={!quickText.trim()}
            className="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110 disabled:opacity-40"
            style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
          >
            添加待办
          </button>
        </div>

        {aiNotice && (
          <p className="text-[11.5px]" style={{ color: palette.secondary }}>
            {aiNotice}
          </p>
        )}

        {/* Live NLP Parse Preview & Quick Time Shortcuts */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {parsedPreview?.dueAt && !manualDue && (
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
            className="grid grid-cols-1 gap-3 border-t pt-3 md:grid-cols-3"
            style={{ borderColor: 'var(--dp-border)' }}
          >
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                提醒时间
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
                {Object.entries(REPEAT_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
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
          </div>
        )}
      </form>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'active', label: `进行中 (${snapshot.todos.filter((t) => !t.completed).length})` },
            {
              id: 'scheduled',
              label: `已设强提醒 (${snapshot.todos.filter((t) => !t.completed && t.remindAt).length})`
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

      {/* Todo List */}
      {filteredTodos.length === 0 ? (
        <div className="dp-glass-card flex flex-col items-center justify-center rounded-3xl px-6 py-14 text-center">
          <Clock className="mb-3 h-8 w-8 opacity-40" style={{ color: palette.primary }} />
          <p className="text-sm font-medium" style={{ color: 'var(--dp-text-primary)' }}>
            这里还没有待办事项
          </p>
          <p className="mt-1 text-xs" style={{ color: 'var(--dp-text-muted)' }}>
            在上方输入框快速创建，或者使用 CLI / MCP 让 AI 帮你记待办。
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredTodos.map((todo) => {
            const countdown = !todo.completed ? formatCountdown(todo.remindAt) : null
            const pMeta = PRIORITY_META[todo.priority]

            return (
              <div
                key={todo.id}
                className="dp-glass-card group flex items-start gap-3.5 rounded-2xl p-4 transition"
              >
                <button
                  type="button"
                  onClick={() => void bridge.updateTodo({ id: todo.id, completed: !todo.completed })}
                  className="mt-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full border-2 transition"
                  style={{
                    borderColor: todo.completed ? '#10B981' : pMeta.color,
                    background: todo.completed ? '#10B981' : 'transparent'
                  }}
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
                        {REPEAT_LABELS[todo.repeat]}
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

                  {todo.remindAt && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                      <span
                        className="inline-flex items-center gap-1"
                        style={{ color: 'var(--dp-text-secondary)' }}
                      >
                        <Calendar className="h-3 w-3 opacity-70" />
                        {formatScheduleTime(todo.remindAt)}
                      </span>
                      {countdown && (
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
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1 opacity-75 transition group-hover:opacity-100">
                  {!todo.completed && (
                    <button
                      type="button"
                      onClick={() => void triggerTodoNow(todo)}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition hover:bg-white/10"
                      style={{ color: palette.secondary }}
                      title="立即在桌宠弹出此待办提醒"
                    >
                      <BellRing className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void bridge.deleteTodo(todo.id)}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition hover:bg-rose-500/15 hover:text-rose-400"
                    style={{ color: 'var(--dp-text-muted)' }}
                    title="删除待办"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
