import React, { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Calendar,
  Check,
  CheckSquare,
  Loader2,
  Pin,
  Repeat,
  Sparkles,
  StickyNote,
  Trash2,
  X
} from 'lucide-react'
import type {
  AiParsedItem,
  AppStateSnapshot,
  NoteCategory,
  TodoPriority
} from '@shared/types'
import { ACCENT_TOKENS, NOTE_CATEGORY_META } from '@shared/constants'
import { formatRepeatSummary } from '@shared/schedule'
import { getBridge } from '@renderer/lib/ipc'
import { toDatetimeLocalValue } from '@renderer/lib/time'
import { playSuccessSound } from '@renderer/lib/sound'
import { VoiceInputButton } from '@renderer/components/common/VoiceInputButton'

interface CaptureWindowAppProps {
  snapshot: AppStateSnapshot
}

const NOTE_CATEGORIES: NoteCategory[] = ['daily', 'idea', 'meeting', 'memo', 'link']
const PRIORITIES: Array<{ value: TodoPriority; label: string; color: string }> = [
  { value: 'low', label: '低', color: '#94A3B8' },
  { value: 'medium', label: '普通', color: '#38BDF8' },
  { value: 'high', label: '高', color: '#FB7185' }
]

/**
 * Global Spotlight Quick-Capture Bar (#/capture)
 * Summoned from anywhere via Alt+Shift+P or the Pet Hover Micro-Dock.
 * Supports multi-line text, slash commands (/dnd, /pet, /widget, /ghost),
 * microphone voice input, and inline-editable AI-parsed Todos & Daily Notes.
 */
export const CaptureWindowApp: React.FC<CaptureWindowAppProps> = ({ snapshot }) => {
  const { settings } = snapshot
  const [input, setInput] = useState('')
  const [parsing, setParsing] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [parsedItems, setParsedItems] = useState<AiParsedItem[]>([])
  const [lastParsedText, setLastParsedText] = useState<string>('')
  const [pinned, setPinned] = useState(false)
  const [summary, setSummary] = useState<string | null>(null)
  const [engineUsed, setEngineUsed] = useState<'llm' | 'offline' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const voiceAutoPinnedRef = useRef(false)
  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[settings.accent] ?? ACCENT_TOKENS.iris

  const handleClose = (): void => {
    voiceAutoPinnedRef.current = false
    setPinned(false)
    bridge.setCapturePinned(false)
    void bridge.closeCapture()
  }

  useEffect(() => {
    const focusInput = () => {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
    focusInput()
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        handleClose()
      }
    }
    const onVisibility = () => {
      if (document.hidden) {
        voiceAutoPinnedRef.current = false
        setPinned(false)
      }
    }
    window.addEventListener('focus', focusInput)
    window.addEventListener('keydown', onKey)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', focusInput)
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [bridge])

  const tryHandleSlashCommand = async (raw: string): Promise<boolean> => {
    const clean = raw.trim()
    if (!clean.startsWith('/')) return false
    const parts = clean.slice(1).trim().split(/\s+/)
    const cmd = (parts[0] || '').toLowerCase()
    const arg = (parts[1] || '').toLowerCase()

    if (cmd === 'dnd' || cmd === 'focus') {
      if (arg === 'off' || arg === '0') {
        await bridge.updateSettings({
          dnd: { ...settings.dnd, enabled: false, until: undefined }
        })
        setNotice('已关闭勿扰模式')
      } else {
        const m = arg.match(/^(\d+)(m|h)?$/)
        const mins = m ? Number.parseInt(m[1], 10) * (m[2] === 'h' ? 60 : 1) : 60
        const until = new Date(Date.now() + Math.min(mins, 1440) * 60_000).toISOString()
        await bridge.updateSettings({
          dnd: { ...settings.dnd, enabled: true, until }
        })
        setNotice(`已开启勿扰模式（${mins >= 60 ? `${mins / 60} 小时` : `${mins} 分钟`}）`)
      }
      setInput('')
      if (settings.soundEnabled) playSuccessSound(settings.soundVolume)
      return true
    }

    if (cmd === 'pet' || cmd === 'widget' || cmd === 'ghost') {
      await bridge.updateSettings({ displayMode: cmd })
      setNotice(
        `已切换桌面形态为：${cmd === 'pet' ? '3D 萌宠' : cmd === 'widget' ? '静态挂件' : '消息唤起'}`
      )
      setInput('')
      if (settings.soundEnabled) playSuccessSound(settings.soundVolume)
      return true
    }

    return false
  }

  const runParse = async (overrideText?: string): Promise<void> => {
    const raw = (overrideText ?? input).trim()
    if (!raw || parsing) return
    if (await tryHandleSlashCommand(raw)) return
    setParsing(true)
    setNotice(null)
    try {
      const result = await bridge.parseCapture(raw, 'auto')
      setParsedItems(result.items)
      setLastParsedText(raw)
      setSummary(result.summary)
      setEngineUsed(result.engine)
      if (result.warning) setNotice(result.warning)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '解析失败')
    } finally {
      setParsing(false)
    }
  }

  const handleQuickDirectSave = async (): Promise<void> => {
    const raw = input.trim()
    if (!raw || committing) return
    if (parsedItems.length > 0) {
      await handleCommit()
      return
    }
    if (await tryHandleSlashCommand(raw)) return
    setCommitting(true)
    try {
      await bridge.createNote({ content: raw, category: 'daily', source: 'manual' })
      if (settings.soundEnabled) playSuccessSound(settings.soundVolume)
      setInput('')
      setNotice(null)
      handleClose()
    } finally {
      setCommitting(false)
    }
  }

  const handleCommit = async (): Promise<void> => {
    if (parsedItems.length === 0 || committing) return
    setCommitting(true)
    try {
      await bridge.commitParsedItems(parsedItems)
      if (settings.soundEnabled) playSuccessSound(settings.soundVolume)
      setInput('')
      setParsedItems([])
      setLastParsedText('')
      setSummary(null)
      setNotice(null)
      handleClose()
    } finally {
      setCommitting(false)
    }
  }

  const updateParsedItem = (index: number, patch: Partial<AiParsedItem>): void => {
    setParsedItems((prev) => prev.map((it, idx) => (idx === index ? { ...it, ...patch } : it)))
  }

  const toggleItemKind = (index: number): void => {
    setParsedItems((prev) =>
      prev.map((it, idx) =>
        idx === index
          ? {
              ...it,
              kind: it.kind === 'todo' ? 'note' : 'todo',
              content: it.content || it.title
            }
          : it
      )
    )
  }

  return (
    <div className="flex h-full w-full items-start justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: -12, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
        className="dp-glass-bubble w-full overflow-hidden rounded-[24px] select-text"
      >
        {/* Specular Top Accent Line */}
        <div
          className="h-[2.5px] w-full"
          style={{ background: `linear-gradient(90deg, ${palette.primary}, ${palette.secondary})` }}
        />

        {/* Spotlight Multi-line Input Header */}
        <div className="flex items-start gap-2.5 px-4 py-3.5">
          <div
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-md"
            style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
          >
            {parsing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          </div>

          <textarea
            ref={inputRef}
            rows={input.includes('\n') || input.length > 42 ? 2 : 1}
            value={input}
            onChange={(e) => {
              const val = e.target.value
              setInput(val)
              if (parsedItems.length > 0 && val.trim() !== lastParsedText) {
                setParsedItems([])
                setLastParsedText('')
                setSummary(null)
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void handleQuickDirectSave()
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (parsedItems.length > 0 && input.trim() === lastParsedText && !parsing) {
                  void handleCommit()
                } else {
                  void runParse()
                }
              }
            }}
            placeholder="一句话记待办/笔记，或输入 /dnd 30m、/pet 快捷命令（Shift+Enter 换行）..."
            className="mt-1.5 flex-1 resize-none bg-transparent text-[14px] font-medium leading-snug outline-none placeholder:opacity-50"
            style={{ color: 'var(--dp-text-primary)' }}
          />

          <div className="flex shrink-0 items-center gap-1.5">
            <VoiceInputButton
              aiConfig={settings.ai}
              onStatus={(msg) => {
                setNotice(msg)
                if (msg && msg.includes('正在')) {
                  if (!pinned) {
                    voiceAutoPinnedRef.current = true
                    setPinned(true)
                    bridge.setCapturePinned(true)
                  }
                } else if (voiceAutoPinnedRef.current) {
                  voiceAutoPinnedRef.current = false
                  setPinned(false)
                  bridge.setCapturePinned(false)
                }
              }}
              onTranscript={(spoken) => {
                const combined = input.trim() ? `${input.trim()} ${spoken}` : spoken
                setInput(combined)
                void runParse(combined)
              }}
            />

            <button
              type="button"
              onClick={() => {
                voiceAutoPinnedRef.current = false
                const next = !pinned
                setPinned(next)
                bridge.setCapturePinned(next)
              }}
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border transition"
              style={{
                borderColor: pinned ? palette.primary : 'var(--dp-border-strong)',
                background: pinned ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)',
                color: pinned ? palette.secondary : 'var(--dp-text-muted)'
              }}
              title={
                pinned
                  ? '已钉住窗口（失焦不自动隐藏，适合 Win+H 语音听写）'
                  : '钉住窗口（防止语音听写或切换窗口时自动收起）'
              }
            >
              <Pin className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              disabled={!input.trim() || parsing}
              onClick={() => void runParse()}
              className="cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40"
              style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
            >
              {parsing ? '解析中...' : 'AI 识别'}
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition hover:bg-[var(--dp-hover-bg)]"
              style={{ color: 'var(--dp-text-muted)' }}
              title="关闭 (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Status / Fallback Notice */}
        {notice && (
          <div
            className="mx-4 mb-2 rounded-xl border px-3 py-2 text-[11.5px]"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-bg-input)',
              color: 'var(--dp-text-secondary)'
            }}
          >
            {notice}
          </div>
        )}

        {/* Inline-Editable Parsed Preview Cards */}
        {parsedItems.length > 0 ? (
          <div className="border-t px-4 py-3 space-y-2.5" style={{ borderColor: 'var(--dp-border)' }}>
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="font-medium" style={{ color: 'var(--dp-text-secondary)' }}>
                {summary}
              </span>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
              >
                {engineUsed === 'llm' ? `AI 模型 · ${settings.ai.llmModel}` : '本地智能引擎'}
              </span>
            </div>

            <div className="dp-scroll max-h-[235px] space-y-2 pr-1">
              {parsedItems.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-start justify-between gap-2.5 rounded-2xl border p-3"
                  style={{ borderColor: 'var(--dp-border)', background: 'var(--dp-bg-input)' }}
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleItemKind(idx)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition hover:brightness-110"
                        style={{
                          background:
                            item.kind === 'todo'
                              ? 'rgba(99,102,241,0.18)'
                              : 'rgba(16,185,129,0.18)',
                          color: item.kind === 'todo' ? palette.secondary : '#34D399'
                        }}
                        title="点击切换为 待办 / 随手记"
                      >
                        {item.kind === 'todo' ? (
                          <CheckSquare className="h-3 w-3" />
                        ) : (
                          <StickyNote className="h-3 w-3" />
                        )}
                        {item.kind === 'todo' ? '待办提醒' : '日常随手记'}
                      </button>

                      {item.kind === 'todo' && item.repeat && item.repeat !== 'none' && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                          style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
                        >
                          <Repeat className="h-2.5 w-2.5" />
                          {formatRepeatSummary({
                            repeat: item.repeat,
                            repeatIntervalMinutes: item.repeatIntervalMinutes,
                            cronExpression: item.cronExpression
                          })}
                        </span>
                      )}

                      {item.kind === 'todo' && (
                        <div className="flex items-center gap-1">
                          {PRIORITIES.map((p) => (
                            <button
                              key={p.value}
                              type="button"
                              onClick={() => updateParsedItem(idx, { priority: p.value })}
                              className="cursor-pointer rounded-full px-1.5 py-0.5 text-[10px] font-medium transition"
                              style={{
                                background:
                                  (item.priority ?? 'medium') === p.value
                                    ? `${p.color}28`
                                    : 'var(--dp-bg-surface)',
                                color:
                                  (item.priority ?? 'medium') === p.value
                                    ? p.color
                                    : 'var(--dp-text-muted)'
                              }}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {item.kind === 'note' && (
                        <select
                          value={item.category ?? 'daily'}
                          onChange={(e) =>
                            updateParsedItem(idx, { category: e.target.value as NoteCategory })
                          }
                          className="cursor-pointer rounded-full border px-2 py-0.5 text-[10px] font-medium outline-none"
                          style={{
                            borderColor: 'var(--dp-border)',
                            background: 'var(--dp-bg-surface)',
                            color: NOTE_CATEGORY_META[item.category ?? 'daily'].color
                          }}
                        >
                          {NOTE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {NOTE_CATEGORY_META[cat].label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    {/* Inline editable title */}
                    <input
                      value={item.title}
                      onChange={(e) => updateParsedItem(idx, { title: e.target.value })}
                      className="w-full rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-[13px] font-semibold outline-none focus:border-[var(--dp-border-strong)] focus:bg-[var(--dp-bg-surface)]"
                      style={{ color: 'var(--dp-text-primary)' }}
                    />

                    {/* Inline editable datetime for todos */}
                    {item.kind === 'todo' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1 text-[10.5px]" style={{ color: 'var(--dp-text-muted)' }}>
                          <Calendar className="h-3 w-3" />
                          <input
                            type="datetime-local"
                            value={toDatetimeLocalValue(item.remindAt)}
                            onChange={(e) =>
                              updateParsedItem(idx, {
                                remindAt: e.target.value
                                  ? new Date(e.target.value).toISOString()
                                  : undefined
                              })
                            }
                            className="rounded-lg border px-2 py-0.5 text-[10.5px] outline-none"
                            style={{
                              borderColor: 'var(--dp-border)',
                              background: 'var(--dp-bg-surface)',
                              color: 'var(--dp-text-secondary)'
                            }}
                          />
                        </label>
                      </div>
                    )}

                    {item.content && item.content !== item.title && (
                      <p className="px-1 text-xs" style={{ color: 'var(--dp-text-secondary)' }}>
                        {item.content}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setParsedItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="cursor-pointer rounded-lg p-1 hover:bg-rose-500/15 hover:text-rose-400"
                    style={{ color: 'var(--dp-text-muted)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                可直接修改标题/时间/优先级 · 按 Enter 或 Cmd/Ctrl+Enter 保存
              </span>
              <button
                type="button"
                disabled={committing}
                onClick={() => void handleCommit()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110"
                style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
              >
                <Check className="h-3.5 w-3.5" />
                确认保存 ({parsedItems.length})
              </button>
            </div>
          </div>
        ) : (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-[11px]"
            style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-muted)' }}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span>示例：</span>
              {[
                '每天10点到18点每半小时提醒喝水',
                '明天上午10点产品评审，顺便记一下要确认回调字段',
                '/dnd 30m'
              ].map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setInput(sample)
                    void runParse(sample)
                  }}
                  className="cursor-pointer rounded-lg border px-2 py-0.5 transition hover:brightness-125"
                  style={{
                    borderColor: 'var(--dp-border)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-secondary)'
                  }}
                >
                  {sample}
                </button>
              ))}
            </div>
            <span>Cmd/Ctrl+Enter 直存随手记 · {settings.globalShortcut}</span>
          </div>
        )}
      </motion.div>
    </div>
  )
}
