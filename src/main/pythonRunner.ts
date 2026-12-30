import { spawn, execFile, type ChildProcess } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { StringDecoder } from 'string_decoder'
import type {
  PythonEnvInfo,
  ScriptRunRecord,
  ScriptRunStatus,
  ScriptRunTriggerSource,
  TodoItem
} from '@shared/types'
import type { DeskPulseStore } from './store'

const MAX_HEAD_CHARS = 3600
const MAX_TAIL_CHARS = 8400
const MAX_PERSIST_CHARS = 12_000
const DEFAULT_TIMEOUT_SECONDS = 60

class HeadTailTextCapture {
  private readonly decoder = new StringDecoder('utf8')
  private head = ''
  private tail = ''
  private totalChars = 0
  private truncated = false

  append(chunk: Buffer): void {
    const text = this.decoder.write(chunk)
    if (!text) return
    this.pushText(text)
  }

  finish(): string {
    const rem = this.decoder.end()
    if (rem) this.pushText(rem)
    if (!this.truncated) {
      return this.head.trimEnd()
    }
    return `${this.head}\n\n... [输出共 ${this.totalChars} 字符，已省略中间部分] ...\n\n${this.tail}`.trimEnd()
  }

  private pushText(text: string): void {
    this.totalChars += text.length
    if (!this.truncated) {
      this.head += text
      if (this.head.length > MAX_PERSIST_CHARS) {
        this.truncated = true
        this.tail = this.head.slice(-MAX_TAIL_CHARS)
        this.head = this.head.slice(0, MAX_HEAD_CHARS)
      }
      return
    }
    this.tail += text
    if (this.tail.length > MAX_TAIL_CHARS * 2) {
      this.tail = this.tail.slice(-MAX_TAIL_CHARS)
    }
  }
}

interface ResolvedPython {
  executable: string
  prefixArgs: string[]
  displayCommand: string
  version?: string
  resolvedPath?: string
}

interface ActiveRunEntry {
  runId: string
  todoId: string
  child?: ChildProcess
  cancelled: boolean
  timedOut: boolean
  timeoutTimer?: NodeJS.Timeout
  forceKillTimer?: NodeJS.Timeout
  exitCloseTimer?: NodeJS.Timeout
}

export interface StartedScriptRun {
  run: ScriptRunRecord
  completion: Promise<ScriptRunRecord>
}

function expandHome(inputPath: string): string {
  const trimmed = inputPath.trim()
  if (trimmed === '~') return os.homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2))
  }
  return trimmed
}

export function splitCommandArgs(raw?: string): string[] {
  if (!raw || !raw.trim()) return []
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let hasToken = false
  const isWin = process.platform === 'win32'

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]

    if (quote) {
      if (ch === quote) {
        quote = null
      } else if (ch === '\\' && quote === '"' && i + 1 < raw.length && (raw[i + 1] === '"' || raw[i + 1] === '\\')) {
        current += raw[i + 1]
        i++
      } else {
        current += ch
      }
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      hasToken = true
      continue
    }

    if (!isWin && ch === '\\' && i + 1 < raw.length) {
      current += raw[i + 1]
      hasToken = true
      i++
      continue
    }

    if (/\s/.test(ch)) {
      if (hasToken || current.length > 0) {
        args.push(current)
        current = ''
        hasToken = false
      }
      continue
    }

    current += ch
    hasToken = true
  }

  if (hasToken || current.length > 0) {
    args.push(current)
  }

  return args
}

function buildAugmentedPath(basePath?: string): string {
  const sep = process.platform === 'win32' ? ';' : ':'
  const existing = (basePath || '').split(sep).filter(Boolean)
  const home = os.homedir()

  const extras =
    process.platform === 'win32'
      ? [
          path.join(home, 'AppData', 'Local', 'Programs', 'Python', 'Launcher'),
          path.join(home, 'miniconda3'),
          path.join(home, 'anaconda3')
        ]
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          path.join(home, '.pyenv', 'shims'),
          path.join(home, '.local', 'bin'),
          path.join(home, 'miniconda3', 'bin'),
          path.join(home, 'anaconda3', 'bin'),
          '/usr/bin',
          '/bin'
        ]

  const merged = [...existing]
  for (const dir of extras) {
    if (!merged.includes(dir)) merged.push(dir)
  }
  return merged.join(sep)
}

function probeExecutable(
  executable: string,
  prefixArgs: string[],
  env: NodeJS.ProcessEnv
): Promise<{ ok: boolean; version?: string; resolvedPath?: string; error?: string }> {
  return new Promise((resolve) => {
    const probeArgs = [
      ...prefixArgs,
      '-c',
      'import sys; print(sys.version.split()[0]); print(sys.executable)'
    ]
    execFile(
      executable,
      probeArgs,
      { env, timeout: 4000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || String(err)).trim()
          resolve({ ok: false, error: msg })
          return
        }
        const lines = stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
        resolve({
          ok: true,
          version: lines[0] ? `Python ${lines[0]}` : 'Python',
          resolvedPath: lines[1] || executable
        })
      }
    )
  })
}

function killProcessTree(child: ChildProcess, force: boolean): void {
  if (!child.pid) return
  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      })
      killer.on('error', () => {
        try {
          child.kill(force ? 'SIGKILL' : 'SIGTERM')
        } catch {
          // ignore
        }
      })
    } else {
      const sig: NodeJS.Signals = force ? 'SIGKILL' : 'SIGTERM'
      // Kill entire process group (created via detached: true) so child subprocesses cannot leak or hold stdio open
      try {
        process.kill(-child.pid, sig)
      } catch {
        child.kill(sig)
      }
    }
  } catch {
    // Process may have already exited
  }
}

export class PythonScriptRunner {
  private readonly store: DeskPulseStore
  private readonly tmpScriptsDir: string
  private readonly activeRuns = new Map<string, ActiveRunEntry>()
  private cachedAutoPython: { resolved: ResolvedPython; expiresAt: number } | null = null

  constructor(store: DeskPulseStore) {
    this.store = store
    this.tmpScriptsDir = path.join(store.getDataDir(), 'script-tmp')
    fs.mkdirSync(this.tmpScriptsDir, { recursive: true })
    this.cleanupStaleTempScripts()
  }

  private cleanupStaleTempScripts(): void {
    try {
      for (const name of fs.readdirSync(this.tmpScriptsDir)) {
        if (name.startsWith('run-') && name.endsWith('.py')) {
          try {
            fs.unlinkSync(path.join(this.tmpScriptsDir, name))
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }

  private getBaseEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
    const existingNoProxy = (process.env.NO_PROXY || process.env.no_proxy || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const host of ['127.0.0.1', 'localhost']) {
      if (!existingNoProxy.includes(host)) existingNoProxy.push(host)
    }
    const noProxyVal = existingNoProxy.join(',')

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: buildAugmentedPath(process.env.PATH),
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
      NO_PROXY: noProxyVal,
      no_proxy: noProxyVal
    }
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        const key = k.trim()
        if (key) env[key] = v
      }
    }
    return env
  }

  private async resolvePython(preferredPath?: string): Promise<ResolvedPython | null> {
    const env = this.getBaseEnv()
    const custom = preferredPath?.trim()

    if (custom) {
      const expanded = expandHome(custom)
      // Support explicit launcher forms like "py -3" while preserving paths with spaces
      const isPyLauncher = /^py(\.exe)?\s+-3(\.\d+)?$/i.test(expanded)
      const executable = isPyLauncher ? expanded.split(/\s+/)[0] : expanded
      const prefixArgs = isPyLauncher ? expanded.split(/\s+/).slice(1) : []
      const probed = await probeExecutable(executable, prefixArgs, env)
      if (!probed.ok) return null
      return {
        executable,
        prefixArgs,
        displayCommand: [executable, ...prefixArgs].join(' '),
        version: probed.version,
        resolvedPath: probed.resolvedPath
      }
    }

    if (this.cachedAutoPython && this.cachedAutoPython.expiresAt > Date.now()) {
      return this.cachedAutoPython.resolved
    }

    const candidates: Array<{ executable: string; prefixArgs: string[] }> =
      process.platform === 'win32'
        ? [
            { executable: 'python', prefixArgs: [] },
            { executable: 'py', prefixArgs: ['-3'] },
            { executable: 'python3', prefixArgs: [] }
          ]
        : [
            { executable: 'python3', prefixArgs: [] },
            { executable: '/opt/homebrew/bin/python3', prefixArgs: [] },
            { executable: '/usr/local/bin/python3', prefixArgs: [] },
            { executable: '/usr/bin/python3', prefixArgs: [] },
            { executable: 'python', prefixArgs: [] }
          ]

    for (const candidate of candidates) {
      const probed = await probeExecutable(candidate.executable, candidate.prefixArgs, env)
      if (probed.ok) {
        const resolved: ResolvedPython = {
          executable: candidate.executable,
          prefixArgs: candidate.prefixArgs,
          displayCommand: [candidate.executable, ...candidate.prefixArgs].join(' '),
          version: probed.version,
          resolvedPath: probed.resolvedPath
        }
        this.cachedAutoPython = { resolved, expiresAt: Date.now() + 30_000 }
        return resolved
      }
    }

    return null
  }

  async detectPython(preferredPath?: string): Promise<PythonEnvInfo> {
    this.cachedAutoPython = null
    const target = preferredPath?.trim() || this.store.getSettings().pythonPath?.trim() || ''
    const resolved = await this.resolvePython(target || undefined)
    if (!resolved) {
      return {
        available: false,
        error: target
          ? `未找到或无法执行指定的 Python 解释器：${target}`
          : '未在系统 PATH 中检测到可用的 Python 3，请在「偏好设置」中手动指定 Python 解释器路径'
      }
    }
    return {
      available: true,
      command: resolved.displayCommand,
      resolvedPath: resolved.resolvedPath,
      version: resolved.version
    }
  }

  isTodoRunning(todoId: string): boolean {
    for (const entry of this.activeRuns.values()) {
      if (entry.todoId === todoId) return true
    }
    return false
  }

  cancelRun(runId: string): boolean {
    const entry = this.activeRuns.get(runId)
    if (!entry) return false
    entry.cancelled = true
    if (entry.timeoutTimer) {
      clearTimeout(entry.timeoutTimer)
      entry.timeoutTimer = undefined
    }
    if (entry.forceKillTimer) {
      clearTimeout(entry.forceKillTimer)
      entry.forceKillTimer = undefined
    }
    if (entry.child) {
      const child = entry.child
      killProcessTree(child, false)
      entry.forceKillTimer = setTimeout(() => {
        killProcessTree(child, true)
      }, 2500)
    }
    return true
  }

  cancelTodoRuns(todoId: string): void {
    for (const entry of Array.from(this.activeRuns.values())) {
      if (entry.todoId === todoId) {
        this.cancelRun(entry.runId)
      }
    }
  }

  stopAll(): void {
    for (const entry of Array.from(this.activeRuns.values())) {
      entry.cancelled = true
      if (entry.timeoutTimer) clearTimeout(entry.timeoutTimer)
      if (entry.forceKillTimer) clearTimeout(entry.forceKillTimer)
      if (entry.exitCloseTimer) clearTimeout(entry.exitCloseTimer)
      if (entry.child) {
        killProcessTree(entry.child, true)
      }
    }
    this.activeRuns.clear()
  }

  startTodoScript(
    todo: TodoItem,
    triggerSource: ScriptRunTriggerSource,
    gatewayBaseUrl: string
  ): StartedScriptRun {
    const script = todo.script
    const runId = crypto.randomUUID()
    const startedAt = new Date().toISOString()
    const startedMs = Date.now()
    const triggerMode = script?.triggerMode ?? 'notify_and_run'
    const mode = script?.mode ?? 'file'
    const scriptLabel =
      mode === 'file'
        ? script?.scriptPath?.trim()
          ? path.basename(script.scriptPath.trim())
          : '未指定脚本文件'
        : '内联 Python 脚本'

    const failImmediately = (errorMsg: string): StartedScriptRun => {
      const record: ScriptRunRecord = {
        id: runId,
        todoId: todo.id,
        todoTitle: todo.title,
        triggerSource,
        triggerMode,
        mode,
        scriptLabel,
        pythonCommand: script?.pythonPath?.trim() || this.store.getSettings().pythonPath?.trim() || 'python3',
        status: 'failed',
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: 0,
        exitCode: null,
        stdout: '',
        stderr: '',
        error: errorMsg
      }
      this.store.addScriptRun(record)
      return { run: record, completion: Promise.resolve(record) }
    }

    if (!script || !script.enabled) {
      return failImmediately('当前任务未启用 Python 脚本')
    }

    if (this.isTodoRunning(todo.id)) {
      return failImmediately('该任务的上一次 Python 脚本仍在运行中，请等待完成或先手动停止')
    }

    if (mode === 'file') {
      const rawPath = script.scriptPath?.trim()
      if (!rawPath) {
        return failImmediately('尚未填写 Python 脚本文件路径 (.py)')
      }
      const resolvedFile = path.resolve(expandHome(rawPath))
      if (!fs.existsSync(resolvedFile)) {
        return failImmediately(`脚本文件不存在：${resolvedFile}`)
      }
    } else if (!script.inlineCode?.trim()) {
      return failImmediately('内联 Python 代码为空，请先编写脚本内容')
    }

    const settings = this.store.getSettings()
    const preferredPython = script.pythonPath?.trim() || settings.pythonPath?.trim() || ''

    const initialRecord: ScriptRunRecord = {
      id: runId,
      todoId: todo.id,
      todoTitle: todo.title,
      triggerSource,
      triggerMode,
      mode,
      scriptLabel,
      pythonCommand: preferredPython || (process.platform === 'win32' ? 'python' : 'python3'),
      status: 'running',
      startedAt,
      stdout: '',
      stderr: ''
    }
    this.store.addScriptRun(initialRecord)

    // Register synchronously before any async step to prevent duplicate concurrent launches
    const entry: ActiveRunEntry = {
      runId,
      todoId: todo.id,
      cancelled: false,
      timedOut: false
    }
    this.activeRuns.set(runId, entry)

    const completion = this.executeAsync(
      initialRecord,
      entry,
      todo,
      triggerSource,
      gatewayBaseUrl,
      preferredPython,
      startedMs
    )

    return { run: initialRecord, completion }
  }

  private async executeAsync(
    initialRecord: ScriptRunRecord,
    entry: ActiveRunEntry,
    todo: TodoItem,
    triggerSource: ScriptRunTriggerSource,
    gatewayBaseUrl: string,
    preferredPython: string,
    startedMs: number
  ): Promise<ScriptRunRecord> {
    const script = todo.script!
    const settings = this.store.getSettings()
    let tempFilePath: string | null = null

    const finishWith = (patch: Partial<ScriptRunRecord>): ScriptRunRecord => {
      if (entry.timeoutTimer) clearTimeout(entry.timeoutTimer)
      if (entry.forceKillTimer) clearTimeout(entry.forceKillTimer)
      if (entry.exitCloseTimer) clearTimeout(entry.exitCloseTimer)
      this.activeRuns.delete(initialRecord.id)
      const updated = this.store.updateScriptRun(initialRecord.id, {
        ...patch,
        finishedAt: new Date().toISOString(),
        durationMs: Math.max(0, Date.now() - startedMs)
      })
      return updated ?? { ...initialRecord, ...patch }
    }

    try {
      const resolvedPython = await this.resolvePython(preferredPython || undefined)
      if (entry.cancelled) {
        return finishWith({
          status: 'cancelled',
          exitCode: null,
          error: '已手动停止脚本运行'
        })
      }
      if (!resolvedPython) {
        return finishWith({
          status: 'failed',
          exitCode: null,
          error: preferredPython
            ? `无法执行指定的 Python 解释器：${preferredPython}`
            : '未检测到可用的 Python 3 解释器，请在「偏好设置」中配置 Python 路径'
        })
      }

      this.store.updateScriptRun(initialRecord.id, {
        pythonCommand: resolvedPython.resolvedPath || resolvedPython.displayCommand
      })

      let targetScriptPath: string
      if (script.mode === 'inline') {
        fs.mkdirSync(this.tmpScriptsDir, { recursive: true })
        tempFilePath = path.join(this.tmpScriptsDir, `run-${initialRecord.id}.py`)
        fs.writeFileSync(tempFilePath, script.inlineCode || '', { encoding: 'utf-8', mode: 0o600 })
        targetScriptPath = tempFilePath
      } else {
        targetScriptPath = path.resolve(expandHome(script.scriptPath!.trim()))
        if (!fs.existsSync(targetScriptPath)) {
          return finishWith({
            status: 'failed',
            exitCode: null,
            error: `脚本文件不存在：${targetScriptPath}`
          })
        }
      }

      let cwd: string
      if (script.cwd?.trim()) {
        const candidateCwd = path.resolve(expandHome(script.cwd.trim()))
        if (!fs.existsSync(candidateCwd)) {
          return finishWith({
            status: 'failed',
            exitCode: null,
            error: `工作目录不存在：${candidateCwd}`
          })
        }
        cwd = candidateCwd
      } else if (script.mode === 'file') {
        cwd = path.dirname(targetScriptPath)
      } else {
        cwd = os.homedir()
      }

      const scriptArgs = splitCommandArgs(script.args)
      const spawnArgs = [...resolvedPython.prefixArgs, '-u', targetScriptPath, ...scriptArgs]

      const taskEnv: Record<string, string> = {
        ...(script.env ?? {}),
        DESKPULSE_URL: gatewayBaseUrl,
        DESKPULSE_TASK_ID: todo.id,
        DESKPULSE_TASK_TITLE: todo.title,
        DESKPULSE_TASK_NOTES: todo.notes || '',
        DESKPULSE_TRIGGER: triggerSource,
        DESKPULSE_TRIGGERED_AT: initialRecord.startedAt
      }
      if (settings.gatewayAuthEnabled && settings.gatewayToken) {
        taskEnv.DESKPULSE_TOKEN = settings.gatewayToken
      }

      const timeoutSeconds = Math.max(
        5,
        Math.min(
          3600,
          Math.round(script.timeoutSeconds || settings.scriptDefaultTimeoutSeconds || DEFAULT_TIMEOUT_SECONDS)
        )
      )

      if (entry.cancelled) {
        return finishWith({
          status: 'cancelled',
          exitCode: null,
          error: '已手动停止脚本运行'
        })
      }

      return await new Promise<ScriptRunRecord>((resolve) => {
        const child = spawn(resolvedPython.executable, spawnArgs, {
          cwd,
          env: this.getBaseEnv(taskEnv),
          shell: false,
          detached: process.platform !== 'win32',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        })

        entry.child = child

        const stdoutCapture = new HeadTailTextCapture()
        const stderrCapture = new HeadTailTextCapture()
        let settled = false

        const settle = (
          status: ScriptRunStatus,
          exitCode: number | null,
          signal: string | null,
          error?: string
        ): void => {
          if (settled) return
          settled = true

          const stdout = stdoutCapture.finish()
          const stderr = stderrCapture.finish()

          resolve(
            finishWith({
              status,
              exitCode,
              signal,
              stdout,
              stderr,
              error
            })
          )
        }

        const settleFromExit = (code: number | null, signal: string | null): void => {
          if (entry.cancelled) {
            settle('cancelled', code, signal, '已手动停止脚本运行')
            return
          }
          if (entry.timedOut) {
            settle('timeout', code, signal, `脚本执行超时（已超过 ${timeoutSeconds} 秒限制）`)
            return
          }
          if (code === 0) {
            settle('success', code, signal)
            return
          }
          settle(
            'failed',
            code,
            signal,
            signal ? `脚本被信号中断 (${signal})` : `脚本退出码异常 (exit ${code ?? 'unknown'})`
          )
        }

        entry.timeoutTimer = setTimeout(() => {
          entry.timedOut = true
          if (entry.forceKillTimer) clearTimeout(entry.forceKillTimer)
          killProcessTree(child, false)
          entry.forceKillTimer = setTimeout(() => {
            killProcessTree(child, true)
          }, 2500)
        }, timeoutSeconds * 1000)

        child.stdout?.on('data', (chunk: Buffer) => {
          stdoutCapture.append(chunk)
        })

        child.stderr?.on('data', (chunk: Buffer) => {
          stderrCapture.append(chunk)
        })

        child.on('error', (err) => {
          settle('failed', null, null, `启动 Python 进程失败：${err.message}`)
        })

        // Guard against orphan subprocesses inheriting stdio and preventing `close` from firing
        child.on('exit', (code, signal) => {
          if (settled) return
          entry.exitCloseTimer = setTimeout(() => {
            if (!settled) {
              child.stdout?.destroy()
              child.stderr?.destroy()
              settleFromExit(code, signal)
            }
          }, 3000)
        })

        child.on('close', (code, signal) => {
          settleFromExit(code, signal)
        })
      })
    } catch (err) {
      return finishWith({
        status: 'failed',
        exitCode: null,
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      if (tempFilePath) {
        try {
          if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath)
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }
}
