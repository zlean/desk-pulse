#!/usr/bin/env node

/**
 * DeskPulse MCP Server (stdio)
 * Auto-discovers ~/.deskpulse/runtime.json when DESKPULSE_URL/DESKPULSE_TOKEN are unset.
 * Supports full DeskPulse notification (with Markdown), DND, AI capture, Todos/Cron/Python scripts, and Notes.
 */

import fs from 'fs'
import http from 'http'
import https from 'https'
import os from 'os'
import path from 'path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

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

function resolveGatewayConnection() {
  const runtime = loadRuntimeConfig()
  const baseUrl = (
    process.env.DESKPULSE_URL ||
    runtime?.url ||
    'http://127.0.0.1:47890'
  ).replace(/\/+$/, '')
  const token =
    process.env.DESKPULSE_TOKEN !== undefined
      ? process.env.DESKPULSE_TOKEN
      : runtime?.authEnabled
        ? runtime?.token || ''
        : ''
  return { baseUrl, token }
}

// Use Node http/https with no 300s undici headersTimeout so long sync waits succeed reliably
async function callGateway(reqPath, options = {}) {
  const { baseUrl, token } = resolveGatewayConnection()
  const fullUrl = new URL(`${baseUrl}${reqPath}`)
  const method = (options.method || 'GET').toUpperCase()
  const bodyStr = typeof options.body === 'string' ? options.body : undefined
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  if (bodyStr !== undefined) {
    headers['Content-Length'] = Buffer.byteLength(bodyStr)
  }

  return new Promise((resolve, reject) => {
    const mod = fullUrl.protocol === 'https:' ? https : http
    const req = mod.request(fullUrl, { method, headers, timeout: 0 }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let parsed
        try {
          parsed = JSON.parse(text)
        } catch {
          parsed = { raw: text }
        }
        const status = res.statusCode || 500
        if (status < 200 || status >= 300) {
          reject(new Error(parsed?.error || `DeskPulse gateway error HTTP ${status}`))
          return
        }
        resolve(parsed)
      })
    })
    req.on('error', (err) => {
      const code = err?.code ? ` (${err.code})` : ''
      reject(
        new Error(
          `无法连接 DeskPulse 网关 ${baseUrl}${code}：请确认 DeskPulse 桌面应用已启动，且端口/Token 配置一致`
        )
      )
    })
    if (bodyStr !== undefined) req.write(bodyStr)
    req.end()
  })
}

const server = new McpServer({
  name: 'deskpulse',
  version: '0.2.5'
})

const LinkSchema = z.object({
  label: z.string().optional().describe('Clickable link button label'),
  url: z.string().url().describe('HTTP/HTTPS target URL')
})

const okText = (data) => ({
  content: [{ type: 'text', text: JSON.stringify(data, null, 2) }]
})

server.registerTool(
  'desk_status',
  {
    title: 'Check DeskPulse Status',
    description: 'Check DeskPulse desktop gateway health, DND state, pending notifications, and active todos.',
    inputSchema: {}
  },
  async () => okText(await callGateway('/api/v1/health'))
)

server.registerTool(
  'desk_notify',
  {
    title: 'Send Strong Desktop Notification',
    description:
      'Push a visible strong notification bubble to the user via DeskPulse. Message supports full GitHub-Flavored Markdown (headings, lists, checklists, tables, code blocks, quotes, links) and optional async callback URL (with optional HMAC secret).',
    inputSchema: {
      title: z.string().describe('Short clear notification title'),
      message: z.string().describe('Notification body (supports GitHub-Flavored Markdown)'),
      source: z.string().optional().describe('Sender name displayed on the notification badge'),
      urgency: z.enum(['normal', 'high', 'urgent']).optional(),
      links: z.array(LinkSchema).optional().describe('Optional structured clickable link buttons'),
      callbackUrl: z.string().url().optional().describe('Optional webhook URL to receive user response'),
      callbackSecret: z.string().optional().describe('Optional HMAC-SHA256 signing secret for callback'),
      metadata: z.record(z.unknown()).optional().describe('Optional metadata passed back to callback')
    }
  },
  async ({ title, message, source, urgency, links, callbackUrl, callbackSecret, metadata }) =>
    okText(
      await callGateway('/api/v1/notify', {
        method: 'POST',
        body: JSON.stringify({
          source: source || 'AI Agent (MCP)',
          title,
          message,
          links,
          urgency: urgency || 'normal',
          metadata,
          interaction: {
            type: 'confirm',
            actions: [{ id: 'ack', label: '收到', style: 'primary' }]
          },
          callback: callbackUrl
            ? { url: callbackUrl, method: 'POST', secret: callbackSecret, metadata }
            : undefined
        })
      })
    )
)

server.registerTool(
  'desk_ask_user',
  {
    title: 'Ask User via Desktop Pet & Wait for Reply',
    description:
      'Display an interactive prompt (single-select, multi-select, or text reply, supporting full Markdown) on the user desktop and synchronously wait until the user responds.',
    inputSchema: {
      title: z.string().describe('Question or approval title'),
      message: z.string().describe('Context or question details (supports Markdown)'),
      source: z.string().optional(),
      urgency: z.enum(['normal', 'high', 'urgent']).optional(),
      links: z.array(LinkSchema).optional(),
      actions: z
        .array(
          z.object({
            id: z.string(),
            label: z.string(),
            style: z.enum(['primary', 'secondary', 'danger', 'success']).optional(),
            shortcut: z.string().optional()
          })
        )
        .optional(),
      multiSelect: z.boolean().optional(),
      allowInput: z.boolean().optional(),
      inputPlaceholder: z.string().optional(),
      inputRequired: z.boolean().optional(),
      defaultText: z.string().optional(),
      submitLabel: z.string().optional(),
      timeoutSeconds: z.number().int().min(10).max(1800).optional()
    }
  },
  async ({
    title,
    message,
    source,
    urgency,
    links,
    actions,
    multiSelect,
    allowInput,
    inputPlaceholder,
    inputRequired,
    defaultText,
    submitLabel,
    timeoutSeconds
  }) => {
    let type = 'confirm'
    if (multiSelect && actions && actions.length > 0) type = 'multi_select'
    else if (actions && actions.length > 0 && allowInput) type = 'actions_with_input'
    else if (actions && actions.length > 0) type = 'single_select'
    else if (allowInput) type = 'text_input'

    return okText(
      await callGateway('/api/v1/notify', {
        method: 'POST',
        body: JSON.stringify({
          source: source || 'AI Agent (MCP)',
          title,
          message,
          links,
          urgency: urgency || 'high',
          waitForResponse: true,
          timeoutSeconds: timeoutSeconds ?? 300,
          interaction: {
            type,
            actions,
            inputPlaceholder,
            inputRequired,
            defaultText,
            submitLabel
          }
        })
      })
    )
  }
)

server.registerTool(
  'desk_list_notifications',
  {
    title: 'List Desktop Notifications',
    description: 'List pending or historical notifications.',
    inputSchema: {
      status: z.enum(['pending', 'responded', 'dismissed', 'timeout', 'cancelled']).optional(),
      urgency: z.enum(['normal', 'high', 'urgent']).optional(),
      query: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional()
    }
  },
  async ({ status, urgency, query, limit }) => {
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (urgency) params.set('urgency', urgency)
    if (query) params.set('q', query)
    if (limit) params.set('limit', String(limit))
    const qs = params.toString()
    return okText(await callGateway(`/api/v1/notifications${qs ? `?${qs}` : ''}`))
  }
)

server.registerTool(
  'desk_cancel_notification',
  {
    title: 'Cancel Pending Notification',
    description: 'Cancel an active pending notification bubble by ID.',
    inputSchema: {
      id: z.string().describe('Notification ID')
    }
  },
  async ({ id }) =>
    okText(await callGateway(`/api/v1/notifications/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }))
)

server.registerTool(
  'desk_set_dnd',
  {
    title: 'Set Do Not Disturb / Focus Mode',
    description: 'Enable or disable Do Not Disturb mode, optionally for N minutes.',
    inputSchema: {
      enabled: z.boolean().default(true),
      minutes: z.number().int().min(0).max(1440).optional().describe('Duration in minutes (0 or omitted = indefinite)'),
      allowUrgent: z.boolean().optional().describe('Whether urgent notifications bypass DND')
    }
  },
  async ({ enabled, minutes, allowUrgent }) =>
    okText(
      await callGateway('/api/v1/dnd', {
        method: 'POST',
        body: JSON.stringify({ enabled, minutes, allowUrgent })
      })
    )
)

server.registerTool(
  'desk_capture',
  {
    title: 'AI Natural-Language Capture',
    description:
      'Parse natural-language Chinese/English text using DeskPulse AI into structured Todos (including multi-segment Cron) and Notes, optionally committing them immediately.',
    inputSchema: {
      text: z.string().describe('Natural-language instruction or voice transcript'),
      hint: z.enum(['auto', 'todo', 'note']).optional(),
      commit: z.boolean().default(true).describe('Whether to immediately save parsed items')
    }
  },
  async ({ text, hint, commit }) =>
    okText(
      await callGateway('/api/v1/capture', {
        method: 'POST',
        body: JSON.stringify({ text, hint, commit })
      })
    )
)

server.registerTool(
  'desk_add_todo',
  {
    title: 'Create Scheduled Todo / Python Script Task',
    description:
      'Create a scheduled Todo reminder in DeskPulse, optionally attached with a local Python script file or inline Python code. Supports one-shot, daily, weekdays, weekly, hourly, interval, and 5-field (or `;`-combined multi-segment) cron schedules.',
    inputSchema: {
      title: z.string().describe('Todo / scheduled task title'),
      notes: z.string().optional().describe('Optional notes (supports Markdown & clickable URLs)'),
      remindAt: z
        .string()
        .optional()
        .describe('Optional ISO-8601 timestamp (auto-computed for repeating modes if omitted)'),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      repeat: z.enum(['none', 'hourly', 'daily', 'weekdays', 'weekly', 'interval', 'cron']).optional(),
      repeatIntervalMinutes: z.number().int().min(1).max(10080).optional(),
      cronExpression: z
        .string()
        .optional()
        .describe('5-field cron expression (or `;`-separated multi-segment cron, e.g. "0,30 10-17 * * *; 0 18 * * *")'),
      paused: z.boolean().optional(),
      tags: z.array(z.string()).optional(),
      script: z
        .object({
          enabled: z.boolean().default(true),
          mode: z.enum(['file', 'inline']),
          scriptPath: z.string().optional(),
          inlineCode: z.string().optional(),
          args: z.string().optional(),
          cwd: z.string().optional(),
          pythonPath: z.string().optional(),
          env: z.record(z.string()).optional(),
          triggerMode: z.enum(['notify_and_run', 'run_then_notify', 'script_only']).optional(),
          timeoutSeconds: z.number().int().min(5).max(3600).optional(),
          notifyOnFailure: z.boolean().optional(),
          notifyOnComplete: z.boolean().optional()
        })
        .optional()
    }
  },
  async ({ title, notes, remindAt, priority, repeat, repeatIntervalMinutes, cronExpression, paused, tags, script }) =>
    okText(
      await callGateway('/api/v1/todos', {
        method: 'POST',
        body: JSON.stringify({
          title,
          notes,
          dueAt: remindAt,
          remindAt,
          priority: priority || 'medium',
          repeat: repeat || 'none',
          repeatIntervalMinutes,
          cronExpression,
          paused,
          tags,
          script
        })
      })
    )
)

server.registerTool(
  'desk_update_todo',
  {
    title: 'Update / Pause / Complete Todo',
    description: 'Update fields, pause/resume, or complete an existing Todo task by ID.',
    inputSchema: {
      id: z.string(),
      title: z.string().optional(),
      notes: z.string().optional(),
      remindAt: z.string().nullable().optional(),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      repeat: z.enum(['none', 'hourly', 'daily', 'weekdays', 'weekly', 'interval', 'cron']).optional(),
      repeatIntervalMinutes: z.number().int().min(1).max(10080).nullable().optional(),
      cronExpression: z.string().nullable().optional(),
      paused: z.boolean().optional(),
      completed: z.boolean().optional(),
      tags: z.array(z.string()).optional()
    }
  },
  async ({ id, ...patch }) =>
    okText(
      await callGateway(`/api/v1/todos/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
      })
    )
)

server.registerTool(
  'desk_delete_todo',
  {
    title: 'Delete Todo',
    description: 'Delete a Todo task by ID.',
    inputSchema: { id: z.string() }
  },
  async ({ id }) =>
    okText(await callGateway(`/api/v1/todos/${encodeURIComponent(id)}`, { method: 'DELETE' }))
)

server.registerTool(
  'desk_run_todo',
  {
    title: 'Trigger Scheduled Todo / Python Script Immediately',
    description: 'Immediately run an existing Todo task (and/or its attached Python script) without altering its schedule.',
    inputSchema: {
      todoId: z.string().describe('Target Todo task ID'),
      mode: z.enum(['full', 'script_only']).optional(),
      wait: z.boolean().optional()
    }
  },
  async ({ todoId, mode, wait }) =>
    okText(
      await callGateway(`/api/v1/todos/${encodeURIComponent(todoId)}/run`, {
        method: 'POST',
        body: JSON.stringify({ mode: mode || 'full', wait: Boolean(wait) })
      })
    )
)

server.registerTool(
  'desk_list_script_runs',
  {
    title: 'List Python Script Execution Logs',
    description: 'Inspect recent Python script run records including status, duration, exit code, stdout and stderr.',
    inputSchema: {
      todoId: z.string().optional(),
      limit: z.number().int().min(1).max(50).optional()
    }
  },
  async ({ todoId, limit }) => {
    const params = new URLSearchParams()
    if (todoId) params.set('todoId', todoId)
    if (limit) params.set('limit', String(limit))
    const qs = params.toString()
    return okText(await callGateway(`/api/v1/script-runs${qs ? `?${qs}` : ''}`))
  }
)

server.registerTool(
  'desk_cancel_script_run',
  {
    title: 'Cancel Running Python Script',
    description: 'Stop a currently executing Python script run by runId.',
    inputSchema: { runId: z.string() }
  },
  async ({ runId }) =>
    okText(
      await callGateway(`/api/v1/script-runs/${encodeURIComponent(runId)}/cancel`, {
        method: 'POST',
        body: '{}'
      })
    )
)

server.registerTool(
  'desk_list_todos',
  {
    title: 'List DeskPulse Todos',
    description: 'Retrieve active or all Todo reminders and scheduled Python script tasks.',
    inputSchema: {
      includeCompleted: z.boolean().optional(),
      query: z.string().optional()
    }
  },
  async ({ includeCompleted, query }) => {
    const params = new URLSearchParams()
    if (!includeCompleted) params.set('completed', 'false')
    if (query) params.set('q', query)
    const qs = params.toString()
    return okText(await callGateway(`/api/v1/todos${qs ? `?${qs}` : ''}`))
  }
)

server.registerTool(
  'desk_add_note',
  {
    title: 'Save Daily Note / Memo',
    description: 'Save a quick note, idea, meeting summary, or bookmark into DeskPulse Daily Notes.',
    inputSchema: {
      title: z.string().optional(),
      content: z.string().describe('Note body (supports Markdown)'),
      category: z.enum(['daily', 'idea', 'meeting', 'memo', 'link']).optional(),
      tags: z.array(z.string()).optional(),
      pinned: z.boolean().optional()
    }
  },
  async ({ title, content, category, tags, pinned }) =>
    okText(
      await callGateway('/api/v1/notes', {
        method: 'POST',
        body: JSON.stringify({
          title,
          content,
          category: category || 'daily',
          tags: tags || [],
          pinned: Boolean(pinned),
          source: 'api'
        })
      })
    )
)

server.registerTool(
  'desk_update_note',
  {
    title: 'Update Daily Note',
    description: 'Update an existing note (title, content, category, tags, pinned) by ID.',
    inputSchema: {
      id: z.string(),
      title: z.string().optional(),
      content: z.string().optional(),
      category: z.enum(['daily', 'idea', 'meeting', 'memo', 'link']).optional(),
      tags: z.array(z.string()).optional(),
      pinned: z.boolean().optional()
    }
  },
  async ({ id, ...patch }) =>
    okText(
      await callGateway(`/api/v1/notes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
      })
    )
)

server.registerTool(
  'desk_delete_note',
  {
    title: 'Delete Daily Note',
    description: 'Delete a note by ID.',
    inputSchema: { id: z.string() }
  },
  async ({ id }) =>
    okText(await callGateway(`/api/v1/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }))
)

server.registerTool(
  'desk_list_notes',
  {
    title: 'Search / List Daily Notes',
    description: 'Retrieve or search saved Daily Notes in DeskPulse.',
    inputSchema: {
      query: z.string().optional(),
      category: z.enum(['daily', 'idea', 'meeting', 'memo', 'link']).optional()
    }
  },
  async ({ query, category }) => {
    const params = new URLSearchParams()
    if (query) params.set('q', query)
    if (category) params.set('category', category)
    const qs = params.toString()
    return okText(await callGateway(`/api/v1/notes${qs ? `?${qs}` : ''}`))
  }
)

const transport = new StdioServerTransport()
await server.connect(transport)
