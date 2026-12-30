import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Mic, Square } from 'lucide-react'
import type { AiConfig } from '@shared/types'
import { getBridge } from '@renderer/lib/ipc'

interface VoiceInputButtonProps {
  aiConfig: AiConfig
  onTranscript: (text: string) => void
  onStatus?: (message: string | null) => void
  size?: 'sm' | 'md'
}

interface WebSpeechRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

/**
 * Pragmatic Dual-Mode Microphone Button:
 * 1) If user configured an OpenAI-compatible STT model (e.g. whisper-1 or SenseVoiceSmall),
 *    records clean microphone audio via MediaRecorder -> transcribes via AI provider -> hands to fast LLM polish.
 * 2) Otherwise attempts built-in SpeechRecognition and falls back cleanly with OS dictation shortcut hint (Win+H / Fn x2).
 */
export const VoiceInputButton: React.FC<VoiceInputButtonProps> = ({
  aiConfig,
  onTranscript,
  onStatus,
  size = 'md'
}) => {
  const [state, setState] = useState<'idle' | 'recording' | 'transcribing'>('idle')
  const [level, setLevel] = useState(0)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const mountedRef = useRef(true)
  const chunksRef = useRef<Blob[]>([])
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef<number | null>(null)
  const speechRef = useRef<WebSpeechRecognition | null>(null)

  const bridge = useMemo(() => getBridge(), [])
  const hasCloudStt = Boolean(aiConfig.llmBaseUrl?.trim() && aiConfig.sttModel?.trim())

  const cleanupMedia = (): void => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current
      audioCtxRef.current = null
      void ctx.close().catch(() => undefined)
    }
    if (mountedRef.current) setLevel(0)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.onstop = null
        try {
          mediaRecorderRef.current.stop()
        } catch {
          // ignore
        }
      }
      mediaRecorderRef.current = null
      cleanupMedia()
      if (speechRef.current) {
        speechRef.current.onend = null
        speechRef.current.onerror = null
        speechRef.current.onresult = null
        try {
          speechRef.current.stop()
        } catch {
          // ignore
        }
        speechRef.current = null
      }
    }
  }, [])

  const stopRecording = (): void => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
      return
    }
    if (speechRef.current) {
      speechRef.current.stop()
      speechRef.current = null
      setState('idle')
      onStatus?.(null)
    }
  }

  const startRecording = async (): Promise<void> => {
    onStatus?.(null)

    if (hasCloudStt) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        streamRef.current = stream
        chunksRef.current = []

        // Live microphone volume feedback
        const audioCtx = new AudioContext()
        audioCtxRef.current = audioCtx
        const src = audioCtx.createMediaStreamSource(stream)
        const analyser = audioCtx.createAnalyser()
        analyser.fftSize = 256
        src.connect(analyser)
        const data = new Uint8Array(analyser.frequencyBinCount)
        const tick = () => {
          if (!mountedRef.current || !streamRef.current) return
          analyser.getByteTimeDomainData(data)
          let sum = 0
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128
            sum += v * v
          }
          setLevel(Math.min(1, Math.sqrt(sum / data.length) * 5))
          rafRef.current = requestAnimationFrame(tick)
        }
        tick()

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm'
        const recorder = new MediaRecorder(stream, { mimeType })
        mediaRecorderRef.current = recorder

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunksRef.current.push(ev.data)
        }
        recorder.onerror = () => {
          cleanupMedia()
          mediaRecorderRef.current = null
          if (mountedRef.current) {
            setState('idle')
            onStatus?.('麦克风录音异常中断，请重试')
          }
        }
        recorder.onstop = async () => {
          cleanupMedia()
          mediaRecorderRef.current = null
          if (!mountedRef.current) return
          setState('transcribing')
          onStatus?.('正在语音转写并交给 AI 小模型纠错拆解...')
          try {
            const blob = new Blob(chunksRef.current, { type: mimeType })
            const arr = new Uint8Array(await blob.arrayBuffer())
            const result = await bridge.transcribeAudio(arr, mimeType)
            if (!mountedRef.current) return
            if (result.ok && result.text) {
              onStatus?.(null)
              onTranscript(result.text)
            } else {
              onStatus?.(result.error || '未识别到有效语音内容')
            }
          } catch (err) {
            if (mountedRef.current) {
              onStatus?.(err instanceof Error ? err.message : '语音转写失败')
            }
          } finally {
            if (mountedRef.current) setState('idle')
          }
        }

        recorder.start()
        setState('recording')
        onStatus?.('正在聆听麦克风... 再次点击停止并自动 AI 纠错')
        return
      } catch (err) {
        cleanupMedia()
        onStatus?.(
          `无法打开麦克风：${err instanceof Error ? err.message : String(err)}`
        )
        return
      }
    }

    // Fallback: browser SpeechRecognition + helpful native OS dictation tip
    const w = window as unknown as {
      SpeechRecognition?: new () => WebSpeechRecognition
      webkitSpeechRecognition?: new () => WebSpeechRecognition
    }
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition
    if (!Ctor) {
      onStatus?.(
        '提示：按 Win+H (Windows) 或双击 Fn (Mac) 直接开启系统原生语音听写，再按回车让 AI 秒级纠错；或在「设置」中填入语音转写模型启用内置录音。'
      )
      return
    }

    try {
      const recognition = new Ctor()
      recognition.lang = 'zh-CN'
      recognition.continuous = false
      recognition.interimResults = false
      speechRef.current = recognition

      let hadErrorOrResult = false
      recognition.onresult = (event) => {
        hadErrorOrResult = true
        const transcript = event.results?.[0]?.[0]?.transcript?.trim()
        if (transcript) {
          onStatus?.(null)
          onTranscript(transcript)
        }
      }
      recognition.onerror = (ev) => {
        hadErrorOrResult = true
        speechRef.current = null
        if (!mountedRef.current) return
        setState('idle')
        if (ev.error === 'network' || ev.error === 'service-not-allowed') {
          onStatus?.(
            '内置浏览器语音服务受网络限制。推荐直接按 Win+H (Windows) / 双击 Fn (Mac) 听写后由 AI 修正，或在「偏好设置」填写免费语音转写模型（如 SenseVoiceSmall）。'
          )
        } else {
          onStatus?.(`语音识别提示：${ev.error}`)
        }
      }
      recognition.onend = () => {
        speechRef.current = null
        if (!mountedRef.current) return
        setState('idle')
        if (!hadErrorOrResult) {
          onStatus?.(null)
        }
      }

      recognition.start()
      setState('recording')
      onStatus?.('正在监听语音... 说完自动交给 AI 纠错拆解')
    } catch {
      setState('idle')
      onStatus?.('请按 Win+H (Windows) 或双击 Fn (Mac) 语音听写，再由 AI 一键纠错拆解')
    }
  }

  const dim = size === 'sm' ? 'h-8 w-8' : 'h-9 w-9'

  return (
    <button
      type="button"
      disabled={state === 'transcribing'}
      onClick={() => (state === 'recording' ? stopRecording() : void startRecording())}
      className={`relative flex ${dim} shrink-0 cursor-pointer items-center justify-center rounded-xl border transition active:scale-95 disabled:opacity-60`}
      style={{
        borderColor: state === 'recording' ? '#FB7185' : 'var(--dp-border-strong)',
        background:
          state === 'recording' ? 'rgba(244,63,94,0.18)' : 'var(--dp-bg-input)',
        color: state === 'recording' ? '#FB7185' : 'var(--dp-text-secondary)',
        boxShadow:
          state === 'recording'
            ? `0 0 ${Math.round(8 + level * 18)}px rgba(244,63,94,0.45)`
            : undefined
      }}
      title={
        state === 'recording'
          ? '停止录音并 AI 纠错解析'
          : hasCloudStt
            ? `麦克风语音录入 (${aiConfig.sttModel}) → AI 自动纠错拆解`
            : '麦克风语音录入（支持系统听写 Win+H / Fn×2 + AI 纠错）'
      }
    >
      {state === 'transcribing' ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : state === 'recording' ? (
        <Square className="h-3.5 w-3.5 fill-current" />
      ) : (
        <Mic className="h-4 w-4" />
      )}
    </button>
  )
}
