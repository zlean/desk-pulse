#!/usr/bin/env node

/**
 * DeskPulse CLI — Trigger interactive desktop strong notifications, wait for user answers,
 * and manage scheduled Todo reminders from any terminal or automation script.
 */

import fs from 'fs'
import http from 'http'
import https from 'https'
import os from 'os'
import path from 'path'

function loadRuntimeConfig() {
  try {
    const p = path.join(os.homedir(), '.deskpulse', 'runtime.json')
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8'))
    }
  } catch {
    // ignore
  }
  return null
}

const RUNTIME = loadRuntimeConfig()
const DEFAULT_URL = process.env.DESKPULSE_URL || RUNTIME?.url || 'http://127.0.0.1:47890'
const DEFAULT_TOKEN =
  process.env.DESKPULSE_TOKEN !== undefined
    ? process.env.DESKPULSE_TOKEN
    : RUNTIME?.authEnabled
      ? RUNTIME?.token || ''
      : ''

function printHelp() {
  console.log(`
DeskPulse CLI — 桌面强提醒与交互网关命令行工具

用法:
  deskpulse status [--url <url>]
  deskpulse dnd [on|off|30m|1h|2h] [--allow-urgent]
  deskpulse capture <自然语言> [--hint auto|todo|note] [--commit]
  deskpulse notify --title <标题> --message <内容(支持Markdown)> [选项]
  deskpulse notify list [--status pending|responded] [--limit <条数>]
  deskpulse notify cancel <通知ID>
  deskpulse todo list [--all] [--q <关键词>]
  deskpulse todo add <标题> [--in 15m|2h] [--at "2026-12-12 18:30"] [--priority low|medium|high] [--repeat none|hourly|daily|weekdays|weekly|interval|cron] [--interval <分钟>] [--cron "<5段或分号组合表达式>"] [--notes <备注>] [--tags "标签1,标签2"]
                            [--python-file <脚本.py> | --python-code <内联代码>] [--python-args <参数>] [--python-cwd <目录>] [--python-bin <解释器>] [--trigger-mode notify_and_run|run_then_notify|script_only] [--script-timeout <秒>]
  deskpulse todo run <任务ID> [--script-only] [--wait]
  deskpulse todo done|pause|resume|delete <任务ID>
  deskpulse script-runs [--todo-id <任务ID>] [--limit <条数>]
  deskpulse script-runs cancel <运行ID>
  deskpulse note list [--q <关键词>] [--category daily|idea|meeting|memo|link]
  deskpulse note add <内容> [--title <标题>] [--category daily|idea|meeting|memo|link] [--tags "标签1,标签2"] [--pinned]
  deskpulse note delete <笔记ID>

notify 选项:
  --source <来源>                应用来源名称 (默认: CLI)
  --urgency <normal|high|urgent> 提醒级别 (默认: normal)
  --actions <列表>               逗号分隔，格式 id:标签[:样式]，如 "approve:批准:primary,reject:拒绝:danger"
  --multi                        多选模式 (搭配 --actions)
  --input                        允许用户输入文本回复
  --input-placeholder <提示语>    输入框占位提示
  --link <URL或标签|URL>          附带可点击跳转链接按钮（可重复传入多个）
  --callback-url <URL>           用户回复后自动异步回调的 HTTP 地址
  --callback-method <POST|PUT>   回调方法 (默认: POST)
  --metadata <JSON>              透传给回调或响应的 JSON 元数据
  --wait                         同步阻塞等待用户在桌宠上操作后返回结果 JSON
  --timeout <秒>                 超时时间 (默认同步模式 300 秒)
  --url <网关地址>                默认取 DESKPULSE_URL 或 ${DEFAULT_URL}
  --token <BearerToken>          可选鉴权 Token，默认取 DESKPULSE_TOKEN
`)
}

const BOOLEAN_FLAGS = new Set([
  'help',
  'version',
  'all',
  'multi',
  'input',
  'wait',
  'script-only',
  'no-failure-notify',
  'notify-on-complete',
  'commit',
  'pinned',
  'allow-urgent'
])

function parseArgs(argv) {
  const positionals = []
  const flags = {}
  const multiFlags = {}

  const recordValue = (key, value) => {
    flags[key] = value
    if (!multiFlags[key]) multiFlags[key] = []
    multiFlags[key].push(value)
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h') {
      flags.help = true
      continue
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const eqIdx = arg.indexOf('=')
    if (eqIdx > 2) {
      const key = arg.slice(2, eqIdx)
      const val = arg.slice(eqIdx + 1)
      recordValue(key, val)
      continue
    }
    const key = arg.slice(2)
    if (BOOLEAN_FLAGS.has(key)) {
      flags[key] = true
      continue
    }
    const next = argv[i + 1]
    if (next === undefined) {
      flags[key] = true
    } else {
      i++
      recordValue(key, next)
    }
  }
  return { positionals, flags, multiFlags }
}

async function apiRequest(baseUrl, token, reqPath, options = {}) {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const fullUrl = new URL(`${cleanBase}${reqPath}`)
  const method = (options.method || 'GET').toUpperCase()
  const bodyStr = typeof options.body === 'string' ? options.body : undefined
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  }
  if (token) headers.Authorization = `Bearer ${token}`
  if (bodyStr !== undefined) {
    headers['Content-Length'] = Buffer.byteLength(bodyStr)
  }

  return new Promise((resolve, reject) => {
    const mod = fullUrl.protocol === 'https:' ? https : http
    const req = mod.request(
      fullUrl,
      { method, headers, timeout: 0 },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let data
          try {
            data = JSON.parse(text)
          } catch {
            data = { raw: text }
          }
          const status = res.statusCode || 500
          if (status < 200 || status >= 300) {
            reject(new Error(data?.error || `HTTP ${status}: ${text}`))
            return
          }
          resolve(data)
        })
      }
    )
    req.on('error', (err) => {
      const code = err?.code ? ` (${err.code})` : ''
      reject(new Error(`无法连接 DeskPulse 网关 ${cleanBase}${code}，请确认应用已启动`))
    })
    if (bodyStr !== undefined) req.write(bodyStr)
    req.end()
  })
}

function parseRelativeDuration(spec) {
  const m = String(spec).trim().match(/^(\d+)\s*(s|m|h|d)$/i)
  if (!m) return null
  const amount = Number.parseInt(m[1], 10)
  const unit = m[2].toLowerCase()
  const mult = unit === 's' ? 1000 : unit === 'm' ? 60000 : unit === 'h' ? 3600000 : 86400000
  return new Date(Date.now() + amount * mult).toISOString()
}

function parseLinks(rawLinks) {
  if (!rawLinks || rawLinks.length === 0) return undefined
  return rawLinks.map((entry) => {
    const idx = entry.indexOf('|')
    if (idx > 0) {
      return { label: entry.slice(0, idx).trim(), url: entry.slice(idx + 1).trim() }
    }
    return { url: entry.trim() }
  })
}

async function main() {
  const { positionals, flags, multiFlags } = parseArgs(process.argv.slice(2))
  const cmd = positionals[0]
  if (!cmd || flags.help || cmd === 'help') {
    printHelp()
    return
  }

  const baseUrl = typeof flags.url === 'string' ? flags.url : DEFAULT_URL
  const token = typeof flags.token === 'string' ? flags.token : DEFAULT_TOKEN

  if (flags.version) {
    console.log(RUNTIME?.version || '0.2.5')
    return
  }

  if (cmd === 'status') {
    const data = await apiRequest(baseUrl, token, '/api/v1/health')
    console.log(JSON.stringify(data, null, 2))
    return
  }

  if (cmd === 'dnd') {
    const arg = (positionals[1] || '').toLowerCase()
    if (!arg) {
      const data = await apiRequest(baseUrl, token, '/api/v1/dnd')
      console.log(JSON.stringify(data, null, 2))
      return
    }
    if (arg === 'off' || arg === 'false') {
      const data = await apiRequest(baseUrl, token, '/api/v1/dnd', {
        method: 'POST',
        body: JSON.stringify({ enabled: false })
      })
      console.log(JSON.stringify(data, null, 2))
      return
    }
    let minutes = 0
    const durMatch = arg.match(/^(\d+)\s*(m|h)$/i)
    if (durMatch) {
      const n = Number.parseInt(durMatch[1], 10)
      minutes = durMatch[2].toLowerCase() === 'h' ? n * 60 : n
    } else if (/^\d+$/.test(arg)) {
      minutes = Number.parseInt(arg, 10)
    }
    const data = await apiRequest(baseUrl, token, '/api/v1/dnd', {
      method: 'POST',
      body: JSON.stringify({
        enabled: true,
        minutes,
        allowUrgent: flags['allow-urgent'] ? true : undefined
      })
    })
    console.log(JSON.stringify(data, null, 2))
    return
  }

  if (cmd === 'capture') {
    const text = positionals.slice(1).join(' ').trim()
    if (!text) {
      console.error('错误：capture 需要提供自然语言内容')
      process.exitCode = 1
      return
    }
    const data = await apiRequest(baseUrl, token, '/api/v1/capture', {
      method: 'POST',
      body: JSON.stringify({
        text,
        hint: typeof flags.hint === 'string' ? flags.hint : 'auto',
        commit: Boolean(flags.commit)
      })
    })
    console.log(JSON.stringify(data, null, 2))
    return
  }

  if (cmd === 'notify') {
    if (positionals[1] === 'list') {
      const params = new URLSearchParams()
      if (typeof flags.status === 'string') params.set('status', flags.status)
      if (typeof flags.limit === 'string') params.set('limit', flags.limit)
      const qs = params.toString()
      const data = await apiRequest(baseUrl, token, `/api/v1/notifications${qs ? `?${qs}` : ''}`)
      console.log(JSON.stringify(data, null, 2))
      return
    }
    if (positionals[1] === 'cancel') {
      const id = positionals[2] || flags.id
      if (typeof id !== 'string' || !id) {
        console.error('错误：notify cancel 需要提供通知 ID')
        process.exitCode = 1
        return
      }
      const data = await apiRequest(baseUrl, token, `/api/v1/notifications/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: '{}'
      })
      console.log(JSON.stringify(data, null, 2))
      return
    }
    const title = flags.title
    const message = flags.message
    if (typeof title !== 'string' || typeof message !== 'string') {
      console.error('错误：notify 命令必须提供 --title 和 --message')
      process.exitCode = 1
      return
    }

    const VALID_STYLES = new Set(['primary', 'secondary', 'danger', 'success'])
    const actions =
      typeof flags.actions === 'string'
        ? flags.actions
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
            .map((entry) => {
              const firstColon = entry.indexOf(':')
              if (firstColon < 0) {
                return { id: entry, label: entry }
              }
              const id = entry.slice(0, firstColon).trim() || 'ok'
              const rest = entry.slice(firstColon + 1)
              const lastColon = rest.lastIndexOf(':')
              let label = rest.trim()
              let style
              if (lastColon > 0) {
                const maybeStyle = rest.slice(lastColon + 1).trim()
                if (VALID_STYLES.has(maybeStyle)) {
                  style = maybeStyle
                  label = rest.slice(0, lastColon).trim()
                }
              }
              return { id, label: label || id, style }
            })
        : undefined

    const hasInput = Boolean(flags.input || flags['input-placeholder'])
    const isMulti = Boolean(flags.multi)

    let type = 'confirm'
    if (isMulti && actions?.length) type = 'multi_select'
    else if (actions?.length && hasInput) type = 'actions_with_input'
    else if (actions?.length) type = 'single_select'
    else if (hasInput) type = 'text_input'

    let metadata
    if (typeof flags.metadata === 'string') {
      metadata = JSON.parse(flags.metadata)
    }

    const payload = {
      source: typeof flags.source === 'string' ? flags.source : 'CLI',
      title,
      message,
      links: parseLinks(multiFlags.link),
      urgency: typeof flags.urgency === 'string' ? flags.urgency : 'normal',
      waitForResponse: Boolean(flags.wait),
      timeoutSeconds:
        typeof flags.timeout === 'string' ? Number.parseInt(flags.timeout, 10) : undefined,
      metadata,
      interaction: {
        type,
        actions,
        inputPlaceholder:
          typeof flags['input-placeholder'] === 'string' ? flags['input-placeholder'] : undefined
      },
      callback:
        typeof flags['callback-url'] === 'string'
          ? {
              url: flags['callback-url'],
              method: typeof flags['callback-method'] === 'string' ? flags['callback-method'] : 'POST',
              metadata
            }
          : undefined
    }

    const result = await apiRequest(baseUrl, token, '/api/v1/notify', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
    console.log(JSON.stringify(result, null, 2))
    return
  }

  if (cmd === 'todo') {
    const sub = positionals[1]
    if (sub === 'list') {
      const query = flags.all ? '' : '?completed=false'
      const data = await apiRequest(baseUrl, token, `/api/v1/todos${query}`)
      console.log(JSON.stringify(data, null, 2))
      return
    }

    if (sub === 'add') {
      const title = positionals.slice(2).join(' ').trim() || flags.title
      if (typeof title !== 'string' || !title) {
        console.error('错误：todo add 需要提供待办标题')
        process.exitCode = 1
        return
      }
      let dueAt
      if (typeof flags.in === 'string') {
        dueAt = parseRelativeDuration(flags.in)
        if (!dueAt) {
          console.error('错误：--in 参数格式无效，请使用如 10m、2h、1d')
          process.exitCode = 1
          return
        }
      } else if (typeof flags.at === 'string') {
        const parsed = new Date(flags.at)
        if (Number.isNaN(parsed.getTime())) {
          console.error('错误：--at 时间格式无效，请使用如 "2026-12-12 18:30"')
          process.exitCode = 1
          return
        }
        dueAt = parsed.toISOString()
      }

      let script
      if (typeof flags['python-file'] === 'string' || typeof flags['python-code'] === 'string') {
        const isInline = typeof flags['python-code'] === 'string' && !flags['python-file']
        script = {
          enabled: true,
          mode: isInline ? 'inline' : 'file',
          scriptPath: typeof flags['python-file'] === 'string' ? flags['python-file'] : undefined,
          inlineCode: typeof flags['python-code'] === 'string' ? flags['python-code'] : undefined,
          args: typeof flags['python-args'] === 'string' ? flags['python-args'] : undefined,
          cwd: typeof flags['python-cwd'] === 'string' ? flags['python-cwd'] : undefined,
          pythonPath: typeof flags['python-bin'] === 'string' ? flags['python-bin'] : undefined,
          triggerMode:
            typeof flags['trigger-mode'] === 'string' ? flags['trigger-mode'] : 'notify_and_run',
          timeoutSeconds:
            typeof flags['script-timeout'] === 'string'
              ? Number.parseInt(flags['script-timeout'], 10)
              : undefined,
          notifyOnFailure: flags['no-failure-notify'] ? false : true,
          notifyOnComplete: Boolean(flags['notify-on-complete'])
        }
      }

      const data = await apiRequest(baseUrl, token, '/api/v1/todos', {
        method: 'POST',
        body: JSON.stringify({
          title,
          notes: typeof flags.notes === 'string' ? flags.notes : undefined,
          dueAt,
          remindAt: dueAt,
          priority: typeof flags.priority === 'string' ? flags.priority : 'medium',
          repeat: typeof flags.repeat === 'string' ? flags.repeat : 'none',
          repeatIntervalMinutes:
            typeof flags.interval === 'string' ? Number.parseInt(flags.interval, 10) : undefined,
          cronExpression: typeof flags.cron === 'string' ? flags.cron : undefined,
          tags:
            typeof flags.tags === 'string'
              ? flags.tags.split(',').map((t) => t.trim()).filter(Boolean)
              : undefined,
          script
        })
      })
      console.log(JSON.stringify(data, null, 2))
      return
    }

    if (sub === 'done' || sub === 'pause' || sub === 'resume' || sub === 'delete') {
      const todoId = positionals[2] || flags.id
      if (typeof todoId !== 'string' || !todoId) {
        console.error(`错误：todo ${sub} 需要提供任务 ID`)
        process.exitCode = 1
        return
      }
      if (sub === 'delete') {
        const data = await apiRequest(baseUrl, token, `/api/v1/todos/${encodeURIComponent(todoId)}`, {
          method: 'DELETE'
        })
        console.log(JSON.stringify(data, null, 2))
        return
      }
      const patch =
        sub === 'done' ? { completed: true } : sub === 'pause' ? { paused: true } : { paused: false }
      const data = await apiRequest(baseUrl, token, `/api/v1/todos/${encodeURIComponent(todoId)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
      })
      console.log(JSON.stringify(data, null, 2))
      return
    }

    if (sub === 'run') {
      const todoId = positionals[2] || flags.id
      if (typeof todoId !== 'string' || !todoId) {
        console.error('错误：todo run 需要提供任务 ID')
        process.exitCode = 1
        return
      }
      const data = await apiRequest(baseUrl, token, `/api/v1/todos/${encodeURIComponent(todoId)}/run`, {
        method: 'POST',
        body: JSON.stringify({
          mode: flags['script-only'] ? 'script_only' : 'full',
          wait: Boolean(flags.wait)
        })
      })
      console.log(JSON.stringify(data, null, 2))
      return
    }
  }

  if (cmd === 'script-runs') {
    if (positionals[1] === 'cancel') {
      const runId = positionals[2] || flags.id
      if (typeof runId !== 'string' || !runId) {
        console.error('错误：script-runs cancel 需要提供运行 ID')
        process.exitCode = 1
        return
      }
      const data = await apiRequest(baseUrl, token, `/api/v1/script-runs/${encodeURIComponent(runId)}/cancel`, {
        method: 'POST',
        body: '{}'
      })
      console.log(JSON.stringify(data, null, 2))
      return
    }
    const params = new URLSearchParams()
    if (typeof flags['todo-id'] === 'string') params.set('todoId', flags['todo-id'])
    if (typeof flags.limit === 'string') params.set('limit', flags.limit)
    const qs = params.toString() ? `?${params.toString()}` : ''
    const data = await apiRequest(baseUrl, token, `/api/v1/script-runs${qs}`)
    console.log(JSON.stringify(data, null, 2))
    return
  }

  if (cmd === 'note') {
    const sub = positionals[1]
    if (sub === 'list') {
      const params = new URLSearchParams()
      if (typeof flags.q === 'string' && flags.q.trim()) params.set('q', flags.q.trim())
      if (typeof flags.category === 'string' && flags.category.trim()) params.set('category', flags.category.trim())
      const qs = params.toString()
      const data = await apiRequest(baseUrl, token, `/api/v1/notes${qs ? `?${qs}` : ''}`)
      console.log(JSON.stringify(data, null, 2))
      return
    }
    if (sub === 'delete') {
      const noteId = positionals[2] || flags.id
      if (typeof noteId !== 'string' || !noteId) {
        console.error('错误：note delete 需要提供笔记 ID')
        process.exitCode = 1
        return
      }
      const data = await apiRequest(baseUrl, token, `/api/v1/notes/${encodeURIComponent(noteId)}`, {
        method: 'DELETE'
      })
      console.log(JSON.stringify(data, null, 2))
      return
    }
    if (sub === 'add') {
      const content = positionals.slice(2).join(' ').trim() || flags.content
      if (typeof content !== 'string' || !content) {
        console.error('错误：note add 需要提供记录内容')
        process.exitCode = 1
        return
      }
      const tags =
        typeof flags.tags === 'string'
          ? flags.tags
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : []
      const data = await apiRequest(baseUrl, token, '/api/v1/notes', {
        method: 'POST',
        body: JSON.stringify({
          title: typeof flags.title === 'string' ? flags.title : undefined,
          content,
          category: typeof flags.category === 'string' ? flags.category : 'daily',
          tags,
          pinned: Boolean(flags.pinned),
          source: 'api'
        })
      })
      console.log(JSON.stringify(data, null, 2))
      return
    }
  }

  console.error(`未知命令: ${cmd}`)
  printHelp()
  process.exitCode = 1
}

main().catch((err) => {
  console.error(`[DeskPulse CLI] ${err.message}`)
  process.exitCode = 1
})
