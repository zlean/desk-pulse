import React, { useMemo, useState } from 'react'
import {
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  FolderOpen,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  XCircle
} from 'lucide-react'
import type {
  AccentPalette,
  PythonEnvInfo,
  ScriptTriggerMode,
  TodoScriptConfig
} from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'

export interface TodoScriptDraft {
  enabled: boolean
  mode: 'file' | 'inline'
  scriptPath: string
  inlineCode: string
  args: string
  cwd: string
  pythonPath: string
  envText: string
  timeoutSeconds: string
  triggerMode: ScriptTriggerMode
  notifyOnFailure: boolean
  notifyOnComplete: boolean
}

export function createEmptyScriptDraft(defaultTimeout = 60): TodoScriptDraft {
  return {
    enabled: false,
    mode: 'file',
    scriptPath: '',
    inlineCode: '',
    args: '',
    cwd: '',
    pythonPath: '',
    envText: '',
    timeoutSeconds: String(defaultTimeout),
    triggerMode: 'notify_and_run',
    notifyOnFailure: true,
    notifyOnComplete: false
  }
}

export function scriptConfigToDraft(
  config?: TodoScriptConfig,
  defaultTimeout = 60
): TodoScriptDraft {
  if (!config) return createEmptyScriptDraft(defaultTimeout)
  const envText = config.env
    ? Object.entries(config.env)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n')
    : ''
  return {
    enabled: Boolean(config.enabled),
    mode: config.mode === 'inline' ? 'inline' : 'file',
    scriptPath: config.scriptPath ?? '',
    inlineCode: config.inlineCode ?? '',
    args: config.args ?? '',
    cwd: config.cwd ?? '',
    pythonPath: config.pythonPath ?? '',
    envText,
    timeoutSeconds: config.timeoutSeconds ? String(config.timeoutSeconds) : String(defaultTimeout),
    triggerMode: config.triggerMode ?? 'notify_and_run',
    notifyOnFailure: config.notifyOnFailure !== false,
    notifyOnComplete: Boolean(config.notifyOnComplete)
  }
}

export function draftToScriptConfig(draft: TodoScriptDraft): TodoScriptConfig | undefined {
  if (!draft.enabled) return undefined
  const env: Record<string, string> = {}
  for (const line of draft.envText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim()
      const val = trimmed.slice(eqIdx + 1)
      if (key) env[key] = val
    }
  }
  const parsedTimeout = Number.parseInt(draft.timeoutSeconds.trim(), 10)
  return {
    enabled: true,
    mode: draft.mode,
    scriptPath: draft.scriptPath.trim() || undefined,
    inlineCode: draft.inlineCode || undefined,
    args: draft.args.trim() || undefined,
    cwd: draft.cwd.trim() || undefined,
    pythonPath: draft.pythonPath.trim() || undefined,
    env: Object.keys(env).length > 0 ? env : undefined,
    timeoutSeconds:
      Number.isFinite(parsedTimeout) && parsedTimeout >= 5 && parsedTimeout <= 3600
        ? parsedTimeout
        : undefined,
    triggerMode: draft.triggerMode,
    notifyOnFailure: draft.notifyOnFailure,
    notifyOnComplete: draft.notifyOnComplete
  }
}

export function validateScriptDraft(draft: TodoScriptDraft): string | null {
  if (!draft.enabled) return null
  if (draft.mode === 'file' && !draft.scriptPath.trim()) {
    return '请选择或填写本地 Python 脚本路径 (.py)'
  }
  if (draft.mode === 'inline' && !draft.inlineCode.trim()) {
    return '请填写要执行的内联 Python 代码'
  }
  return null
}

export const TRIGGER_MODE_META: Record<
  ScriptTriggerMode,
  { shortLabel: string; label: string; desc: string }
> = {
  notify_and_run: {
    shortLabel: '通知 + 脚本',
    label: '通知并同时执行',
    desc: '到点弹出桌面强提醒，同时后台执行 Python 脚本'
  },
  run_then_notify: {
    shortLabel: '脚本后通知',
    label: '先执行再带结果通知',
    desc: '先运行脚本，把输出结果与状态附在提醒气泡中'
  },
  script_only: {
    shortLabel: '静默脚本',
    label: '仅静默执行脚本',
    desc: '不弹日常提醒，后台自动运行（失败可自动告警）'
  }
}

const INLINE_TEMPLATES: Array<{ label: string; code: string }> = [
  {
    label: '基础示例',
    code: `import os
from datetime import datetime

task = os.environ.get("DESKPULSE_TASK_TITLE", "定时任务")
print(f"[{datetime.now().strftime('%H:%M:%S')}] 已触发任务：{task}")
print("在这里编写你的自定义自动化逻辑...")
`
  },
  {
    label: 'HTTP 健康巡检',
    code: `import time
import urllib.request

URL = "https://httpbin.org/status/200"
start = time.time()
with urllib.request.urlopen(URL, timeout=10) as resp:
    ms = int((time.time() - start) * 1000)
    print(f"巡检通过: {URL} -> HTTP {resp.status} ({ms}ms)")
`
  },
  {
    label: '回调桌面强提醒',
    code: `import json
import os
import urllib.request

base = os.environ["DESKPULSE_URL"]
token = os.environ.get("DESKPULSE_TOKEN", "")
payload = {
    "source": "Python 自动化",
    "title": "脚本处理完成，请确认下一步",
    "message": f"任务「{os.environ.get('DESKPULSE_TASK_TITLE', '')}」已执行完毕。",
    "urgency": "high",
    "interaction": {
        "type": "single_select",
        "actions": [
            {"id": "ok", "label": "确认收到", "style": "primary"},
            {"id": "check", "label": "稍后复核", "style": "secondary"}
        ]
    }
}
headers = {"Content-Type": "application/json"}
if token:
    headers["Authorization"] = f"Bearer {token}"

req = urllib.request.Request(
    f"{base}/api/v1/notify",
    data=json.dumps(payload).encode("utf-8"),
    headers=headers,
    method="POST"
)
with urllib.request.urlopen(req, timeout=10) as resp:
    print("已推送桌面气泡:", resp.status)
`
  }
]

interface TodoScriptEditorProps {
  draft: TodoScriptDraft
  onChange: (next: TodoScriptDraft) => void
  accent: AccentPalette
  globalPythonPath?: string
}

export const TodoScriptEditor: React.FC<TodoScriptEditorProps> = ({
  draft,
  onChange,
  accent,
  globalPythonPath
}) => {
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(draft.pythonPath || draft.envText || draft.cwd || draft.notifyOnComplete)
  )
  const [detecting, setDetecting] = useState(false)
  const [pythonInfo, setPythonInfo] = useState<PythonEnvInfo | null>(null)

  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[accent] ?? ACCENT_TOKENS.iris

  const update = (patch: Partial<TodoScriptDraft>): void => {
    onChange({ ...draft, ...patch })
  }

  const handlePickScript = async (): Promise<void> => {
    const picked = await bridge.pickPythonFile()
    if (picked) update({ scriptPath: picked })
  }

  const handlePickCwd = async (): Promise<void> => {
    const picked = await bridge.pickDirectory()
    if (picked) update({ cwd: picked })
  }

  const handlePickInterpreter = async (): Promise<void> => {
    const picked = await bridge.pickPythonInterpreter()
    if (picked) update({ pythonPath: picked })
  }

  const handleDetectPython = async (): Promise<void> => {
    setDetecting(true)
    try {
      const info = await bridge.detectPython(draft.pythonPath.trim() || globalPythonPath || undefined)
      setPythonInfo(info)
    } finally {
      setDetecting(false)
    }
  }

  return (
    <div
      className="rounded-2xl border p-3.5 space-y-3"
      style={{
        borderColor: draft.enabled ? `${palette.primary}55` : 'var(--dp-border)',
        background: draft.enabled ? 'var(--dp-bg-surface)' : 'var(--dp-bg-input)'
      }}
    >
      {/* Toggle Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div
            className="flex h-7 w-7 items-center justify-center rounded-lg"
            style={{
              background: draft.enabled ? 'var(--dp-accent-soft)' : 'var(--dp-bg-surface)',
              color: draft.enabled ? palette.secondary : 'var(--dp-text-muted)'
            }}
          >
            <Terminal className="h-3.5 w-3.5" />
          </div>
          <div>
            <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              定时联动执行 Python 脚本
            </div>
            <div className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
              到点不只发通知，可同时执行本地 .py 文件或内联 Python 代码，并记录输出日志
            </div>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          onClick={() => update({ enabled: !draft.enabled })}
          className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition"
          style={{ background: draft.enabled ? palette.primary : 'var(--dp-border-strong)' }}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
              draft.enabled ? 'left-[22px]' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      {draft.enabled && (
        <div className="space-y-3 border-t pt-3" style={{ borderColor: 'var(--dp-border)' }}>
          {/* Trigger Mode Selector */}
          <div>
            <label className="mb-1.5 block text-[11px] font-medium" style={{ color: 'var(--dp-text-muted)' }}>
              触发策略
            </label>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              {(['notify_and_run', 'run_then_notify', 'script_only'] as ScriptTriggerMode[]).map(
                (modeKey) => {
                  const meta = TRIGGER_MODE_META[modeKey]
                  const active = draft.triggerMode === modeKey
                  return (
                    <button
                      key={modeKey}
                      type="button"
                      onClick={() => update({ triggerMode: modeKey })}
                      className="cursor-pointer rounded-xl border p-2.5 text-left transition hover:brightness-110"
                      style={{
                        borderColor: active ? palette.primary : 'var(--dp-border)',
                        background: active ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)'
                      }}
                    >
                      <div className="flex items-center gap-1.5">
                        {modeKey === 'notify_and_run' ? (
                          <BellRing
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: active ? palette.secondary : 'var(--dp-text-muted)' }}
                          />
                        ) : modeKey === 'run_then_notify' ? (
                          <Sparkles
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: active ? palette.secondary : 'var(--dp-text-muted)' }}
                          />
                        ) : (
                          <Terminal
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: active ? palette.secondary : 'var(--dp-text-muted)' }}
                          />
                        )}
                        <span
                          className="text-xs font-semibold"
                          style={{ color: 'var(--dp-text-primary)' }}
                        >
                          {meta.label}
                        </span>
                      </div>
                      <p className="mt-1 text-[10.5px] leading-relaxed" style={{ color: 'var(--dp-text-muted)' }}>
                        {meta.desc}
                      </p>
                    </button>
                  )
                }
              )}
            </div>
          </div>

          {/* Script Source Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex items-center gap-1 rounded-xl p-1"
              style={{ background: 'var(--dp-bg-input)' }}
            >
              <button
                type="button"
                onClick={() => update({ mode: 'file' })}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition"
                style={{
                  background: draft.mode === 'file' ? palette.primary : 'transparent',
                  color: draft.mode === 'file' ? '#FFFFFF' : 'var(--dp-text-secondary)'
                }}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                本地 .py 文件
              </button>
              <button
                type="button"
                onClick={() => update({ mode: 'inline' })}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition"
                style={{
                  background: draft.mode === 'inline' ? palette.primary : 'transparent',
                  color: draft.mode === 'inline' ? '#FFFFFF' : 'var(--dp-text-secondary)'
                }}
              >
                <Code2 className="h-3.5 w-3.5" />
                内联 Python 代码
              </button>
            </div>

            {draft.mode === 'inline' && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10.5px]" style={{ color: 'var(--dp-text-muted)' }}>
                  模板：
                </span>
                {INLINE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => update({ inlineCode: tpl.code })}
                    className="cursor-pointer rounded-lg border px-2 py-0.5 text-[10.5px] transition hover:brightness-125"
                    style={{
                      borderColor: 'var(--dp-border)',
                      background: 'var(--dp-bg-input)',
                      color: 'var(--dp-text-secondary)'
                    }}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Script File Mode */}
          {draft.mode === 'file' ? (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
              <div className="md:col-span-8">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  Python 脚本路径 (.py)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={draft.scriptPath}
                    onChange={(e) => update({ scriptPath: e.target.value })}
                    placeholder="/path/to/your_script.py 或 ~/scripts/daily_sync.py"
                    className="flex-1 rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
                    style={{
                      borderColor: 'var(--dp-border-strong)',
                      background: 'var(--dp-bg-input)',
                      color: 'var(--dp-text-primary)'
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickScript()}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition hover:brightness-110"
                    style={{
                      borderColor: 'var(--dp-border-strong)',
                      background: 'var(--dp-bg-input)',
                      color: 'var(--dp-text-primary)'
                    }}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    选择文件
                  </button>
                </div>
              </div>

              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                  启动参数（可选）
                </label>
                <input
                  type="text"
                  value={draft.args}
                  onChange={(e) => update({ args: e.target.value })}
                  placeholder='如：--env prod --tag "daily"'
                  className="w-full rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
                  style={{
                    borderColor: 'var(--dp-border-strong)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-primary)'
                  }}
                />
              </div>
            </div>
          ) : (
            /* Inline Code Mode */
            <div className="space-y-2">
              <textarea
                rows={6}
                value={draft.inlineCode}
                onChange={(e) => update({ inlineCode: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Tab') {
                    e.preventDefault()
                    const el = e.currentTarget
                    const start = el.selectionStart
                    const end = el.selectionEnd
                    const next = `${draft.inlineCode.slice(0, start)}    ${draft.inlineCode.slice(end)}`
                    update({ inlineCode: next })
                    requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = start + 4
                    })
                  }
                }}
                placeholder={`import os\nprint("Hello from DeskPulse:", os.environ.get("DESKPULSE_TASK_TITLE"))`}
                spellCheck={false}
                className="w-full rounded-xl border px-3 py-2 font-mono text-[12px] leading-relaxed outline-none"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              />
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                    传入 sys.argv 参数（可选）
                  </label>
                  <input
                    type="text"
                    value={draft.args}
                    onChange={(e) => update({ args: e.target.value })}
                    placeholder="如：--mode quick"
                    className="w-full rounded-xl border px-3 py-1.5 font-mono text-xs outline-none"
                    style={{
                      borderColor: 'var(--dp-border-strong)',
                      background: 'var(--dp-bg-input)',
                      color: 'var(--dp-text-primary)'
                    }}
                  />
                </div>
                <div className="flex items-end">
                  <p className="text-[10.5px] leading-relaxed" style={{ color: 'var(--dp-text-muted)' }}>
                    自动注入环境变量 <code className="font-mono">DESKPULSE_URL</code> / <code className="font-mono">DESKPULSE_TASK_TITLE</code>，UTF-8 输出不乱码。
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Advanced Python Options Accordion */}
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] font-medium transition hover:brightness-125"
              style={{ color: 'var(--dp-text-secondary)' }}
            >
              {showAdvanced ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <SlidersHorizontal className="h-3 w-3 opacity-75" />
              <span>高级运行参数（工作目录 / 虚拟环境解释器 / 超时 / 环境变量 / 通知开关）</span>
            </button>

            {showAdvanced && (
              <div
                className="mt-2.5 grid grid-cols-1 gap-2.5 rounded-xl border p-3 md:grid-cols-12"
                style={{ borderColor: 'var(--dp-border)', background: 'var(--dp-bg-input)' }}
              >
                <div className="md:col-span-6">
                  <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                    工作目录（留空默认为脚本所在目录）
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={draft.cwd}
                      onChange={(e) => update({ cwd: e.target.value })}
                      placeholder="可选：自定义 cwd"
                      className="flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-[11.5px] outline-none"
                      style={{
                        borderColor: 'var(--dp-border-strong)',
                        background: 'var(--dp-bg-surface)',
                        color: 'var(--dp-text-primary)'
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handlePickCwd()}
                      className="cursor-pointer rounded-lg border px-2 text-[11px]"
                      style={{
                        borderColor: 'var(--dp-border-strong)',
                        background: 'var(--dp-bg-surface)',
                        color: 'var(--dp-text-secondary)'
                      }}
                    >
                      选择
                    </button>
                  </div>
                </div>

                <div className="md:col-span-4">
                  <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                    指定 Python 解释器（可选 venv/conda）
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={draft.pythonPath}
                      onChange={(e) => update({ pythonPath: e.target.value })}
                      placeholder={globalPythonPath || '留空自动检测 python3'}
                      className="flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-[11.5px] outline-none"
                      style={{
                        borderColor: 'var(--dp-border-strong)',
                        background: 'var(--dp-bg-surface)',
                        color: 'var(--dp-text-primary)'
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handlePickInterpreter()}
                      className="cursor-pointer rounded-lg border px-2 text-[11px]"
                      style={{
                        borderColor: 'var(--dp-border-strong)',
                        background: 'var(--dp-bg-surface)',
                        color: 'var(--dp-text-secondary)'
                      }}
                    >
                      浏览
                    </button>
                  </div>
                </div>

                <div className="md:col-span-2">
                  <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                    超时 (秒)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={3600}
                    value={draft.timeoutSeconds}
                    onChange={(e) => update({ timeoutSeconds: e.target.value })}
                    className="dp-tabular w-full rounded-lg border px-2.5 py-1.5 font-mono text-[11.5px] outline-none"
                    style={{
                      borderColor: 'var(--dp-border-strong)',
                      background: 'var(--dp-bg-surface)',
                      color: 'var(--dp-text-primary)'
                    }}
                  />
                </div>

                <div className="md:col-span-12">
                  <label className="mb-1 block text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                    自定义环境变量（每行一个 KEY=VALUE，可选）
                  </label>
                  <textarea
                    rows={2}
                    value={draft.envText}
                    onChange={(e) => update({ envText: e.target.value })}
                    placeholder={`API_ENV=prod\nREPORT_DIR=/tmp/reports`}
                    spellCheck={false}
                    className="w-full rounded-lg border px-2.5 py-1.5 font-mono text-[11.5px] outline-none"
                    style={{
                      borderColor: 'var(--dp-border-strong)',
                      background: 'var(--dp-bg-surface)',
                      color: 'var(--dp-text-primary)'
                    }}
                  />
                </div>

                <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-0.5">
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    {draft.triggerMode !== 'run_then_notify' && (
                      <>
                        <label
                          className="inline-flex cursor-pointer items-center gap-1.5"
                          style={{ color: 'var(--dp-text-secondary)' }}
                        >
                          <input
                            type="checkbox"
                            checked={draft.notifyOnFailure}
                            onChange={(e) => update({ notifyOnFailure: e.target.checked })}
                            style={{ accentColor: palette.primary }}
                          />
                          <span>脚本执行失败/超时时发紧急告警</span>
                        </label>
                        <label
                          className="inline-flex cursor-pointer items-center gap-1.5"
                          style={{ color: 'var(--dp-text-secondary)' }}
                        >
                          <input
                            type="checkbox"
                            checked={draft.notifyOnComplete}
                            onChange={(e) => update({ notifyOnComplete: e.target.checked })}
                            style={{ accentColor: palette.primary }}
                          />
                          <span>执行成功后额外推送输出通知</span>
                        </label>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {pythonInfo && (
                      <span
                        className="inline-flex items-center gap-1 text-[11px]"
                        style={{ color: pythonInfo.available ? '#34D399' : '#FB7185' }}
                      >
                        {pythonInfo.available ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {pythonInfo.available
                          ? `${pythonInfo.version} (${pythonInfo.resolvedPath || pythonInfo.command})`
                          : pythonInfo.error}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={detecting}
                      onClick={() => void handleDetectPython()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:brightness-110 disabled:opacity-50"
                      style={{
                        borderColor: 'var(--dp-border-strong)',
                        background: 'var(--dp-bg-surface)',
                        color: 'var(--dp-text-primary)'
                      }}
                    >
                      {detecting ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      检测 Python
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
