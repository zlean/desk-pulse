#!/usr/bin/env node

/**
 * DeskPulse MCP Server (stdio)
 * Allows Claude Desktop, Codex, Cursor, T3 Code, and any MCP-compatible AI agent
 * to send strong desktop notifications, ask the user interactive questions via the
 * floating desktop pet/widget (waiting synchronously for their answer), and create Todos.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const BASE_URL = (process.env.DESKPULSE_URL || 'http://127.0.0.1:47890').replace(/\/+$/, '')
const API_TOKEN = process.env.DESKPULSE_TOKEN || ''

async function callGateway(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  }
  if (API_TOKEN) {
    headers.Authorization = `Bearer ${API_TOKEN}`
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers
  })
  const text = await res.text()
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = { raw: text }
  }
  if (!res.ok) {
    throw new Error(parsed?.error || `DeskPulse gateway error HTTP ${res.status}`)
  }
  return parsed
}

const server = new McpServer({
  name: 'deskpulse',
  version: '0.2.2'
})

const LinkSchema = z.object({
  label: z.string().optional().describe('Clickable link button label'),
  url: z.string().url().describe('HTTP/HTTPS target URL')
})

server.registerTool(
  'desk_notify',
  {
    title: 'Send Strong Desktop Notification',
    description:
      'Push a visible strong notification bubble to the user via the DeskPulse desktop pet/widget. Supports clickable links (inline URLs, Markdown links, or structured links) and optional async callback URL.',
    inputSchema: {
      title: z.string().describe('Short clear notification title'),
      message: z
        .string()
        .describe('Detailed message body. Inline URLs and Markdown [label](https://...) are clickable.'),
      source: z.string().optional().describe('Calling app/agent name (default: MCP Agent)'),
      urgency: z
        .enum(['normal', 'high', 'urgent'])
        .optional()
        .describe('Urgency level controlling visual pulse and chime'),
      links: z.array(LinkSchema).optional().describe('Optional clickable external link buttons'),
      callbackUrl: z
        .string()
        .url()
        .optional()
        .describe('Optional HTTP webhook URL to notify when user acknowledges the alert')
    }
  },
  async ({ title, message, source, urgency, links, callbackUrl }) => {
    const result = await callGateway('/api/v1/notify', {
      method: 'POST',
      body: JSON.stringify({
        source: source || 'MCP Agent',
        title,
        message,
        links,
        urgency: urgency || 'normal',
        waitForResponse: false,
        interaction: {
          type: 'confirm',
          actions: [{ id: 'ack', label: '收到', style: 'primary' }]
        },
        callback: callbackUrl ? { url: callbackUrl, method: 'POST' } : undefined
      })
    })

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
)

server.registerTool(
  'desk_ask_user',
  {
    title: 'Ask User via Desktop Pet Bubble',
    description:
      'Display an interactive strong-reminder bubble on the user desktop pet/widget and wait synchronously until the user clicks an option, selects multiple options, or submits a text reply.',
    inputSchema: {
      title: z.string().describe('Question title shown on the desktop bubble'),
      message: z
        .string()
        .describe('Question context. Inline URLs and Markdown [label](https://...) are clickable.'),
      source: z.string().optional().describe('Agent or tool display name'),
      urgency: z.enum(['normal', 'high', 'urgent']).optional(),
      links: z.array(LinkSchema).optional().describe('Optional clickable reference links'),
      options: z
        .array(
          z.object({
            id: z.string().describe('Machine-readable option ID returned on selection'),
            label: z.string().describe('Button label shown to user'),
            style: z.enum(['primary', 'secondary', 'danger', 'success']).optional()
          })
        )
        .optional()
        .describe('Selectable action buttons'),
      multiSelect: z.boolean().optional().describe('Allow selecting multiple options'),
      allowTextInput: z
        .boolean()
        .optional()
        .describe('Include a text input field so the user can type a custom reply'),
      inputPlaceholder: z.string().optional().describe('Placeholder for the text input box'),
      timeoutSeconds: z
        .number()
        .int()
        .min(10)
        .max(1800)
        .optional()
        .describe('How long to wait for the user before timing out (default: 300s)')
    }
  },
  async ({
    title,
    message,
    source,
    urgency,
    links,
    options,
    multiSelect,
    allowTextInput,
    inputPlaceholder,
    timeoutSeconds
  }) => {
    const hasOptions = Array.isArray(options) && options.length > 0
    let type = 'text_input'
    if (multiSelect && hasOptions) type = 'multi_select'
    else if (hasOptions && allowTextInput) type = 'actions_with_input'
    else if (hasOptions) type = 'single_select'
    else if (allowTextInput === false) type = 'confirm'

    const effectiveActions =
      hasOptions
        ? options
        : type === 'confirm'
          ? [{ id: 'ack', label: '确认', style: 'primary' }]
          : undefined

    const result = await callGateway('/api/v1/notify', {
      method: 'POST',
      body: JSON.stringify({
        source: source || 'MCP Agent',
        title,
        message,
        links,
        urgency: urgency || 'high',
        waitForResponse: true,
        timeoutSeconds: timeoutSeconds || 300,
        interaction: {
          type,
          actions: effectiveActions,
          inputPlaceholder: inputPlaceholder || '请输入你的回复...'
        }
      })
    })

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
)

server.registerTool(
  'desk_add_todo',
  {
    title: 'Add Scheduled Todo / Python Script Task',
    description:
      'Create a scheduled Todo reminder in DeskPulse, optionally attached with a local Python script file or inline Python code that runs together with (or before/instead of) the desktop notification. Supports one-shot, daily, weekdays, weekly, hourly, interval, and 5-field cron schedules.',
    inputSchema: {
      title: z.string().describe('Todo / scheduled task title'),
      notes: z.string().optional().describe('Optional notes (supports clickable URLs)'),
      remindAt: z
        .string()
        .optional()
        .describe('Optional ISO-8601 timestamp when DeskPulse should trigger (auto-computed for cron/interval/hourly if omitted)'),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      repeat: z.enum(['none', 'hourly', 'daily', 'weekdays', 'weekly', 'interval', 'cron']).optional(),
      repeatIntervalMinutes: z
        .number()
        .int()
        .min(1)
        .max(10080)
        .optional()
        .describe('Interval in minutes when repeat is "interval"'),
      cronExpression: z
        .string()
        .optional()
        .describe('5-field cron expression (e.g. "0 9 * * 1-5") when repeat is "cron"'),
      script: z
        .object({
          enabled: z.boolean().default(true),
          mode: z.enum(['file', 'inline']).describe('Run a local .py file or inline Python code'),
          scriptPath: z.string().optional().describe('Path to local .py file when mode is "file"'),
          inlineCode: z.string().optional().describe('Python source code when mode is "inline"'),
          args: z.string().optional().describe('Optional CLI arguments passed to the Python script'),
          cwd: z.string().optional().describe('Optional working directory'),
          pythonPath: z.string().optional().describe('Optional custom Python interpreter path (e.g. venv)'),
          triggerMode: z
            .enum(['notify_and_run', 'run_then_notify', 'script_only'])
            .optional()
            .describe('notify_and_run: alert and run script simultaneously; run_then_notify: include script output in alert; script_only: run silently (alerts on failure)'),
          timeoutSeconds: z.number().int().min(5).max(3600).optional(),
          notifyOnFailure: z.boolean().optional(),
          notifyOnComplete: z.boolean().optional()
        })
        .optional()
        .describe('Optional Python script automation attached to this scheduled task')
    }
  },
  async ({ title, notes, remindAt, priority, repeat, repeatIntervalMinutes, cronExpression, script }) => {
    const result = await callGateway('/api/v1/todos', {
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
        script
      })
    })
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
)

server.registerTool(
  'desk_run_todo',
  {
    title: 'Trigger Scheduled Todo or Python Script Now',
    description:
      'Immediately trigger a DeskPulse scheduled task (notification + Python script, or script-only test run) without altering its upcoming schedule.',
    inputSchema: {
      todoId: z.string().describe('Target Todo task ID'),
      scriptOnly: z.boolean().optional().describe('Set true to execute only the attached Python script without firing the reminder'),
      wait: z.boolean().optional().describe('Set true to wait for Python script completion and return stdout/stderr/exitCode')
    }
  },
  async ({ todoId, scriptOnly, wait }) => {
    const result = await callGateway(`/api/v1/todos/${encodeURIComponent(todoId)}/run`, {
      method: 'POST',
      body: JSON.stringify({
        mode: scriptOnly ? 'script_only' : 'full',
        wait: Boolean(wait)
      })
    })
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
)

server.registerTool(
  'desk_list_script_runs',
  {
    title: 'List Python Script Execution Logs',
    description: 'Fetch recent Python script execution history (status, exit code, stdout, stderr, duration) for scheduled tasks.',
    inputSchema: {
      todoId: z.string().optional().describe('Optional Todo task ID to filter logs'),
      limit: z.number().int().min(1).max(100).optional().describe('Max records to return (default 20)')
    }
  },
  async ({ todoId, limit }) => {
    const params = new URLSearchParams()
    if (todoId) params.set('todoId', todoId)
    if (limit) params.set('limit', String(limit))
    const qs = params.toString() ? `?${params.toString()}` : ''
    const result = await callGateway(`/api/v1/script-runs${qs}`)
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
)

server.registerTool(
  'desk_list_todos',
  {
    title: 'List DeskPulse Todos',
    description: 'Fetch active or completed Todo reminders stored in DeskPulse.',
    inputSchema: {
      includeCompleted: z.boolean().optional().describe('Set true to include completed items')
    }
  },
  async ({ includeCompleted }) => {
    const query = includeCompleted ? '' : '?completed=false'
    const result = await callGateway(`/api/v1/todos${query}`)
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
)

server.registerTool(
  'desk_add_note',
  {
    title: 'Save Daily Note or Memo',
    description: 'Record a daily note, idea, meeting summary, or link bookmark into DeskPulse.',
    inputSchema: {
      content: z.string().describe('Note content (supports inline clickable URLs)'),
      title: z.string().optional().describe('Optional short title'),
      category: z.enum(['daily', 'idea', 'meeting', 'memo', 'link']).optional(),
      tags: z.array(z.string()).optional().describe('Optional tags')
    }
  },
  async ({ content, title, category, tags }) => {
    const result = await callGateway('/api/v1/notes', {
      method: 'POST',
      body: JSON.stringify({
        title,
        content,
        category: category || 'daily',
        tags: tags || [],
        source: 'ai'
      })
    })
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
)

server.registerTool(
  'desk_list_notes',
  {
    title: 'Search DeskPulse Notes',
    description: 'List or search saved daily notes and memos in DeskPulse.',
    inputSchema: {
      query: z.string().optional().describe('Optional keyword search across title, content, and tags')
    }
  },
  async ({ query }) => {
    const qs = query ? `?q=${encodeURIComponent(query)}` : ''
    const result = await callGateway(`/api/v1/notes${qs}`)
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
)

async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error('[DeskPulse MCP Server] Fatal error:', err)
  process.exit(1)
})
