import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Keyboard,
  Loader2,
  RefreshCw,
  Shield,
  Terminal,
  Volume2,
  XCircle
} from 'lucide-react'
import type { AiConfig, AppStateSnapshot, PythonEnvInfo, ThemeMode } from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { playNotificationChime } from '@renderer/lib/sound'

interface SettingsViewProps {
  snapshot: AppStateSnapshot
}

const LLM_PROVIDER_PRESETS: Array<{
  label: string
  baseUrl: string
  model: string
  sttModel: string
}> = [
  {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    sttModel: 'whisper-1'
  },
  {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    sttModel: ''
  },
  {
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-turbo',
    sttModel: ''
  },
  {
    label: '硅基流动 (含免费语音)',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-7B-Instruct',
    sttModel: 'FunAudioLLM/SenseVoiceSmall'
  },
  {
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    sttModel: ''
  },
  {
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    sttModel: ''
  }
]

export const SettingsView: React.FC<SettingsViewProps> = ({ snapshot }) => {
  const { settings, dataDir, version, gateway, shortcutError } = snapshot
  const [portDraft, setPortDraft] = useState(String(settings.gatewayPort))
  const [portFeedback, setPortFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const [shortcutDraft, setShortcutDraft] = useState(settings.globalShortcut)
  const [shortcutSaved, setShortcutSaved] = useState(false)
  const [showToken, setShowToken] = useState(false)
  const [copiedToken, setCopiedToken] = useState(false)

  // Python runtime settings
  const [pythonPathDraft, setPythonPathDraft] = useState(settings.pythonPath ?? '')
  const [scriptTimeoutDraft, setScriptTimeoutDraft] = useState(
    String(settings.scriptDefaultTimeoutSeconds ?? 60)
  )
  const [pythonSaved, setPythonSaved] = useState(false)
  const [detectingPython, setDetectingPython] = useState(false)
  const [pythonInfo, setPythonInfo] = useState<PythonEnvInfo | null>(null)

  // AI Configuration draft state (only syncs when persisted AI config actually changes, never wiped by unrelated broadcasts!)
  const [aiDraft, setAiDraft] = useState<AiConfig>(settings.ai)
  const lastSyncedAiJsonRef = useRef<string>(JSON.stringify(settings.ai))
  const [showLlmKey, setShowLlmKey] = useState(false)
  const [savingAi, setSavingAi] = useState(false)
  const [savedAiToast, setSavedAiToast] = useState(false)
  const [testingLlm, setTestingLlm] = useState(false)
  const [llmTestResult, setLlmTestResult] = useState<{
    ok: boolean
    text: string
  } | null>(null)

  const persistedAiJson = useMemo(() => JSON.stringify(settings.ai), [settings.ai])
  const isAiDirty = useMemo(() => JSON.stringify(aiDraft) !== persistedAiJson, [aiDraft, persistedAiJson])

  useEffect(() => {
    if (persistedAiJson !== lastSyncedAiJsonRef.current) {
      lastSyncedAiJsonRef.current = persistedAiJson
      setAiDraft(settings.ai)
    }
  }, [persistedAiJson, settings.ai])

  useEffect(() => {
    setPortDraft(String(settings.gatewayPort))
  }, [settings.gatewayPort])

  useEffect(() => {
    setShortcutDraft(settings.globalShortcut)
  }, [settings.globalShortcut])

  useEffect(() => {
    setPythonPathDraft(settings.pythonPath ?? '')
  }, [settings.pythonPath])

  useEffect(() => {
    setScriptTimeoutDraft(String(settings.scriptDefaultTimeoutSeconds ?? 60))
  }, [settings.scriptDefaultTimeoutSeconds])

  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[settings.accent] ?? ACCENT_TOKENS.iris

  const applyPort = async (): Promise<void> => {
    setPortFeedback(null)
    const parsed = Number.parseInt(portDraft.trim(), 10)
    if (!Number.isFinite(parsed) || parsed < 1024 || parsed > 65535) {
      setPortFeedback({ ok: false, text: '端口号必须为 1024 – 65535 之间的整数' })
      return
    }
    const nextSnap = await bridge.updateSettings({ gatewayPort: parsed })
    if (nextSnap.gateway.running) {
      setPortFeedback({
        ok: true,
        text: `网关已切换至 ${nextSnap.gateway.host}:${nextSnap.gateway.port}`
      })
    } else {
      setPortFeedback({ ok: false, text: nextSnap.gateway.error || '端口启动失败' })
    }
  }

  const applyShortcut = async (): Promise<void> => {
    setShortcutSaved(false)
    const nextSnap = await bridge.updateSettings({ globalShortcut: shortcutDraft.trim() })
    if (!nextSnap.shortcutError) {
      setShortcutSaved(true)
      setTimeout(() => setShortcutSaved(false), 1800)
    }
  }

  const saveAiConfig = async (): Promise<void> => {
    setSavingAi(true)
    try {
      await bridge.updateSettings({ ai: aiDraft })
      lastSyncedAiJsonRef.current = JSON.stringify(aiDraft)
      setSavedAiToast(true)
      setTimeout(() => setSavedAiToast(false), 1800)
    } finally {
      setSavingAi(false)
    }
  }

  const handleTestLlm = async (): Promise<void> => {
    setTestingLlm(true)
    setLlmTestResult(null)
    try {
      const res = await bridge.testLlmConnection(aiDraft)
      if (res.ok) {
        if (isAiDirty) {
          await bridge.updateSettings({ ai: aiDraft })
          lastSyncedAiJsonRef.current = JSON.stringify(aiDraft)
        }
        setLlmTestResult({
          ok: true,
          text: `连通成功 (${res.latencyMs}ms · ${res.model} · 已自动保存)`
        })
      } else {
        setLlmTestResult({ ok: false, text: res.error || '连通测试失败' })
      }
    } finally {
      setTestingLlm(false)
    }
  }

  const handleDetectPython = async (): Promise<void> => {
    setDetectingPython(true)
    try {
      const info = await bridge.detectPython(pythonPathDraft.trim() || undefined)
      setPythonInfo(info)
    } finally {
      setDetectingPython(false)
    }
  }

  const savePythonSettings = async (): Promise<void> => {
    const parsedTimeout = Number.parseInt(scriptTimeoutDraft.trim(), 10)
    const safeTimeout =
      Number.isFinite(parsedTimeout) && parsedTimeout >= 5 && parsedTimeout <= 3600
        ? parsedTimeout
        : 60
    await bridge.updateSettings({
      pythonPath: pythonPathDraft.trim(),
      scriptDefaultTimeoutSeconds: safeTimeout
    })
    setScriptTimeoutDraft(String(safeTimeout))
    setPythonSaved(true)
    setTimeout(() => setPythonSaved(false), 1800)
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
          偏好设置与 AI 服务配置
        </h1>
        <p className="mt-1 text-[13px]" style={{ color: 'var(--dp-text-secondary)' }}>
          配置 OpenAI 兼容 AI 供应商与模型，管理外观主题、窗口行为、提示音效与本地网关安全。
        </p>
      </div>

      {/* AI Provider & Model Settings */}
      <div className="dp-glass-card rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4" style={{ color: palette.secondary }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              AI 对话模型与智能解析配置（OpenAI 兼容协议）
            </h2>
            {isAiDirty && (
              <span className="rounded-full bg-amber-500/18 px-2 py-0.5 text-[10.5px] font-medium text-amber-400">
                有未保存修改
              </span>
            )}
          </div>
          <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
            用于语音/自然语言纠错拆解 Todo、整理随手记、AI 生成 3D 形象
          </span>
        </div>

        {/* One-Click Provider Presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
            快速填入预设：
          </span>
          {LLM_PROVIDER_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() =>
                setAiDraft((prev) => ({
                  ...prev,
                  llmBaseUrl: preset.baseUrl,
                  llmModel: preset.model,
                  sttModel: preset.sttModel
                }))
              }
              className="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:brightness-125"
              style={{
                borderColor:
                  aiDraft.llmBaseUrl === preset.baseUrl ? palette.primary : 'var(--dp-border)',
                background:
                  aiDraft.llmBaseUrl === preset.baseUrl
                    ? 'var(--dp-accent-soft)'
                    : 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              AI 供应商地址 (Base URL)
            </label>
            <input
              value={aiDraft.llmBaseUrl}
              onChange={(e) => setAiDraft({ ...aiDraft, llmBaseUrl: e.target.value })}
              placeholder="https://api.openai.com/v1"
              className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              API Key（仅保存在本机配置文件，本地 Ollama 可留空）
            </label>
            <div className="flex gap-2">
              <input
                type={showLlmKey ? 'text' : 'password'}
                value={aiDraft.llmApiKey}
                onChange={(e) => setAiDraft({ ...aiDraft, llmApiKey: e.target.value })}
                placeholder="sk-..."
                className="flex-1 rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              />
              <button
                type="button"
                onClick={() => setShowLlmKey((s) => !s)}
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-secondary)'
                }}
              >
                {showLlmKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              对话 / 纠错小模型名称 (Model)
            </label>
            <input
              value={aiDraft.llmModel}
              onChange={(e) => setAiDraft({ ...aiDraft, llmModel: e.target.value })}
              placeholder="gpt-4o-mini / deepseek-chat / qwen-turbo"
              className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              语音转写模型（可选，用于麦克风一键录音转文字）
            </label>
            <input
              value={aiDraft.sttModel}
              onChange={(e) => setAiDraft({ ...aiDraft, sttModel: e.target.value })}
              placeholder="可选：whisper-1 或 FunAudioLLM/SenseVoiceSmall"
              className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
          </div>
        </div>

        {/* Save & Test Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="min-w-0 flex-1">
            {llmTestResult && (
              <div
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                style={{
                  background: llmTestResult.ok ? 'rgba(16,185,129,0.16)' : 'rgba(244,63,94,0.16)',
                  color: llmTestResult.ok ? '#34D399' : '#FB7185'
                }}
              >
                {llmTestResult.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate">{llmTestResult.text}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={testingLlm}
              onClick={() => void handleTestLlm()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:brightness-110 disabled:opacity-50"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            >
              {testingLlm ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              测试 AI 连通性
            </button>
            <button
              type="button"
              disabled={savingAi}
              onClick={() => void saveAiConfig()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110"
              style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
            >
              {savedAiToast ? <Check className="h-3.5 w-3.5" /> : null}
              {savedAiToast ? '已保存 AI 配置' : '保存 AI 配置'}
            </button>
          </div>
        </div>
      </div>

      {/* Python Script Runtime Settings */}
      <div className="dp-glass-card rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4" style={{ color: '#34D399' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              Python 定时脚本运行环境
            </h2>
          </div>
          <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
            用于定时任务联动执行本地 .py 文件或内联 Python 代码
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
          <div className="md:col-span-9">
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              默认 Python 解释器路径（留空自动探测系统 python3 / python，也可指定 venv/conda 路径）
            </label>
            <div className="flex gap-2">
              <input
                value={pythonPathDraft}
                onChange={(e) => setPythonPathDraft(e.target.value)}
                placeholder="留空自动探测，例如：/opt/homebrew/bin/python3 或 ~/.venv/bin/python"
                className="flex-1 rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              />
              <button
                type="button"
                onClick={async () => {
                  const picked = await bridge.pickPythonInterpreter()
                  if (picked) setPythonPathDraft(picked)
                }}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition hover:brightness-110"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                浏览
              </button>
            </div>
          </div>

          <div className="md:col-span-3">
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              默认脚本超时（秒）
            </label>
            <input
              type="number"
              min={5}
              max={3600}
              value={scriptTimeoutDraft}
              onChange={(e) => setScriptTimeoutDraft(e.target.value)}
              className="dp-tabular w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="min-w-0 flex-1">
            {pythonInfo && (
              <div
                className="inline-flex max-w-full items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                style={{
                  background: pythonInfo.available ? 'rgba(16,185,129,0.16)' : 'rgba(244,63,94,0.16)',
                  color: pythonInfo.available ? '#34D399' : '#FB7185'
                }}
              >
                {pythonInfo.available ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate font-mono text-[11.5px]">
                  {pythonInfo.available
                    ? `${pythonInfo.version} · ${pythonInfo.resolvedPath || pythonInfo.command}`
                    : pythonInfo.error}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={detectingPython}
              onClick={() => void handleDetectPython()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:brightness-110 disabled:opacity-50"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            >
              {detectingPython ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              检测 Python 环境
            </button>
            <button
              type="button"
              onClick={() => void savePythonSettings()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-md transition hover:brightness-110"
              style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
            >
              {pythonSaved ? <Check className="h-3.5 w-3.5" /> : null}
              {pythonSaved ? '已保存' : '保存设置'}
            </button>
          </div>
        </div>
      </div>

      {/* Appearance & Window Behavior */}
      <div className="dp-glass-card rounded-3xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              界面主题
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--dp-text-muted)' }}>
              深色与浅色液态玻璃主题同时作用于桌面气泡、快捷浮窗与控制台。
            </p>
          </div>
          <div
            className="flex items-center gap-1 rounded-xl p-1"
            style={{ background: 'var(--dp-bg-input)' }}
          >
            {(
              [
                { id: 'dark', label: '深色' },
                { id: 'light', label: '浅色' },
                { id: 'system', label: '跟随系统' }
              ] as Array<{ id: ThemeMode; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => void bridge.updateSettings({ theme: t.id })}
                className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition"
                style={{
                  background: settings.theme === t.id ? palette.primary : 'transparent',
                  color: settings.theme === t.id ? '#FFFFFF' : 'var(--dp-text-secondary)'
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <ToggleRow
          title="桌面挂件始终置顶"
          description="确保强提醒气泡与萌宠始终悬浮在其他应用窗口之上，不被遮挡。"
          checked={settings.alwaysOnTop}
          accent={palette.primary}
          onChange={(v) => void bridge.updateSettings({ alwaysOnTop: v })}
        />

        <ToggleRow
          title="开机自动启动"
          description="打包安装后随系统登录自动常驻系统托盘，持续接收通知与待办提醒。"
          checked={settings.launchAtLogin}
          accent={palette.primary}
          onChange={(v) => void bridge.updateSettings({ launchAtLogin: v })}
        />

        <div
          className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"
          style={{ borderColor: 'var(--dp-border)' }}
        >
          <div className="flex items-center gap-2.5">
            <Keyboard className="h-4 w-4" style={{ color: palette.secondary }} />
            <div>
              <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                全局快捷唤起「AI 桌面速记浮窗」
              </div>
              <div className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                例如 Alt+Shift+P 或 CommandOrControl+Shift+P
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={shortcutDraft}
              onChange={(e) => setShortcutDraft(e.target.value)}
              className="w-44 rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
              style={{
                borderColor: shortcutError ? '#FB7185' : 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
            <button
              type="button"
              onClick={() => void applyShortcut()}
              className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold text-white"
              style={{ background: palette.primary }}
            >
              {shortcutSaved ? '已生效' : '保存'}
            </button>
          </div>
          {shortcutError && (
            <p className="w-full text-[11.5px] text-rose-400">{shortcutError}</p>
          )}
        </div>
      </div>

      {/* Sound Settings */}
      <div className="dp-glass-card rounded-3xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Volume2 className="h-4 w-4" style={{ color: palette.secondary }} />
          <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
            声音提醒反馈
          </h2>
        </div>

        <ToggleRow
          title="开启细腻提示音"
          description="收到强提醒或轻点萌宠时播放清脆的合成提示音。"
          checked={settings.soundEnabled}
          accent={palette.primary}
          onChange={(v) => void bridge.updateSettings({ soundEnabled: v })}
        />

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 min-w-[200px]">
            <div className="flex items-center justify-between text-xs">
              <span style={{ color: 'var(--dp-text-secondary)' }}>提示音量</span>
              <span className="dp-tabular font-mono" style={{ color: palette.secondary }}>
                {Math.round(settings.soundVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.soundVolume}
              onChange={(e) =>
                void bridge.updateSettings({ soundVolume: Number.parseFloat(e.target.value) })
              }
              className="mt-1.5 w-full accent-indigo-500 cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-1.5">
            {(['normal', 'high', 'urgent'] as const).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => playNotificationChime(level, settings.soundVolume)}
                className="cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:brightness-110"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              >
                试听{level === 'normal' ? '普通' : level === 'high' ? '重要' : '紧急'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Gateway & Security */}
      <div className="dp-glass-card rounded-3xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4" style={{ color: palette.primary }} />
          <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
            本地推送网关与鉴权
          </h2>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              网关监听范围（内网 / 本机）
            </div>
            <div className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              选择 0.0.0.0 可供局域网内其他电脑、Docker、WSL 或内网穿透服务直接推送提醒。
            </div>
          </div>
          <div
            className="flex items-center gap-1 rounded-xl p-1"
            style={{ background: 'var(--dp-bg-input)' }}
          >
            {(
              [
                { id: '0.0.0.0', label: '0.0.0.0 (支持内网)' },
                { id: '127.0.0.1', label: '127.0.0.1 (仅本机)' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => void bridge.updateSettings({ gatewayHost: opt.id })}
                className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition"
                style={{
                  background: (settings.gatewayHost ?? '0.0.0.0') === opt.id ? palette.primary : 'transparent',
                  color: (settings.gatewayHost ?? '0.0.0.0') === opt.id ? '#FFFFFF' : 'var(--dp-text-secondary)'
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"
          style={{ borderColor: 'var(--dp-border)' }}
        >
          <div>
            <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              HTTP 监听端口
            </div>
            <div className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              当前监听 {gateway.host}:{gateway.port}，更改后自动平滑重启网关。
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={portDraft}
              onChange={(e) => setPortDraft(e.target.value)}
              className="dp-tabular w-28 rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-bg-input)',
                color: 'var(--dp-text-primary)'
              }}
            />
            <button
              type="button"
              onClick={() => void applyPort()}
              className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold text-white"
              style={{ background: palette.primary }}
            >
              应用端口
            </button>
          </div>
          {(portFeedback || gateway.error) && (
            <p
              className="w-full text-[11.5px]"
              style={{
                color: portFeedback?.ok && !gateway.error ? '#34D399' : '#FB7185'
              }}
            >
              {portFeedback?.text || gateway.error}
            </p>
          )}
        </div>

        <ToggleRow
          title="启用 Bearer API Token 校验"
          description="开启后外部请求必须携带 Authorization: Bearer <token> 或 X-DeskPulse-Token 请求头。"
          checked={settings.gatewayAuthEnabled}
          accent={palette.primary}
          onChange={(v) => void bridge.updateSettings({ gatewayAuthEnabled: v })}
        />

        <div className="flex flex-wrap items-center gap-2">
          <input
            readOnly
            type={showToken ? 'text' : 'password'}
            value={settings.gatewayToken}
            className="flex-1 min-w-[220px] rounded-xl border px-3 py-2 font-mono text-xs outline-none"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-bg-input)',
              color: 'var(--dp-text-primary)'
            }}
          />
          <button
            type="button"
            onClick={() => setShowToken((s) => !s)}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-bg-input)',
              color: 'var(--dp-text-secondary)'
            }}
            title={showToken ? '隐藏 Token' : '显示 Token'}
          >
            {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(settings.gatewayToken)
              setCopiedToken(true)
              setTimeout(() => setCopiedToken(false), 1500)
            }}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-medium"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-bg-input)',
              color: 'var(--dp-text-primary)'
            }}
          >
            {copiedToken ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            复制
          </button>
          <button
            type="button"
            onClick={() => void bridge.regenerateToken()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-medium"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-bg-input)',
              color: 'var(--dp-text-secondary)'
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重置密钥
          </button>
        </div>
      </div>

      {/* Data Directory & Version */}
      <div className="dp-glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="min-w-0">
          <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
            本地数据目录 · DeskPulse v{version}
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
            {dataDir || '本地持久化存储'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void bridge.openDataDir()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:brightness-110"
          style={{
            borderColor: 'var(--dp-border-strong)',
            background: 'var(--dp-bg-input)',
            color: 'var(--dp-text-primary)'
          }}
        >
          <FolderOpen className="h-3.5 w-3.5" />
          打开目录
        </button>
      </div>
    </div>
  )
}

const ToggleRow: React.FC<{
  title: string
  description: string
  checked: boolean
  accent: string
  onChange: (checked: boolean) => void
}> = ({ title, description, checked, accent, onChange }) => (
  <div
    className="flex items-center justify-between gap-4 border-t pt-4 first:border-t-0 first:pt-0"
    style={{ borderColor: 'var(--dp-border)' }}
  >
    <div>
      <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
        {title}
      </div>
      <div className="mt-0.5 text-[11.5px]" style={{ color: 'var(--dp-text-muted)' }}>
        {description}
      </div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition"
      style={{ background: checked ? accent : 'var(--dp-border-strong)' }}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
          checked ? 'left-[22px]' : 'left-0.5'
        }`}
      />
    </button>
  </div>
)
