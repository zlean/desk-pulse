import type {
  AiConfig,
  AiParsedItem,
  AiParseResult,
  NoteCategory,
  TodoPriority,
  TodoRepeat
} from '@shared/types'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export function isLlmConfigured(ai: AiConfig): boolean {
  const url = ai.llmBaseUrl?.trim()
  if (!url || !ai.llmModel?.trim()) return false
  if (ai.llmApiKey?.trim()) return true
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(url)
}

function buildChatCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(clean)) return clean
  try {
    const parsed = new URL(clean)
    if (parsed.pathname === '' || parsed.pathname === '/') {
      return `${clean}/v1/chat/completions`
    }
  } catch {
    // fall through
  }
  return `${clean}/chat/completions`
}

function buildAudioTranscriptionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '')
  if (/\/audio\/transcriptions$/i.test(clean)) return clean
  try {
    const parsed = new URL(clean)
    if (parsed.pathname === '' || parsed.pathname === '/') {
      return `${clean}/v1/audio/transcriptions`
    }
  } catch {
    // fall through
  }
  return `${clean}/audio/transcriptions`
}

/**
 * Extracts plain text from diverse OpenAI-compatible response shapes:
 * - Standard string `message.content`
 * - Multimodal array `message.content: [{ type: 'text', text: '...' }]`
 * - Legacy `choices[0].text` or Responses API `output_text`
 * - Reasoning/thinking models putting output in `reasoning_content` / `reasoning`
 */
function extractAssistantContent(json: Record<string, unknown>): {
  content: string
  finishReason?: string
  usedReasoningFallback: boolean
} {
  const choices = Array.isArray(json.choices) ? (json.choices as Array<Record<string, unknown>>) : []
  const first = choices[0] ?? {}
  const finishReason = typeof first.finish_reason === 'string' ? first.finish_reason : undefined
  const message = (first.message as Record<string, unknown> | undefined) ?? {}

  const normalizeContent = (raw: unknown): string => {
    if (typeof raw === 'string') return raw.trim()
    if (Array.isArray(raw)) {
      return raw
        .map((part) => {
          if (typeof part === 'string') return part
          if (part && typeof part === 'object') {
            const p = part as Record<string, unknown>
            if (typeof p.text === 'string') return p.text
            if (typeof p.content === 'string') return p.content
          }
          return ''
        })
        .join('')
        .trim()
    }
    return ''
  }

  const direct =
    normalizeContent(message.content) ||
    normalizeContent(first.text) ||
    normalizeContent(json.output_text)

  if (direct) {
    return { content: direct, finishReason, usedReasoningFallback: false }
  }

  // Fallback for reasoning models that returned text inside reasoning_content/reasoning
  const reasoning =
    normalizeContent(message.reasoning_content) || normalizeContent(message.reasoning)
  if (reasoning) {
    return { content: reasoning, finishReason, usedReasoningFallback: true }
  }

  return { content: '', finishReason, usedReasoningFallback: false }
}

/**
 * Strips `<think>...</think>` blocks and extracts the last/most complete balanced JSON object.
 */
export function extractJsonObject<T = unknown>(raw: string): T {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const fenced = withoutThink.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (fenced ? fenced[1] : withoutThink).trim()

  try {
    return JSON.parse(candidate) as T
  } catch {
    // Scan balanced JSON objects from the text (handles preamble/postamble or stray braces)
    const candidates: string[] = []
    let depth = 0
    let start = -1
    let inString = false
    let escaped = false

    for (let i = 0; i < candidate.length; i++) {
      const ch = candidate[i]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') {
        inString = true
      } else if (ch === '{') {
        if (depth === 0) start = i
        depth++
      } else if (ch === '}') {
        depth--
        if (depth === 0 && start >= 0) {
          candidates.push(candidate.slice(start, i + 1))
          start = -1
        }
      }
    }

    // Prefer the last valid JSON object (reasoning models emit final JSON at the end)
    for (let i = candidates.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(candidates[i]) as T
      } catch {
        // continue
      }
    }

    throw new Error('模型输出中未找到合法 JSON 结构')
  }
}

export async function transcribeAudioBuffer(
  ai: AiConfig,
  audioBytes: Uint8Array,
  mimeType = 'audio/webm'
): Promise<{ ok: boolean; text?: string; error?: string }> {
  if (!ai.llmBaseUrl?.trim() || !ai.sttModel?.trim()) {
    return {
      ok: false,
      error: '尚未在 AI 设置中填写语音转写模型（如 whisper-1 或 FunAudioLLM/SenseVoiceSmall）'
    }
  }

  const endpoint = buildAudioTranscriptionsUrl(ai.llmBaseUrl)
  const form = new FormData()
  const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm'
  const copy = new Uint8Array(audioBytes.byteLength)
  copy.set(audioBytes)
  const blob = new Blob([copy.buffer], { type: mimeType })
  form.append('file', blob, `voice.${ext}`)
  form.append('model', ai.sttModel.trim())
  form.append('language', 'zh')

  const headers: Record<string, string> = {}
  if (ai.llmApiKey?.trim()) {
    headers.Authorization = `Bearer ${ai.llmApiKey.trim()}`
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
      signal: controller.signal
    })
    const bodyText = await res.text()
    if (!res.ok) {
      return { ok: false, error: `语音转写失败 (HTTP ${res.status}): ${bodyText.slice(0, 180)}` }
    }
    try {
      const json = JSON.parse(bodyText) as { text?: string }
      return { ok: true, text: (json.text || '').trim() }
    } catch {
      return { ok: true, text: bodyText.trim() }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    clearTimeout(timeout)
  }
}

async function postChatRequest(
  endpoint: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; text: string }> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    })
    return { ok: res.ok, status: res.status, text: await res.text() }
  } finally {
    clearTimeout(timeout)
  }
}

export async function callLlmChat(
  ai: AiConfig,
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {}
): Promise<string> {
  const endpoint = buildChatCompletionsUrl(ai.llmBaseUrl)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (ai.llmApiKey?.trim()) {
    headers.Authorization = `Bearer ${ai.llmApiKey.trim()}`
  }

  const timeoutMs = options.timeoutMs ?? 30000
  const basePayload: Record<string, unknown> = {
    model: ai.llmModel.trim(),
    messages,
    stream: false
  }
  if (typeof options.temperature === 'number') {
    basePayload.temperature = options.temperature
  }
  if (typeof options.maxTokens === 'number') {
    basePayload.max_tokens = options.maxTokens
  }

  let resp = await postChatRequest(endpoint, headers, basePayload, timeoutMs)

  // Auto-retry cleanly for reasoning models (e.g. o1/o3/gpt-5) that reject `max_tokens` or `temperature`
  if (!resp.ok && resp.status === 400 && /max_tokens|max_completion_tokens|temperature/i.test(resp.text)) {
    const compatPayload: Record<string, unknown> = {
      model: ai.llmModel.trim(),
      messages,
      stream: false
    }
    resp = await postChatRequest(endpoint, headers, compatPayload, timeoutMs)
  }

  if (!resp.ok) {
    let detail = resp.text.slice(0, 260)
    try {
      const parsed = JSON.parse(resp.text) as { error?: { message?: string } | string }
      if (typeof parsed.error === 'string') detail = parsed.error
      else if (parsed.error?.message) detail = parsed.error.message
    } catch {
      // keep raw detail
    }
    throw new Error(`HTTP ${resp.status}: ${detail}`)
  }

  let json: Record<string, unknown>
  try {
    json = JSON.parse(resp.text) as Record<string, unknown>
  } catch {
    throw new Error(`供应商返回非 JSON 格式：${resp.text.slice(0, 120)}`)
  }

  let extracted = extractAssistantContent(json)

  // If a reasoning model exhausted `max_tokens` inside thinking and returned empty content, retry uncapped once
  if ((!extracted.content || extracted.usedReasoningFallback) && extracted.finishReason === 'length' && basePayload.max_tokens) {
    const uncapped = { ...basePayload }
    delete uncapped.max_tokens
    const retryResp = await postChatRequest(endpoint, headers, uncapped, timeoutMs)
    if (retryResp.ok) {
      try {
        const retryJson = JSON.parse(retryResp.text) as Record<string, unknown>
        const retryExtracted = extractAssistantContent(retryJson)
        if (retryExtracted.content) extracted = retryExtracted
      } catch {
        // keep first extraction
      }
    }
  }

  if (!extracted.content) {
    const reasonHint = extracted.finishReason ? ` (finish_reason=${extracted.finishReason})` : ''
    throw new Error(`模型未返回有效文本内容${reasonHint}`)
  }
  return extracted.content
}

export async function testLlmConnection(ai: AiConfig): Promise<{
  ok: boolean
  latencyMs?: number
  model?: string
  reply?: string
  error?: string
}> {
  if (!ai.llmBaseUrl?.trim() || !ai.llmModel?.trim()) {
    return { ok: false, error: '请先填写 AI 供应商地址和模型名称' }
  }
  if (!isLlmConfigured(ai)) {
    return { ok: false, error: '请填写 API Key（本地 Ollama/127.0.0.1 可留空）' }
  }

  const start = Date.now()
  try {
    // Generous maxTokens so reasoning/thinking models (Qwen3 / DeepSeek-R1 / Gemini 2.5 / o3) never starve
    const rawReply = await callLlmChat(
      ai,
      [{ role: 'user', content: '请只回复两个字：正常' }],
      { maxTokens: 512, timeoutMs: 22000 }
    )
    const cleaned = rawReply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() || rawReply.trim()
    return {
      ok: true,
      latencyMs: Date.now() - start,
      model: ai.llmModel.trim(),
      reply: cleaned.slice(0, 40)
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function formatLocalIsoWithOffset(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const offsetMin = -date.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const absOff = Math.abs(offsetMin)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.floor(absOff / 60))}:${pad(absOff % 60)}`
}

export async function parseNaturalCapture(
  ai: AiConfig,
  rawText: string,
  hint?: 'auto' | 'todo' | 'note'
): Promise<AiParseResult> {
  const input = rawText.trim()
  if (!input) {
    return { engine: 'offline', summary: '请输入内容', items: [] }
  }

  if (isLlmConfigured(ai)) {
    try {
      const now = new Date()
      const nowLocal = formatLocalIsoWithOffset(now)
      const weekday = WEEKDAY_CN[now.getDay()]

      const systemPrompt = `你是 DeskPulse 桌面效率助手的语义修正与拆解引擎。
当前本地时间：${nowLocal}（${weekday}）。
用户输入可能来自键盘速记或麦克风口语听写（可能存在同音错别字、口语赘词或缺少标点）。请先纠正口语错别字与标点，再拆解为 1 条或多条结构化记录，仅输出合法 JSON，格式如下：
{
  "summary": "一句简短总结",
  "items": [
    {
      "kind": "todo" | "note",
      "title": "简明标题（不超过40字）",
      "content": "可选补充内容或笔记正文（保留所有原URL链接）",
      "remindAt": "若为带时间提醒的 todo，返回带时区的 ISO-8601 字符串，否则省略",
      "priority": "low" | "medium" | "high",
      "repeat": "none" | "daily" | "weekdays" | "weekly",
      "category": "daily" | "idea" | "meeting" | "memo" | "link",
      "tags": ["1到3个简洁标签"]
    }
  ]
}
判定规则：
- 含明确/隐含待办动作或提醒时间（如“提醒我”“待办”“别忘了”“明天下午3点”“10分钟后”）归为 todo。
- 含“记一下”“记录”“灵感”“会议纪要”“备忘”或纯信息/链接收藏归为 note。
- 若一句话同时包含待办和记录，请拆成多条 items。
- 严格保留原文中的所有链接 URL。
${hint === 'todo' ? '- 用户当前在待办场景中录入，优先解析为 todo。' : ''}
${hint === 'note' ? '- 用户当前在随手记场景中录入，除非明确出现“提醒我/别忘了/定时提醒”，否则一律归为 note。' : ''}`

      const reply = await callLlmChat(
        ai,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: input }
        ],
        { temperature: 0.15, maxTokens: 2048, timeoutMs: 28000 }
      )

      const parsed = extractJsonObject<{ summary?: string; items?: AiParsedItem[] }>(reply)
      const normalized = (parsed.items ?? [])
        .filter((it) => it && (it.title || it.content))
        .map((it): AiParsedItem => {
          const validKind =
            it.kind === 'todo' || it.kind === 'note' ? it.kind : hint === 'note' ? 'note' : 'todo'
          let remindAt: string | undefined
          if (it.remindAt) {
            const d = new Date(it.remindAt)
            if (!Number.isNaN(d.getTime())) remindAt = d.toISOString()
          }
          return {
            kind: validKind,
            title: (it.title || it.content || '').trim().slice(0, 120),
            content: it.content?.trim() || undefined,
            remindAt,
            priority:
              it.priority === 'low' || it.priority === 'medium' || it.priority === 'high'
                ? it.priority
                : 'medium',
            repeat:
              it.repeat === 'none' ||
              it.repeat === 'daily' ||
              it.repeat === 'weekdays' ||
              it.repeat === 'weekly'
                ? it.repeat
                : 'none',
            category:
              it.category === 'daily' ||
              it.category === 'idea' ||
              it.category === 'meeting' ||
              it.category === 'memo' ||
              it.category === 'link'
                ? it.category
                : 'daily',
            tags: Array.isArray(it.tags) ? it.tags.map(String).filter(Boolean).slice(0, 5) : []
          }
        })

      if (normalized.length > 0) {
        return {
          engine: 'llm',
          summary: parsed.summary || `AI 已识别 ${normalized.length} 条记录`,
          items: normalized
        }
      }
    } catch (err) {
      const fallback = parseOfflineCapture(input, hint)
      return {
        ...fallback,
        warning: `AI 服务调用失败（${err instanceof Error ? err.message : String(err)}），已自动切换本地智能解析`
      }
    }
  }

  return parseOfflineCapture(input, hint)
}

export function parseOfflineCapture(
  rawText: string,
  hint?: 'auto' | 'todo' | 'note'
): AiParseResult {
  const chunks = rawText
    .split(/[;；\n]+|(?:[,，]?\s*(?:顺便|另外|还有|同时|并且)(?:帮我)?)/)
    .map((s) => s.trim())
    .filter(Boolean)

  const items: AiParsedItem[] = chunks.map((chunk) => parseSingleOfflineChunk(chunk, hint))
  return {
    engine: 'offline',
    summary: `本地引擎已解析 ${items.length} 条内容（配置 AI 供应商后支持更复杂语义拆解）`,
    items
  }
}

function parseSingleOfflineChunk(raw: string, hint?: 'auto' | 'todo' | 'note'): AiParsedItem {
  let text = raw.trim()

  const tags: string[] = []
  text = text
    .replace(/#([\u4e00-\u9fa5A-Za-z0-9_-]{1,16})/g, (_m, tag) => {
      tags.push(tag)
      return ''
    })
    .trim()

  let priority: TodoPriority = 'medium'
  if (/(紧急|非常重要|务必|!高|!紧急|\bP0\b|\bP1\b)/i.test(text)) {
    priority = 'high'
    text = text.replace(/(!高|!紧急|\bP0\b|\bP1\b)/gi, '').trim()
  }

  let repeat: TodoRepeat = 'none'
  if (/每天|每日/.test(text)) repeat = 'daily'
  else if (/工作日|周一到周五/.test(text)) repeat = 'weekdays'
  else if (/每周|每星期/.test(text)) repeat = 'weekly'

  const remindAt = extractChineseDateTime(text)

  const explicitReminderCue = /(提醒我|定时提醒|别忘了|待办|^todo[:：]?)/i.test(text)
  const hasTodoCue =
    Boolean(remindAt) ||
    explicitReminderCue ||
    /^(提醒|记得|需要|安排)/.test(text) ||
    /(截止|交周报|开会|复盘)/.test(text)
  const hasNoteCue =
    /^(记一下|记录|随手记|笔记|备忘|灵感|会议纪要|收藏|note[:：]?)/i.test(text) ||
    /(灵感|刚刚想到|想法是|记录一下|结论|纪要)/.test(text)

  let kind: 'todo' | 'note'
  if (hint === 'note') {
    // In Notes context, preserve as note unless user explicitly asked for a reminder
    kind = explicitReminderCue ? 'todo' : 'note'
  } else if (hint === 'todo') {
    kind = hasNoteCue && !remindAt && !explicitReminderCue ? 'note' : 'todo'
  } else if (hasNoteCue && !remindAt) {
    kind = 'note'
  } else if (hasTodoCue) {
    kind = 'todo'
  } else {
    kind = 'note'
  }

  if (kind === 'todo') {
    const cleanTitle = text
      .replace(/^(请|帮我)?(提醒我|提醒|待办|记得|别忘了|todo[:：]?)\s*/i, '')
      .replace(/^(\d{1,3}\s*(分钟后|小时后|天后)|半小时后)\s*/, '')
      .replace(
        /^(今天|明天|后天|今晚|明早|明晚)?\s*(上午|早上|中午|下午|晚上)?\s*\d{1,2}[:：点时](\d{1,2}分?|半)?\s*(提醒我|记得|去)?/,
        ''
      )
      .trim()

    return {
      kind: 'todo',
      title: (cleanTitle || text).slice(0, 120),
      remindAt,
      priority,
      repeat,
      tags: tags.length > 0 ? tags : remindAt ? ['定时提醒'] : []
    }
  }

  let category: NoteCategory = 'daily'
  if (/https?:\/\//i.test(text)) category = 'link'
  else if (/(灵感|想法|点子|脑暴)/.test(text)) category = 'idea'
  else if (/(会议|同步|评审|纪要|对齐)/.test(text)) category = 'meeting'
  else if (/(备忘|账号|密码|地址|记住|注意)/.test(text)) category = 'memo'

  const cleanContent = text
    .replace(/^(帮我)?(记一下|记录一下|记录|随手记|笔记|备忘|note[:：]?)\s*/i, '')
    .trim()

  return {
    kind: 'note',
    title: cleanContent.length > 26 ? `${cleanContent.slice(0, 24)}…` : cleanContent,
    content: cleanContent || text,
    category,
    tags
  }
}

export function extractChineseDateTime(text: string): string | undefined {
  const now = new Date()

  if (/半小时后|半个小时后/.test(text)) {
    return new Date(now.getTime() + 30 * 60 * 1000).toISOString()
  }

  const rel = text.match(/(\d{1,3})\s*(分钟后|分钟|小时后|个小时后|天后|min|m|hr|h)(?![A-Za-z])/i)
  if (rel) {
    const n = Number.parseInt(rel[1], 10)
    const unit = rel[2].toLowerCase()
    if (unit.startsWith('分') || unit === 'min' || unit === 'm') {
      return new Date(now.getTime() + n * 60000).toISOString()
    }
    if (unit.startsWith('小') || unit.startsWith('个') || unit === 'hr' || unit === 'h') {
      return new Date(now.getTime() + n * 3600000).toISOString()
    }
    if (unit.startsWith('天')) {
      return new Date(now.getTime() + n * 86400000).toISOString()
    }
  }

  const explicit = text.match(
    /(今天|明天|后天|今晚|明早|明晚|@)?\s*(上午|早上|中午|下午|晚上)?\s*(\d{1,2})(?:[:：](\d{2})|[点时](?:(\d{1,2})分?|(半))?)/
  )
  if (explicit) {
    const dayTok = explicit[1]
    const period = explicit[2]
    let hh = Number.parseInt(explicit[3], 10)
    const mm = explicit[4]
      ? Number.parseInt(explicit[4], 10)
      : explicit[5]
        ? Number.parseInt(explicit[5], 10)
        : explicit[6] === '半'
          ? 30
          : 0

    if ((period === '下午' || period === '晚上' || dayTok === '今晚' || dayTok === '明晚') && hh < 12) {
      hh += 12
    }
    if (period === '中午' && hh < 11) {
      hh += 12
    }

    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      const d = new Date(now)
      d.setSeconds(0, 0)
      d.setHours(hh, mm)
      if (dayTok === '明天' || dayTok === '明早' || dayTok === '明晚') {
        d.setDate(d.getDate() + 1)
      } else if (dayTok === '后天') {
        d.setDate(d.getDate() + 2)
      } else if (!dayTok || dayTok === '@') {
        if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1)
      }
      return d.toISOString()
    }
  }

  return undefined
}
