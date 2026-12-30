import React, { useMemo, useState } from 'react'
import {
  BellPlus,
  Check,
  Copy,
  Edit3,
  Loader2,
  Pin,
  Plus,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  X
} from 'lucide-react'
import type { AppStateSnapshot, NoteCategory, NoteItem } from '@shared/types'
import { ACCENT_TOKENS, NOTE_CATEGORY_META } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { formatRelativeTime } from '@renderer/lib/time'
import { RichMessage } from '@renderer/components/common/RichMessage'
import { VoiceInputButton } from '@renderer/components/common/VoiceInputButton'

interface NotesViewProps {
  snapshot: AppStateSnapshot
}

export const NotesView: React.FC<NotesViewProps> = ({ snapshot }) => {
  const { notes, settings } = snapshot
  const [content, setContent] = useState('')
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState<NoteCategory>('daily')
  const [tagsInput, setTagsInput] = useState('')
  const [search, setSearch] = useState('')
  const [filterCat, setFilterCat] = useState<'all' | NoteCategory>('all')
  const [aiWorking, setAiWorking] = useState(false)
  const [statusTip, setStatusTip] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editContent, setEditContent] = useState('')
  const [editCategory, setEditCategory] = useState<NoteCategory>('daily')
  const [editTagsInput, setEditTagsInput] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[settings.accent] ?? ACCENT_TOKENS.iris

  const handleManualCreate = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!content.trim()) return
    const tags = tagsInput
      .split(/[,，\s]+/)
      .map((s) => s.replace(/^#/, '').trim())
      .filter(Boolean)
    await bridge.createNote({
      title: title.trim() || undefined,
      content: content.trim(),
      category,
      tags,
      source: 'manual'
    })
    setContent('')
    setTitle('')
    setTagsInput('')
    setStatusTip(null)
  }

  const handleAiOrganize = async (overrideText?: string): Promise<void> => {
    const raw = (overrideText ?? content).trim()
    if (!raw || aiWorking) return
    setAiWorking(true)
    setStatusTip(null)
    try {
      const parsed = await bridge.parseCapture(raw, 'note')
      if (parsed.items.length === 0) {
        setStatusTip('未识别到可保存的内容')
        return
      }
      const manualTags = tagsInput
        .split(/[,，\s]+/)
        .map((s) => s.replace(/^#/, '').trim())
        .filter(Boolean)
      const mergedItems = parsed.items.map((it, idx) =>
        it.kind === 'note'
          ? {
              ...it,
              title: idx === 0 && title.trim() ? title.trim() : it.title,
              category: category !== 'daily' ? category : it.category ?? 'daily',
              tags: Array.from(new Set([...(it.tags ?? []), ...manualTags]))
            }
          : it
      )
      const res = await bridge.commitParsedItems(mergedItems)
      setContent('')
      setTitle('')
      setTagsInput('')
      setStatusTip(
        `${parsed.warning ? `${parsed.warning} · ` : ''}已智能保存 ${res.notesCreated} 条随手记${
          res.todosCreated > 0 ? ` + ${res.todosCreated} 条定时待办` : ''
        }`
      )
    } catch (err) {
      setStatusTip(err instanceof Error ? err.message : 'AI 整理失败')
    } finally {
      setAiWorking(false)
    }
  }

  const convertToTodo = async (note: NoteItem): Promise<void> => {
    const inThirtyMin = new Date(Date.now() + 30 * 60 * 1000).toISOString()
    await bridge.createTodo({
      title: note.title || note.content.slice(0, 40),
      notes: note.content,
      dueAt: inThirtyMin,
      remindAt: inThirtyMin,
      priority: 'medium',
      tags: note.tags
    })
    setStatusTip(`已将「${note.title || note.content.slice(0, 18)}」转为 30 分钟后的 Todo 强提醒`)
  }

  const startEdit = (note: NoteItem): void => {
    setEditingId(note.id)
    setEditTitle(note.title ?? '')
    setEditContent(note.content)
    setEditCategory(note.category)
    setEditTagsInput(note.tags.join(', '))
  }

  const saveEdit = async (id: string): Promise<void> => {
    if (!editContent.trim()) return
    const tags = editTagsInput
      .split(/[,，\s]+/)
      .map((s) => s.replace(/^#/, '').trim())
      .filter(Boolean)
    await bridge.updateNote({
      id,
      title: editTitle.trim(),
      content: editContent.trim(),
      category: editCategory,
      tags
    })
    setEditingId(null)
  }

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase()
    return notes
      .filter((n) => {
        if (filterCat !== 'all' && n.category !== filterCat) return false
        if (!q) return true
        return (
          n.content.toLowerCase().includes(q) ||
          (n.title ?? '').toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q))
        )
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      })
  }, [notes, filterCat, search])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
          日常随手记与闪念本
        </h1>
        <p className="mt-1 text-[13px]" style={{ color: 'var(--dp-text-secondary)' }}>
          随手记下灵感、会议纪要、重要备忘与常用链接；支持直接语音/自然语言输入并由 AI 自动纠错分类，一键转为待办强提醒。
        </p>
      </div>

      {/* Composer Card */}
      <form onSubmit={(e) => void handleManualCreate(e)} className="dp-glass-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <div className="flex-1 space-y-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="标题（可选，点击「AI 智能归档」可自动提炼标题与标签）"
              className="w-full bg-transparent text-[13.5px] font-semibold outline-none placeholder:opacity-45"
              style={{ color: 'var(--dp-text-primary)' }}
            />
            <textarea
              rows={2}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="记下此刻的想法、日常信息、会议要点或参考链接（https://... 可直接点击跳转）..."
              className="w-full resize-none bg-transparent text-[13px] leading-relaxed outline-none placeholder:opacity-50"
              style={{ color: 'var(--dp-text-primary)' }}
            />
          </div>

          <VoiceInputButton
            aiConfig={settings.ai}
            onStatus={setStatusTip}
            onTranscript={(spoken) => {
              const merged = content.trim() ? `${content.trim()} ${spoken}` : spoken
              setContent(merged)
              void handleAiOrganize(merged)
            }}
          />
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
          style={{ borderColor: 'var(--dp-border)' }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {(Object.keys(NOTE_CATEGORY_META) as NoteCategory[]).map((cat) => {
              const meta = NOTE_CATEGORY_META[cat]
              const active = category === cat
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className="cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition"
                  style={{
                    borderColor: active ? meta.color : 'var(--dp-border)',
                    background: active ? `${meta.color}22` : 'var(--dp-bg-input)',
                    color: active ? meta.color : 'var(--dp-text-secondary)'
                  }}
                >
                  {meta.label}
                </button>
              )
            })}

            <input
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="#标签 (空格分隔)"
              className="w-32 rounded-full border px-2.5 py-1 text-[11px] outline-none"
              style={{
                borderColor: 'var(--dp-border)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!content.trim() || aiWorking}
              onClick={() => void handleAiOrganize()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition hover:brightness-110 disabled:opacity-40"
              style={{
                borderColor: `${palette.primary}66`,
                background: 'var(--dp-accent-soft)',
                color: palette.secondary
              }}
            >
              {aiWorking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              AI 纠错并归档
            </button>
            <button
              type="submit"
              disabled={!content.trim()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white shadow-md transition hover:brightness-110 disabled:opacity-40"
              style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
            >
              <Plus className="h-3.5 w-3.5" />
              保存记录
            </button>
          </div>
        </div>

        {statusTip && (
          <p className="text-[11.5px]" style={{ color: palette.secondary }}>
            {statusTip}
          </p>
        )}
      </form>

      {/* Search & Category Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilterCat('all')}
            className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition"
            style={{
              borderColor: filterCat === 'all' ? palette.primary : 'var(--dp-border)',
              background: filterCat === 'all' ? 'var(--dp-accent-soft)' : 'var(--dp-bg-surface)',
              color: filterCat === 'all' ? 'var(--dp-text-primary)' : 'var(--dp-text-secondary)'
            }}
          >
            全部 ({notes.length})
          </button>
          {(Object.keys(NOTE_CATEGORY_META) as NoteCategory[]).map((cat) => {
            const count = notes.filter((n) => n.category === cat).length
            const active = filterCat === cat
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setFilterCat(cat)}
                className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition"
                style={{
                  borderColor: active ? NOTE_CATEGORY_META[cat].color : 'var(--dp-border)',
                  background: active ? `${NOTE_CATEGORY_META[cat].color}22` : 'var(--dp-bg-surface)',
                  color: active ? NOTE_CATEGORY_META[cat].color : 'var(--dp-text-secondary)'
                }}
              >
                {NOTE_CATEGORY_META[cat].label} ({count})
              </button>
            )
          })}
        </div>

        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-1.5"
          style={{ borderColor: 'var(--dp-border-strong)', background: 'var(--dp-bg-surface)' }}
        >
          <Search className="h-3.5 w-3.5 opacity-60" style={{ color: 'var(--dp-text-muted)' }} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索笔记或标签..."
            className="w-44 bg-transparent text-xs outline-none"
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

      {/* Notes Grid */}
      {filteredNotes.length === 0 ? (
        <div className="dp-glass-card flex flex-col items-center justify-center rounded-3xl px-6 py-16 text-center">
          <StickyNote className="mb-3 h-8 w-8 opacity-35" style={{ color: palette.secondary }} />
          <p className="text-sm font-medium" style={{ color: 'var(--dp-text-primary)' }}>
            还没有匹配的日常记录
          </p>
          <p className="mt-1 text-xs" style={{ color: 'var(--dp-text-muted)' }}>
            随时在上方记录，或者按全局快捷键 {settings.globalShortcut} 唤起桌面速记浮窗。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredNotes.map((note) => {
            const catMeta = NOTE_CATEGORY_META[note.category] ?? NOTE_CATEGORY_META.daily
            const isEditing = editingId === note.id

            return (
              <div
                key={note.id}
                className="dp-glass-card group flex flex-col justify-between rounded-2xl p-4 transition"
                style={{
                  borderColor: note.pinned ? `${catMeta.color}66` : 'var(--dp-border)'
                }}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                        style={{ background: `${catMeta.color}20`, color: catMeta.color }}
                      >
                        {catMeta.label}
                      </span>
                      {note.source === 'ai' && (
                        <span
                          className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-medium"
                          style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          AI 整理
                        </span>
                      )}
                      {note.pinned && (
                        <span className="text-[10.5px] font-medium text-amber-400">置顶</span>
                      )}
                    </div>
                    <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                      {formatRelativeTime(note.createdAt)}
                    </span>
                  </div>

                  {isEditing ? (
                    <div
                      className="mt-3 space-y-2"
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault()
                          void saveEdit(note.id)
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          setEditingId(null)
                        }
                      }}
                    >
                      <input
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="标题（可选）"
                        className="w-full rounded-lg border px-2.5 py-1 text-xs font-semibold outline-none"
                        style={{
                          borderColor: 'var(--dp-border-strong)',
                          background: 'var(--dp-bg-input)',
                          color: 'var(--dp-text-primary)'
                        }}
                      />
                      <textarea
                        rows={4}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="w-full resize-none rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{
                          borderColor: 'var(--dp-border-strong)',
                          background: 'var(--dp-bg-input)',
                          color: 'var(--dp-text-primary)'
                        }}
                      />
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(Object.keys(NOTE_CATEGORY_META) as NoteCategory[]).map((cat) => {
                          const meta = NOTE_CATEGORY_META[cat]
                          const active = editCategory === cat
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setEditCategory(cat)}
                              className="cursor-pointer rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition"
                              style={{
                                borderColor: active ? meta.color : 'var(--dp-border)',
                                background: active ? `${meta.color}22` : 'var(--dp-bg-input)',
                                color: active ? meta.color : 'var(--dp-text-secondary)'
                              }}
                            >
                              {meta.label}
                            </button>
                          )
                        })}
                        <input
                          value={editTagsInput}
                          onChange={(e) => setEditTagsInput(e.target.value)}
                          placeholder="#标签 (逗号或空格分隔)"
                          className="min-w-[120px] flex-1 rounded-lg border px-2 py-0.5 text-[11px] outline-none"
                          style={{
                            borderColor: 'var(--dp-border)',
                            background: 'var(--dp-bg-input)',
                            color: 'var(--dp-text-primary)'
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[10px]" style={{ color: 'var(--dp-text-muted)' }}>
                          ⌘/Ctrl+Enter 保存 · Esc 取消
                        </span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
                            style={{ color: 'var(--dp-text-muted)' }}
                          >
                            <X className="h-3 w-3" />
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => void saveEdit(note.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-white"
                            style={{ background: palette.primary }}
                          >
                            <Check className="h-3 w-3" />
                            保存
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {note.title && (
                        <h3
                          className="mt-2.5 text-[14.5px] font-semibold"
                          style={{ color: 'var(--dp-text-primary)' }}
                        >
                          {note.title}
                        </h3>
                      )}
                      <RichMessage
                        text={note.content}
                        className="mt-1.5 text-[12.5px] leading-relaxed"
                      />
                    </>
                  )}
                </div>

                {/* Tags & Footer Actions */}
                <div
                  className="mt-3.5 flex items-center justify-between gap-2 border-t pt-2.5"
                  style={{ borderColor: 'var(--dp-border)' }}
                >
                  <div className="flex flex-wrap gap-1">
                    {note.tags.map((tag) => {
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
                          title={isTagActive ? '点击取消标签筛选' : `按 #${tag} 筛选`}
                        >
                          #{tag}
                        </button>
                      )
                    })}
                  </div>

                  <div className="flex items-center gap-0.5 opacity-75 transition group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => void bridge.updateNote({ id: note.id, pinned: !note.pinned })}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-[var(--dp-hover-bg)]"
                      style={{ color: note.pinned ? '#FBBF24' : 'var(--dp-text-muted)' }}
                      title={note.pinned ? '取消置顶' : '置顶笔记'}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void convertToTodo(note)}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-[var(--dp-hover-bg)]"
                      style={{ color: palette.secondary }}
                      title="一键转为 30 分钟后 Todo 提醒"
                    >
                      <BellPlus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(note)}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-[var(--dp-hover-bg)]"
                      style={{ color: 'var(--dp-text-muted)' }}
                      title="编辑"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(note.content)
                        setCopiedId(note.id)
                        setTimeout(() => setCopiedId(null), 1400)
                      }}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-[var(--dp-hover-bg)]"
                      style={{ color: copiedId === note.id ? '#34D399' : 'var(--dp-text-muted)' }}
                      title="复制正文"
                    >
                      {copiedId === note.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void bridge.deleteNote(note.id)}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-rose-500/15 hover:text-rose-400"
                      style={{ color: 'var(--dp-text-muted)' }}
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
