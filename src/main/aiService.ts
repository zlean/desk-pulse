import type {
  AiConfig,
  AiParsedItem,
  AiParseResult,
  NoteCategory,
  TodoPriority,
  TodoRepeat
} from '@shared/types'
import {
  buildCronForTimeWindow,
  computeInitialScheduleDate,
  computeNextCronDate,
  computeNextScheduleDate,
  isDateMatchingCron,
  normalizeCronExpression,
  parseCronExpression
} from '@shared/schedule'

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

const VALID_REPEATS = new Set<TodoRepeat>([
  'none',
  'hourly',
  'daily',
  'weekdays',
  'weekly',
  'interval',
  'cron'
])

function formatLocalIsoWithOffset(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const offsetMin = -date.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const absOff = Math.abs(offsetMin)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.floor(absOff / 60))}:${pad(absOff % 60)}`
}

/**
 * Sanitizes LLM-emitted cron strings into valid standard 5-field (or `;`-combined) cron expressions.
 * Also gracefully recovers common 6-field / 7-field Quartz cron formats (leading `0` seconds, `?` wildcards).
 */
export function sanitizeCronExpression(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined

  const rawParts = raw
    .replace(/；/g, ';')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)

  if (rawParts.length === 0) return undefined

  const normalizedParts: string[] = []
  for (const part of rawParts) {
    const fields = part.replace(/\?/g, '*').split(/\s+/).filter(Boolean)
    if (fields.length === 5) {
      normalizedParts.push(fields.join(' '))
    } else if (fields.length === 6 && /^0+$/.test(fields[0])) {
      normalizedParts.push(fields.slice(1).join(' '))
    } else if (fields.length === 7 && /^0+$/.test(fields[0]) && fields[6] === '*') {
      normalizedParts.push(fields.slice(1, 6).join(' '))
    } else {
      return undefined
    }
  }

  const candidate = normalizeCronExpression(normalizedParts.join('; '))
  return parseCronExpression(candidate).valid ? candidate : undefined
}

function parseIntervalMinutes(raw: unknown): number | undefined {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : Number.NaN
  if (!Number.isFinite(num) || num < 1) return undefined
  return Math.max(1, Math.min(10080, Math.round(num)))
}

function bumpToNextWeekday(date: Date): Date {
  const d = new Date(date.getTime())
  while (d.getDay() === 0 || d.getDay() === 6) {
    d.setDate(d.getDate() + 1)
  }
  return d
}

interface ExtractedSchedule {
  repeat: TodoRepeat
  repeatIntervalMinutes?: number
  cronExpression?: string
  remindAt?: string
  richPattern?: 'window_cron' | 'multi_time_cron' | 'weekday_cron' | 'monthly_cron' | 'hourly_cron' | 'interval' | 'hourly'
}

function parseChineseSmallInt(token: string): number | undefined {
  const clean = token.trim()
  if (/^\d+$/.test(clean)) return Number.parseInt(clean, 10)
  const digits: Record<string, number> = {
    零: 0,
    〇: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9
  }
  if (clean === '十') return 10
  if (clean.startsWith('十') && clean.length === 2 && digits[clean[1]] !== undefined) {
    return 10 + digits[clean[1]]
  }
  if (clean.endsWith('十') && clean.length === 2 && digits[clean[0]] !== undefined) {
    return digits[clean[0]] * 10
  }
  if (clean.length === 3 && clean[1] === '十' && digits[clean[0]] !== undefined && digits[clean[2]] !== undefined) {
    return digits[clean[0]] * 10 + digits[clean[2]]
  }
  if (clean.length === 1 && digits[clean] !== undefined) {
    return digits[clean]
  }
  return undefined
}

function adjustHourByPeriod(hour: number, period?: string): number {
  let h = hour
  if ((period === '下午' || period === '晚上' || period === '傍晚' || period === '今晚' || period === '明晚') && h >= 1 && h < 12) {
    h += 12
  } else if (period === '中午' && h >= 1 && h <= 10) {
    h += 12
  } else if (period === '凌晨' && h === 12) {
    h = 0
  }
  return h
}

function parseClockTimeMatch(
  period: string | undefined,
  hourTok: string,
  colonMinTok: string | undefined,
  cnMinTok: string | undefined,
  halfTok: string | undefined
): { hour: number; minute: number } | undefined {
  const rawH = parseChineseSmallInt(hourTok)
  if (rawH === undefined) return undefined
  const minute = colonMinTok
    ? Number.parseInt(colonMinTok, 10)
    : cnMinTok
      ? (parseChineseSmallInt(cnMinTok) ?? Number.NaN)
      : halfTok === '半'
        ? 30
        : 0
  if (!Number.isFinite(minute) || minute < 0 || minute > 59) return undefined
  const hour = adjustHourByPeriod(rawH, period)
  if (hour < 0 || hour > 24 || (hour === 24 && minute > 0)) return undefined
  return { hour, minute }
}

const WEEKDAY_CHAR_TO_CRON: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  '0': 0,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 0
}

function extractWeekdayScope(text: string): { dowExpr?: string; singleDow?: number; explicitDaily?: boolean } {
  if (/工作日|周一[到至\-—]周五|星期一[到至\-—]星期五/.test(text)) {
    return { dowExpr: '1-5' }
  }
  if (/周末|双休日|周六[和与、到至\-—]周?[日天]/.test(text)) {
    return { dowExpr: '0,6' }
  }
  const weekdayListMatch = text.match(
    /每?(?:周|星期|礼拜)([一二三四五六日天1-7](?:[、,，和与及\s]*(?:周|星期|礼拜)?[一二三四五六日天1-7])*)/
  )
  if (weekdayListMatch) {
    const rawList = weekdayListMatch[1].replace(/(?:周|星期|礼拜)/g, '')
    const nums = Array.from(
      new Set(
        Array.from(rawList)
          .map((ch) => WEEKDAY_CHAR_TO_CRON[ch])
          .filter((n): n is number => n !== undefined)
      )
    ).sort((a, b) => a - b)
    if (nums.length > 1) {
      return { dowExpr: nums.join(',') }
    }
    if (nums.length === 1) {
      return { dowExpr: String(nums[0]), singleDow: nums[0] }
    }
  }
  if (/每天|每日/.test(text)) {
    return { dowExpr: '*', explicitDaily: true }
  }
  return {}
}

function extractRepeatStep(text: string): { stepMinutes?: number; onTheHour?: boolean; explicitHourlyWord?: boolean } {
  if (/每隔?\s*半个?小时/.test(text)) {
    return { stepMinutes: 30 }
  }
  if (/每(?:个)?小时整点|每个?整点/.test(text)) {
    return { stepMinutes: 60, onTheHour: true }
  }
  const minMatch = text.match(/每隔?\s*(\d{1,4}|[一二两三四五六七八九十]{1,3})\s*(?:分钟|分)(?!钟?后)/)
  if (minMatch) {
    const n = parseChineseSmallInt(minMatch[1])
    if (n && n >= 1 && n <= 10080) return { stepMinutes: n }
  }
  const hrMatch = text.match(/每隔?\s*(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*(?:个小时|小时)(?!后)/)
  if (hrMatch) {
    const n = parseChineseSmallInt(hrMatch[1])
    if (n && n >= 1 && n <= 168) return { stepMinutes: n * 60 }
  }
  if (/每(?:个)?小时(?!后)/.test(text)) {
    return { stepMinutes: 60, explicitHourlyWord: true }
  }
  return {}
}

const CLOCK_NUM = '(?:\\d{1,2}|[一二两三四五六七八九十]{1,3})'
const PERIOD_TOKEN = '(上午|早上|清晨|凌晨|中午|下午|晚上|傍晚)'

function extractOfflineSchedule(text: string, nowMs = Date.now()): ExtractedSchedule {
  const scope = extractWeekdayScope(text)
  const stepInfo = extractRepeatStep(text)

  // 1. Time window + repeat step -> exact (single or `;`-combined) cron expression
  // Examples: "每天早上10点到18点之间，每半个小时提醒一次要喝水", "工作日 9:30 到 18:00 每30分钟提醒"
  const windowRe = new RegExp(
    `${PERIOD_TOKEN}?\\s*(${CLOCK_NUM})(?:[:：](\\d{2})|[点时](?:(\\d{1,2}|[一二两三四五六七八九十]{1,3})分?|(半))?)\\s*(?:到|至|~|—|-)\\s*${PERIOD_TOKEN}?\\s*(${CLOCK_NUM})(?:[:：](\\d{2})|[点时](?:(\\d{1,2}|[一二两三四五六七八九十]{1,3})分?|(半))?)`
  )
  const winMatch = text.match(windowRe)
  if (winMatch && stepInfo.stepMinutes) {
    const startPeriod = winMatch[1]
    const endPeriod = winMatch[6]
    const start = parseClockTimeMatch(startPeriod, winMatch[2], winMatch[3], winMatch[4], winMatch[5])
    const end = parseClockTimeMatch(endPeriod, winMatch[7], winMatch[8], winMatch[9], winMatch[10])
    if (start && end) {
      let endHour = end.hour
      const explicitMorningEnd = endPeriod === '凌晨' || endPeriod === '早上' || endPeriod === '清晨' || endPeriod === '上午'
      if (endHour <= start.hour && endHour < 12 && !explicitMorningEnd) {
        endHour += 12
      }
      const cron = buildCronForTimeWindow({
        startHour: start.hour,
        startMinute: start.minute,
        endHour,
        endMinute: end.minute,
        stepMinutes: stepInfo.stepMinutes,
        daysOfWeek: scope.dowExpr ?? '*'
      })
      if (cron) {
        return {
          repeat: 'cron',
          cronExpression: cron,
          remindAt: computeNextCronDate(cron, nowMs),
          richPattern: 'window_cron'
        }
      }
    }
  }

  // Extract standalone clock times (for monthly / multi-time / weekday cron rules)
  const allTimesRe = new RegExp(
    `${PERIOD_TOKEN}?\\s*(${CLOCK_NUM})(?:[:：](\\d{2})|[点时](?:(\\d{1,2}|[一二两三四五六七八九十]{1,3})分?|(半))?)`,
    'g'
  )
  const explicitTimes: Array<{ hour: number; minute: number }> = []
  if (!winMatch) {
    for (const m of text.matchAll(allTimesRe)) {
      const parsed = parseClockTimeMatch(m[1], m[2], m[3], m[4], m[5])
      if (parsed && parsed.hour <= 23) {
        const dup = explicitTimes.some((t) => t.hour === parsed.hour && t.minute === parsed.minute)
        if (!dup) explicitTimes.push(parsed)
      }
    }
  }

  // 2. Monthly day rules: "每月1号和15号早上9点半提醒报销"
  const monthlyMatch = text.match(/每个?月\s*((?:\d{1,2}|[一二三四五六七八九十]{1,3})[号日](?:[、,，和与及\s]*(?:\d{1,2}|[一二三四五六七八九十]{1,3})[号日])*)/)
  if (monthlyMatch) {
    const dayNums = Array.from(
      new Set(
        Array.from(monthlyMatch[1].matchAll(/(\d{1,2}|[一二三四五六七八九十]{1,3})[号日]/g))
          .map((m) => parseChineseSmallInt(m[1]))
          .filter((d): d is number => d !== undefined && d >= 1 && d <= 31)
      )
    ).sort((a, b) => a - b)

    if (dayNums.length > 0) {
      const times = explicitTimes.length > 0 ? explicitTimes : [{ hour: 9, minute: 0 }]
      const domExpr = dayNums.join(',')
      const cron = normalizeCronExpression(
        times.map((t) => `${t.minute} ${t.hour} ${domExpr} * *`).join('; ')
      )
      if (parseCronExpression(cron).valid) {
        return {
          repeat: 'cron',
          cronExpression: cron,
          remindAt: computeNextCronDate(cron, nowMs),
          richPattern: 'monthly_cron'
        }
      }
    }
  }

  // 3. Multiple explicit clock times with recurring day scope: "每天上午10点和下午3点半提醒吃药"
  if (explicitTimes.length >= 2 && (scope.dowExpr || /每天|每日|工作日|每?周|星期/.test(text))) {
    const dow = scope.dowExpr ?? '*'
    const cron = normalizeCronExpression(
      explicitTimes.map((t) => `${t.minute} ${t.hour} * * ${dow}`).join('; ')
    )
    if (parseCronExpression(cron).valid) {
      return {
        repeat: 'cron',
        cronExpression: cron,
        remindAt: computeNextCronDate(cron, nowMs),
        richPattern: 'multi_time_cron'
      }
    }
  }

  // 4. Multi-weekday or weekend cron: "每周一、三、五晚上8点提醒健身", "周末早上10点"
  if (scope.dowExpr && scope.dowExpr !== '*' && scope.dowExpr !== '1-5' && scope.singleDow === undefined) {
    const times = explicitTimes.length > 0 ? explicitTimes : [{ hour: 9, minute: 0 }]
    const cron = normalizeCronExpression(
      times.map((t) => `${t.minute} ${t.hour} * * ${scope.dowExpr}`).join('; ')
    )
    if (parseCronExpression(cron).valid) {
      return {
        repeat: 'cron',
        cronExpression: cron,
        remindAt: computeNextCronDate(cron, nowMs),
        richPattern: 'weekday_cron'
      }
    }
  }

  // 5. Plain recurring interval / hourly (without time window)
  if (stepInfo.onTheHour) {
    const dow = scope.dowExpr ?? '*'
    const cron = `0 * * * ${dow}`
    return {
      repeat: 'cron',
      cronExpression: cron,
      remindAt: computeNextCronDate(cron, nowMs),
      richPattern: 'hourly_cron'
    }
  }

  if (stepInfo.stepMinutes) {
    // If user also restricted to weekdays/weekends (e.g. "工作日每半小时喝水"), express via cron when divisible into 60
    if (scope.dowExpr && scope.dowExpr !== '*') {
      const cron = buildCronForTimeWindow({
        startHour: 0,
        startMinute: 0,
        endHour: 23,
        endMinute: 59,
        stepMinutes: stepInfo.stepMinutes,
        daysOfWeek: scope.dowExpr
      })
      if (cron) {
        return {
          repeat: 'cron',
          cronExpression: cron,
          remindAt: computeNextCronDate(cron, nowMs),
          richPattern: 'window_cron'
        }
      }
    }

    if (stepInfo.explicitHourlyWord && stepInfo.stepMinutes === 60) {
      return {
        repeat: 'hourly',
        remindAt: computeInitialScheduleDate({ repeat: 'hourly' }, nowMs),
        richPattern: 'hourly'
      }
    }
    return {
      repeat: 'interval',
      repeatIntervalMinutes: stepInfo.stepMinutes,
      remindAt: computeInitialScheduleDate(
        { repeat: 'interval', repeatIntervalMinutes: stepInfo.stepMinutes },
        nowMs
      ),
      richPattern: 'interval'
    }
  }

  // 6. Standard single-time daily / weekdays / weekly / one-shot
  let repeat: TodoRepeat = 'none'
  if (scope.dowExpr === '1-5') repeat = 'weekdays'
  else if (scope.singleDow !== undefined || /每周|每星期|每礼拜/.test(text)) repeat = 'weekly'
  else if (scope.explicitDaily) repeat = 'daily'

  let remindAt = extractChineseDateTime(text, nowMs)

  // Align single specific weekday ("每周五下午5点") to that exact weekday
  if (repeat === 'weekly' && scope.singleDow !== undefined) {
    const base = remindAt ? new Date(remindAt) : new Date(nowMs)
    if (!remindAt) base.setHours(9, 0, 0, 0)
    base.setSeconds(0, 0)
    const now = new Date(nowMs)
    let diff = (scope.singleDow - base.getDay() + 7) % 7
    base.setDate(base.getDate() + diff)
    if (base.getTime() <= now.getTime()) {
      base.setDate(base.getDate() + 7)
    }
    remindAt = base.toISOString()
  } else if (repeat === 'weekdays' && remindAt) {
    const d = bumpToNextWeekday(new Date(remindAt))
    remindAt = d.toISOString()
  }

  return { repeat, remindAt }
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
      const nowMs = now.getTime()
      const nowLocal = formatLocalIsoWithOffset(now)
      const weekday = WEEKDAY_CN[now.getDay()]

      const systemPrompt = `你是 DeskPulse 桌面效率助手的语义修正与定时任务解析引擎。
当前本地时间：${nowLocal}（${weekday}）。
用户输入可能来自键盘速记或麦克风口语听写（可能存在同音错别字、口语赘词或缺少标点）。请先纠正口语错别字与标点，再拆解为 1 条或多条结构化记录，仅输出合法 JSON，格式如下：
{
  "summary": "一句简短总结",
  "items": [
    {
      "kind": "todo" | "note",
      "title": "简明标题（不超过40字）",
      "content": "可选补充说明或笔记正文（保留所有原URL链接）",
      "remindAt": "带时区的 ISO-8601 字符串（如 2026-12-30T10:00:00+08:00）；周期任务可填首次未来触发时间，也可省略由系统自动推算",
      "priority": "low" | "medium" | "high",
      "repeat": "none" | "hourly" | "daily" | "weekdays" | "weekly" | "interval" | "cron",
      "repeatIntervalMinutes": 30,
      "cronExpression": "标准5段Cron（分 时 日 月 周），多条规则用英文分号 ; 分隔",
      "category": "daily" | "idea" | "meeting" | "memo" | "link",
      "tags": ["1到3个简洁标签"]
    }
  ]
}

分类判定：
- 含明确/隐含待办动作、提醒或定时执行（如“提醒我”“待办”“别忘了”“每半小时”“每天9点”“明天下午3点”“10分钟后”）归为 todo。
- 含“记一下”“记录”“灵感”“会议纪要”“备忘”或纯信息/链接收藏归为 note。
- 若一句话同时包含待办和记录，请拆成多条 items；严格保留原文中的所有链接 URL。
${hint === 'todo' ? '- 用户当前在待办场景中录入，优先解析为 todo。' : ''}
${hint === 'note' ? '- 用户当前在随手记场景中录入，除非明确出现“提醒我/别忘了/定时提醒”，否则一律归为 note。' : ''}

定时与重复规则（核心，务必准确选用 repeat 类型）：
1. "none"：一次性提醒，必须给出未来的 remindAt；省略 repeatIntervalMinutes 和 cronExpression。
2. "daily" / "weekdays" / "weekly"：仅用于每天/工作日/每周【单一固定时刻】的提醒（如“每天 09:00”“工作日 18:00”“每周五 17:00”），需给出下次未来触发的 remindAt。
3. "hourly"：每小时触发一次且无时段限制（如“每小时提醒活动一下”）；若强调“每小时整点”优先用 cron "0 * * * *"。
4. "interval"：固定分钟间隔循环且无每日起止时段限制（如“每半小时提醒喝水”→ repeat="interval", repeatIntervalMinutes=30；“每2小时走动”→ repeatIntervalMinutes=120）。repeatIntervalMinutes 为 1~10080 的整数。
5. "cron"：凡涉及【限定时段内循环】、【一天多个固定时刻】、【特定星期组合（如周一三五/周末）】、【每月几号】等，必须使用 repeat="cron" 并填写标准 5 段 cronExpression（分 时 日 月 周，周日=0，周一至周五=1-5；不要写6段秒字段或?）。
   - 支持用英文分号 ";" 组合多条 5 段 Cron 精确卡住闭区间端点，避免多触发或漏触发。
   - 严禁将“某时间段内每 N 分钟/每小时”错误降级为 daily！
   - 非 interval 时省略 repeatIntervalMinutes；非 cron 时省略 cronExpression。

典型 Cron 示例：
- “每天早上10点到18点之间，每半个小时提醒一次喝水”
  → repeat="cron", cronExpression="0,30 10-17 * * *; 0 18 * * *"（精确覆盖 10:00~18:00，不含 18:30）
- “工作日 9 点到 18 点每小时整点提醒护眼”
  → repeat="cron", cronExpression="0 9-18 * * 1-5"
- “每天 9:30 到 17:30 每半小时提醒一次”
  → repeat="cron", cronExpression="30 9 * * *; 0,30 10-17 * * *"
- “每天上午10点和下午3点半提醒吃药”
  → repeat="cron", cronExpression="0 10 * * *; 30 15 * * *"
- “每周一、三、五晚上8点提醒健身”
  → repeat="cron", cronExpression="0 20 * * 1,3,5"
- “每月1号和15号早上9点半提醒报销”
  → repeat="cron", cronExpression="30 9 1,15 * *"`

      const reply = await callLlmChat(
        ai,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: input }
        ],
        { temperature: 0.12, maxTokens: 2048, timeoutMs: 28000 }
      )

      const parsed = extractJsonObject<{ summary?: string; items?: AiParsedItem[] }>(reply)
      const rawValidItems = (parsed.items ?? []).filter((it) => it && (it.title || it.content))
      const offlineSafety =
        rawValidItems.length === 1 ? extractOfflineSchedule(input, nowMs) : undefined

      const normalized = rawValidItems.map((it): AiParsedItem => {
        const validKind =
          it.kind === 'todo' || it.kind === 'note' ? it.kind : hint === 'note' ? 'note' : 'todo'

        if (validKind === 'note') {
          return {
            kind: 'note',
            title: (it.title || it.content || '').trim().slice(0, 120),
            content: it.content?.trim() || undefined,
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
        }

        let remindDate: Date | undefined
        if (it.remindAt) {
          const d = new Date(it.remindAt)
          if (!Number.isNaN(d.getTime())) remindDate = d
        }

        let repeat: TodoRepeat =
          typeof it.repeat === 'string' && VALID_REPEATS.has(it.repeat as TodoRepeat)
            ? (it.repeat as TodoRepeat)
            : 'none'
        let repeatIntervalMinutes = parseIntervalMinutes(it.repeatIntervalMinutes)
        let cronExpression = sanitizeCronExpression(it.cronExpression)

        if (cronExpression && repeat === 'none') {
          repeat = 'cron'
        } else if (repeatIntervalMinutes && repeat === 'none' && !cronExpression) {
          repeat = 'interval'
        }

        // Safety net for weaker LLMs that accidentally downgrade time-window or interval rules to daily/none
        if (
          offlineSafety?.richPattern &&
          repeat !== 'cron' &&
          repeat !== 'interval' &&
          repeat !== 'hourly'
        ) {
          repeat = offlineSafety.repeat
          repeatIntervalMinutes = offlineSafety.repeatIntervalMinutes
          cronExpression = offlineSafety.cronExpression
        }

        // Recover invalid cron emitted by LLM before falling back
        if (repeat === 'cron' && !cronExpression) {
          if (offlineSafety?.cronExpression) {
            cronExpression = offlineSafety.cronExpression
          } else if (repeatIntervalMinutes) {
            repeat = 'interval'
          } else if (offlineSafety?.repeat === 'interval' && offlineSafety.repeatIntervalMinutes) {
            repeat = 'interval'
            repeatIntervalMinutes = offlineSafety.repeatIntervalMinutes
          } else {
            repeat = 'none'
          }
        }

        let remindAt: string | undefined
        if (repeat === 'cron' && cronExpression) {
          repeatIntervalMinutes = undefined
          if (
            remindDate &&
            remindDate.getTime() > nowMs &&
            isDateMatchingCron(remindDate, cronExpression)
          ) {
            remindAt = remindDate.toISOString()
          } else {
            remindAt = computeNextCronDate(cronExpression, nowMs)
          }
        } else if (repeat === 'interval') {
          cronExpression = undefined
          repeatIntervalMinutes =
            repeatIntervalMinutes ??
            offlineSafety?.repeatIntervalMinutes ??
            extractRepeatStep(it.content || it.title || '').stepMinutes ??
            30
          remindAt =
            remindDate && remindDate.getTime() > nowMs
              ? remindDate.toISOString()
              : computeInitialScheduleDate(
                  { repeat: 'interval', repeatIntervalMinutes },
                  nowMs
                )
        } else if (repeat === 'hourly') {
          cronExpression = undefined
          repeatIntervalMinutes = undefined
          remindAt =
            remindDate && remindDate.getTime() > nowMs
              ? remindDate.toISOString()
              : computeInitialScheduleDate({ repeat: 'hourly' }, nowMs)
        } else if (repeat === 'daily' || repeat === 'weekdays' || repeat === 'weekly') {
          cronExpression = undefined
          repeatIntervalMinutes = undefined
          if (remindDate) {
            if (remindDate.getTime() <= nowMs) {
              remindAt = computeNextScheduleDate(remindDate.toISOString(), { repeat }, nowMs)
            } else if (repeat === 'weekdays') {
              remindAt = bumpToNextWeekday(remindDate).toISOString()
            } else {
              remindAt = remindDate.toISOString()
            }
          }
        } else {
          repeat = 'none'
          cronExpression = undefined
          repeatIntervalMinutes = undefined
          remindAt = remindDate?.toISOString()
        }

        return {
          kind: 'todo',
          title: (it.title || it.content || '').trim().slice(0, 120),
          content: it.content?.trim() || undefined,
          remindAt,
          priority:
            it.priority === 'low' || it.priority === 'medium' || it.priority === 'high'
              ? it.priority
              : 'medium',
          repeat,
          repeatIntervalMinutes,
          cronExpression,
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

  const schedule = extractOfflineSchedule(text)
  const { repeat, repeatIntervalMinutes, cronExpression, remindAt } = schedule

  const explicitReminderCue = /(提醒我|定时提醒|别忘了|待办|^todo[:：]?|提醒一次|提醒)/i.test(text)
  const hasTodoCue =
    Boolean(remindAt) ||
    repeat !== 'none' ||
    explicitReminderCue ||
    /^(提醒|记得|需要|安排)/.test(text) ||
    /(截止|交周报|开会|复盘)/.test(text)
  const hasNoteCue =
    /^(记一下|记录|随手记|笔记|备忘|灵感|会议纪要|收藏|note[:：]?)/i.test(text) ||
    /(灵感|刚刚想到|想法是|记录一下|结论|纪要)/.test(text)

  let kind: 'todo' | 'note'
  if (hint === 'note') {
    kind = explicitReminderCue ? 'todo' : 'note'
  } else if (hint === 'todo') {
    kind = hasNoteCue && !remindAt && repeat === 'none' && !explicitReminderCue ? 'note' : 'todo'
  } else if (hasNoteCue && !remindAt && repeat === 'none') {
    kind = 'note'
  } else if (hasTodoCue) {
    kind = 'todo'
  } else {
    kind = 'note'
  }

  if (kind === 'todo') {
    const cleanTitle = text
      .replace(/^(请|帮我)?(每天|每日|工作日|周末|双休日|每个?月[\d一二三四五六七八九十号日、,，和与及\s]+|每?(?:周|星期|礼拜)[一二三四五六日天1-7、,，和与及\s]*)\s*/i, '')
      .replace(
        new RegExp(
          `^${PERIOD_TOKEN}?\\s*${CLOCK_NUM}(?:[:：]\\d{2}|[点时](?:(?:\\d{1,2}|[一二两三四五六七八九十]{1,3})分?|半)?)\\s*(?:到|至|~|—|-)\\s*${PERIOD_TOKEN}?\\s*${CLOCK_NUM}(?:[:：]\\d{2}|[点时](?:(?:\\d{1,2}|[一二两三四五六七八九十]{1,3})分?|半)?)\\s*(?:之间|期间|内)?[,，\\s]*`
        ),
        ''
      )
      .replace(/^每隔?\s*(?:半个?小时|(?:\d{1,4}|[一二两三四五六七八九十]{1,3})\s*(?:分钟|分|个小时|小时)|(?:个)?小时(?:整点)?)[,，\s]*/, '')
      .replace(/^(请|帮我)?(提醒我|提醒一次要?|提醒一次|提醒|待办|记得|别忘了|todo[:：]?)\s*/i, '')
      .replace(/^(\d{1,3}\s*(分钟后|小时后|天后)|半个?小时后)\s*/, '')
      .replace(
        /^(今天|明天|后天|今晚|明早|明晚)?\s*(上午|早上|中午|下午|晚上)?\s*\d{1,2}[:：点时](\d{1,2}分?|半)?\s*(提醒我|记得|去)?/,
        ''
      )
      .replace(/^[要去]\s*/, '')
      .trim()

    const finalTitle = (cleanTitle || text).slice(0, 120)
    return {
      kind: 'todo',
      title: finalTitle,
      content: finalTitle !== text ? text : undefined,
      remindAt,
      priority,
      repeat,
      repeatIntervalMinutes,
      cronExpression,
      tags: tags.length > 0 ? tags : remindAt || repeat !== 'none' ? ['定时提醒'] : []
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

export function extractChineseDateTime(text: string, nowMs = Date.now()): string | undefined {
  const now = new Date(nowMs)

  if (/半个?小时后/.test(text)) {
    return new Date(nowMs + 30 * 60 * 1000).toISOString()
  }

  // Only match explicit relative durations (avoid colliding with recurring "每30分钟")
  const rel = text.match(/(?<!每|每隔)(\d{1,3})\s*(分钟后|小时后|个小时后|天后|min|m|hr|h)(?![A-Za-z])/i)
  if (rel) {
    const n = Number.parseInt(rel[1], 10)
    const unit = rel[2].toLowerCase()
    if (unit.startsWith('分') || unit === 'min' || unit === 'm') {
      return new Date(nowMs + n * 60000).toISOString()
    }
    if (unit.startsWith('小') || unit.startsWith('个') || unit === 'hr' || unit === 'h') {
      return new Date(nowMs + n * 3600000).toISOString()
    }
    if (unit.startsWith('天')) {
      return new Date(nowMs + n * 86400000).toISOString()
    }
  }

  const explicit = text.match(
    /(今天|明天|后天|今晚|明早|明晚|@)?\s*(上午|早上|清晨|凌晨|中午|下午|晚上|傍晚)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})(?:[:：](\d{2})|[点时](?:(\d{1,2}|[一二两三四五六七八九十]{1,3})分?|(半))?)/
  )
  if (explicit) {
    const dayTok = explicit[1]
    const period = explicit[2]
    const parsed = parseClockTimeMatch(
      period || (dayTok === '今晚' || dayTok === '明晚' ? dayTok : undefined),
      explicit[3],
      explicit[4],
      explicit[5],
      explicit[6]
    )

    if (parsed && parsed.hour >= 0 && parsed.hour <= 23) {
      const d = new Date(now)
      d.setSeconds(0, 0)
      d.setHours(parsed.hour, parsed.minute)
      if (dayTok === '明天' || dayTok === '明早' || dayTok === '明晚') {
        d.setDate(d.getDate() + 1)
      } else if (dayTok === '后天') {
        d.setDate(d.getDate() + 2)
      } else if (!dayTok || dayTok === '@') {
        if (d.getTime() <= nowMs) d.setDate(d.getDate() + 1)
      }
      return d.toISOString()
    }
  }

  return undefined
}
