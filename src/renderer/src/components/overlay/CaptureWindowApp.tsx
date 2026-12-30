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
import type { AiParsedItem, AppStateSnapshot } from '@shared/types'
import { ACCENT_TOKENS, NOTE_CATEGORY_META } from '@shared/constants'
import { formatRepeatSummary } from '@shared/schedule'
import { getBridge } from '@renderer/lib/ipc'
import { formatScheduleTime } from '@renderer/lib/time'
import { playSuccessSound } from '@renderer/lib/sound'
import { VoiceInputButton } from '@renderer/components/common/VoiceInputButton'

interface CaptureWindowAppProps {
  snapshot: AppStateSnapshot
}

/**
 * Global Spotlight Quick-Capture Bar (#/capture)
 * Summoned from anywhere via Alt+Shift+P or the Pet Hover Micro-Dock.
 * Supports natural text OR microphone input -> instant AI correction & split into Todos + Daily Notes!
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

  const inputRef = useRef<HTMLInputElement>(null)
  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[settings.accent] ?? ACCENT_TOKENS.iris

  useEffect(() => {
    const focusInput = () => {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
    focusInput()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void bridge.closeCapture()
      }
    }
    window.addEventListener('focus', focusInput)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('focus', focusInput)
      window.removeEventListener('keydown', onKey)
    }
  }, [bridge])

  const runParse = async (overrideText?: string): Promise<void> => {
    const raw = (overrideText ?? input).trim()
    if (!raw || parsing) return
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
      setPinned(false)
      bridge.setCapturePinned(false)
      await bridge.closeCapture()
    } finally {
      setCommitting(false)
    }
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

        {/* Spotlight Input Header */}
        <div className="flex items-center gap-2.5 px-4 py-3.5">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-md"
            style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
          >
            {parsing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          </div>

          <input
            ref={inputRef}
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
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (parsedItems.length > 0 && input.trim() === lastParsedText && !parsing) {
                  void handleCommit()
                } else {
                  void runParse()
                }
              }
            }}
            placeholder="一句话记待办或随手记，如：明天下午3点提醒发周报，顺便记下新接口方案..."
            className="flex-1 bg-transparent text-[14.5px] font-medium outline-none placeholder:opacity-50"
            style={{ color: 'var(--dp-text-primary)' }}
          />

          <VoiceInputButton
            aiConfig={settings.ai}
            onStatus={(msg) => {
              setNotice(msg)
              if (msg && msg.includes('正在')) {
                setPinned(true)
                bridge.setCapturePinned(true)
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
            title={pinned ? '已钉住窗口（失焦不自动隐藏，适合 Win+H 语音听写）' : '钉住窗口（防止语音听写或切换窗口时自动收起）'}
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
            onClick={() => void bridge.closeCapture()}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition hover:bg-white/10"
            style={{ color: 'var(--dp-text-muted)' }}
            title="关闭 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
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

        {/* Parsed Preview Cards */}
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

            <div className="dp-scroll max-h-[210px] space-y-2 pr-1">
              {parsedItems.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-start justify-between gap-3 rounded-2xl border p-3"
                  style={{ borderColor: 'var(--dp-border)', background: 'var(--dp-bg-input)' }}
                >
                  <div className="min-w-0 flex-1">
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

                      {item.kind === 'todo' && item.remindAt && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px]"
                          style={{ background: 'var(--dp-bg-surface)', color: 'var(--dp-text-secondary)' }}
                        >
                          <Calendar className="h-2.5 w-2.5" />
                          {formatScheduleTime(item.remindAt)}
                        </span>
                      )}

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

                      {item.kind === 'note' && item.category && (
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                          style={{
                            background: `${NOTE_CATEGORY_META[item.category].color}22`,
                            color: NOTE_CATEGORY_META[item.category].color
                          }}
                        >
                          {NOTE_CATEGORY_META[item.category].label}
                        </span>
                      )}
                    </div>

                    <div
                      className="mt-1.5 text-[13px] font-semibold"
                      style={{ color: 'var(--dp-text-primary)' }}
                    >
                      {item.title}
                    </div>
                    {item.content && item.content !== item.title && (
                      <p className="mt-0.5 text-xs" style={{ color: 'var(--dp-text-secondary)' }}>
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
                点击卡片左上标签可切换「待办 / 随手记」· 按 Enter 一键保存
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
                '15分钟后提醒我喝水休息',
                '明天上午10点产品评审，顺便记一下要确认回调字段',
                '灵感：桌宠可以做一个赛博薄荷猫'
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
            <span>全局快捷键 {settings.globalShortcut}</span>
          </div>
        )}
      </motion.div>
    </div>
  )
}
