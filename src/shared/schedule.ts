import type { TodoRepeat } from './types'

export interface ParsedCronSegment {
  minutes: Set<number>
  hours: Set<number>
  daysOfMonth: Set<number>
  months: Set<number>
  daysOfWeek: Set<number>
  domWildcard: boolean
  dowWildcard: boolean
}

export interface ParsedCron extends ParsedCronSegment {
  valid: boolean
  error?: string
  segments: ParsedCronSegment[]
}

const MAX_CRON_SEGMENTS = 12

function createEmptyCron(error?: string): ParsedCron {
  const empty = new Set<number>()
  return {
    valid: false,
    error,
    minutes: empty,
    hours: empty,
    daysOfMonth: empty,
    months: empty,
    daysOfWeek: empty,
    domWildcard: false,
    dowWildcard: false,
    segments: []
  }
}

export function normalizeCronExpression(raw: string): string {
  return raw
    .replace(/；/g, ';')
    .split(';')
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .join('; ')
    .trim()
}

function parseCronField(
  raw: string,
  min: number,
  max: number,
  normalizeSevenToZero = false
): { values?: Set<number>; wildcard: boolean; error?: string } {
  const token = raw.trim()
  if (!token) return { wildcard: false, error: '字段不能为空' }

  const values = new Set<number>()
  const parts = token.split(',')

  const addValue = (v: number): void => {
    values.add(normalizeSevenToZero && v === 7 ? 0 : v)
  }

  for (const part of parts) {
    const trimmed = part.trim()
    if (!trimmed) return { wildcard: false, error: `无效分段 "${raw}"` }

    const stepSegments = trimmed.split('/')
    if (stepSegments.length > 2) {
      return { wildcard: false, error: `无效步长表达式 "${trimmed}"` }
    }

    const rangeExpr = stepSegments[0]
    let step = 1
    if (stepSegments.length === 2) {
      if (!/^\d+$/.test(stepSegments[1])) {
        return { wildcard: false, error: `步长必须为正整数 "${trimmed}"` }
      }
      step = Number.parseInt(stepSegments[1], 10)
      if (!Number.isFinite(step) || step <= 0) {
        return { wildcard: false, error: `步长必须大于 0 "${trimmed}"` }
      }
    }

    let start: number
    let end: number

    if (rangeExpr === '*') {
      start = min
      end = max
    } else if (rangeExpr.includes('-')) {
      const bounds = rangeExpr.split('-')
      if (bounds.length !== 2 || !/^\d+$/.test(bounds[0]) || !/^\d+$/.test(bounds[1])) {
        return { wildcard: false, error: `无效区间 "${trimmed}"` }
      }
      start = Number.parseInt(bounds[0], 10)
      end = Number.parseInt(bounds[1], 10)
      if (start < min || end > max || start > end) {
        return { wildcard: false, error: `范围超出允许值 [${min}-${max}]: "${trimmed}"` }
      }
    } else {
      if (!/^\d+$/.test(rangeExpr)) {
        return { wildcard: false, error: `无效数值 "${trimmed}"` }
      }
      start = Number.parseInt(rangeExpr, 10)
      if (start < min || start > max) {
        return { wildcard: false, error: `数值超出允许范围 [${min}-${max}]: "${trimmed}"` }
      }
      end = stepSegments.length === 2 ? max : start
    }

    for (let v = start; v <= end; v += step) {
      addValue(v)
    }
  }

  if (values.size === 0) {
    return { wildcard: false, error: `未匹配任何有效值 "${raw}"` }
  }

  return { values, wildcard: token === '*' }
}

function parseSingleCronSegment(
  cleanSegment: string
): { segment?: ParsedCronSegment; error?: string } {
  const fields = cleanSegment.split(/\s+/)
  if (fields.length !== 5) {
    return {
      error: '每段 Cron 必须包含 5 个字段：分 时 日 月 周（例如 0 9 * * 1-5）'
    }
  }

  const minRes = parseCronField(fields[0], 0, 59)
  if (!minRes.values) return { error: `分钟字段：${minRes.error}` }

  const hrRes = parseCronField(fields[1], 0, 23)
  if (!hrRes.values) return { error: `小时字段：${hrRes.error}` }

  const domRes = parseCronField(fields[2], 1, 31)
  if (!domRes.values) return { error: `日期字段：${domRes.error}` }

  const monRes = parseCronField(fields[3], 1, 12)
  if (!monRes.values) return { error: `月份字段：${monRes.error}` }

  const dowRes = parseCronField(fields[4], 0, 7, true)
  if (!dowRes.values) return { error: `星期字段：${dowRes.error}` }

  return {
    segment: {
      minutes: minRes.values,
      hours: hrRes.values,
      daysOfMonth: domRes.values,
      months: monRes.values,
      daysOfWeek: dowRes.values,
      domWildcard: domRes.wildcard,
      dowWildcard: dowRes.wildcard
    }
  }
}

/**
 * Parses a standard 5-field cron expression (`minute hour day-of-month month day-of-week`),
 * or multiple 5-field cron expressions separated by `;` (e.g. `0,30 10-17 * * *; 0 18 * * *`).
 */
export function parseCronExpression(expression: string): ParsedCron {
  const clean = expression.replace(/；/g, ';').trim()
  if (!clean) {
    return createEmptyCron('请输入 5 段 Cron 表达式（分 时 日 月 周），多条规则可用 ; 分隔')
  }

  const rawSegments = clean.split(';')
  if (rawSegments.length > MAX_CRON_SEGMENTS) {
    return createEmptyCron(`最多支持 ${MAX_CRON_SEGMENTS} 段组合 Cron 表达式`)
  }

  const segments: ParsedCronSegment[] = []
  for (let i = 0; i < rawSegments.length; i++) {
    const segText = rawSegments[i].trim()
    if (!segText) {
      return createEmptyCron(
        rawSegments.length > 1
          ? `第 ${i + 1} 段 Cron 不能为空（请删除多余的分号）`
          : '请输入 5 段 Cron 表达式（分 时 日 月 周）'
      )
    }
    const res = parseSingleCronSegment(segText)
    if (!res.segment) {
      return createEmptyCron(
        rawSegments.length > 1 ? `第 ${i + 1} 段：${res.error}` : res.error
      )
    }
    segments.push(res.segment)
  }

  const first = segments[0]
  const unionSet = (pick: (s: ParsedCronSegment) => Set<number>): Set<number> => {
    if (segments.length === 1) return pick(first)
    const out = new Set<number>()
    for (const s of segments) {
      for (const v of pick(s)) out.add(v)
    }
    return out
  }

  return {
    valid: true,
    minutes: unionSet((s) => s.minutes),
    hours: unionSet((s) => s.hours),
    daysOfMonth: unionSet((s) => s.daysOfMonth),
    months: unionSet((s) => s.months),
    daysOfWeek: unionSet((s) => s.daysOfWeek),
    domWildcard: segments.every((s) => s.domWildcard),
    dowWildcard: segments.every((s) => s.dowWildcard),
    segments
  }
}

function matchesCronSegment(date: Date, segment: ParsedCronSegment): boolean {
  const month = date.getMonth() + 1
  if (!segment.months.has(month)) return false

  const dom = date.getDate()
  const dow = date.getDay()
  const dayMatches =
    !segment.domWildcard && !segment.dowWildcard
      ? segment.daysOfMonth.has(dom) || segment.daysOfWeek.has(dow)
      : segment.daysOfMonth.has(dom) && segment.daysOfWeek.has(dow)
  if (!dayMatches) return false

  return segment.hours.has(date.getHours()) && segment.minutes.has(date.getMinutes())
}

export function isDateMatchingCron(date: Date, expression: string): boolean {
  if (Number.isNaN(date.getTime())) return false
  const parsed = parseCronExpression(expression)
  if (!parsed.valid) return false
  return parsed.segments.some((seg) => matchesCronSegment(date, seg))
}

function computeNextSegmentCronDate(segment: ParsedCronSegment, fromMs: number): number | undefined {
  const cursor = new Date(fromMs)
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)

  const maxYear = cursor.getFullYear() + 4
  let iterations = 0

  while (cursor.getFullYear() <= maxYear && iterations < 50000) {
    iterations++
    const month = cursor.getMonth() + 1
    if (!segment.months.has(month)) {
      cursor.setMonth(cursor.getMonth() + 1, 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }

    const dom = cursor.getDate()
    const dow = cursor.getDay()
    const dayMatches =
      !segment.domWildcard && !segment.dowWildcard
        ? segment.daysOfMonth.has(dom) || segment.daysOfWeek.has(dow)
        : segment.daysOfMonth.has(dom) && segment.daysOfWeek.has(dow)

    if (!dayMatches) {
      cursor.setDate(cursor.getDate() + 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }

    const hour = cursor.getHours()
    if (!segment.hours.has(hour)) {
      cursor.setHours(hour + 1, 0, 0, 0)
      continue
    }

    const minute = cursor.getMinutes()
    if (!segment.minutes.has(minute)) {
      cursor.setMinutes(minute + 1, 0, 0)
      continue
    }

    return cursor.getTime()
  }

  return undefined
}

/**
 * Computes the next strict-future ISO timestamp matching a 5-field (or `;`-combined) cron expression.
 */
export function computeNextCronDate(expression: string, fromMs = Date.now()): string | undefined {
  const parsed = parseCronExpression(expression)
  if (!parsed.valid) return undefined

  let bestMs: number | undefined
  for (const segment of parsed.segments) {
    const candidate = computeNextSegmentCronDate(segment, fromMs)
    if (candidate !== undefined && (bestMs === undefined || candidate < bestMs)) {
      bestMs = candidate
    }
  }
  return bestMs !== undefined ? new Date(bestMs).toISOString() : undefined
}

function formatCronMinutesField(minutes: number[]): string {
  const sorted = Array.from(new Set(minutes)).sort((a, b) => a - b)
  if (sorted.length === 60) return '*'
  if (sorted.length >= 4 && sorted[0] === 0) {
    const step = sorted[1] - sorted[0]
    if (
      step > 1 &&
      60 % step === 0 &&
      sorted.length === 60 / step &&
      sorted.every((v, idx) => v === idx * step)
    ) {
      return `*/${step}`
    }
  }
  return sorted.join(',')
}

function formatCronNumberList(values: number[]): string {
  const sorted = Array.from(new Set(values)).sort((a, b) => a - b)
  const ranges: string[] = []
  let i = 0
  while (i < sorted.length) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) {
      j++
    }
    if (j - i >= 2) {
      ranges.push(`${sorted[i]}-${sorted[j]}`)
    } else if (j === i + 1) {
      ranges.push(`${sorted[i]},${sorted[j]}`)
    } else {
      ranges.push(String(sorted[i]))
    }
    i = j + 1
  }
  return ranges.join(',')
}

export interface TimeWindowCronParams {
  startHour: number
  startMinute?: number
  endHour: number
  endMinute?: number
  stepMinutes: number
  daysOfWeek?: string
}

/**
 * Builds an exact (single or `;`-combined) 5-field cron expression covering all slots
 * from `startHour:startMinute` through `endHour:endMinute` (inclusive) every `stepMinutes`.
 * Example: 10:00..18:00 every 30 min -> `0,30 10-17 * * *; 0 18 * * *`
 */
export function buildCronForTimeWindow(params: TimeWindowCronParams): string | undefined {
  const startH = Math.round(params.startHour)
  const startM = Math.round(params.startMinute ?? 0)
  const endH = Math.round(params.endHour)
  const endM = Math.round(params.endMinute ?? 0)
  const step = Math.round(params.stepMinutes)
  const dow = (params.daysOfWeek || '*').trim() || '*'

  if (
    startH < 0 ||
    startH > 23 ||
    startM < 0 ||
    startM > 59 ||
    endH < 0 ||
    endH > 24 ||
    endM < 0 ||
    endM > 59 ||
    (endH === 24 && endM > 0) ||
    step < 1 ||
    step > 720
  ) {
    return undefined
  }

  const startTotal = startH * 60 + startM
  const endTotal = endH * 60 + endM
  if (endTotal < startTotal) return undefined

  const minutesByHour = new Map<number, number[]>()
  for (let t = startTotal; t <= endTotal; t += step) {
    const h = t === 1440 ? 0 : Math.floor(t / 60)
    const m = t === 1440 ? 0 : t % 60
    const list = minutesByHour.get(h)
    if (list) list.push(m)
    else minutesByHour.set(h, [m])
  }

  if (minutesByHour.size === 0) return undefined

  // Group hours that share the exact same minute pattern so the resulting cron stays compact
  const hoursByMinExpr = new Map<string, number[]>()
  for (const [hour, mins] of minutesByHour.entries()) {
    const minExpr = formatCronMinutesField(mins)
    const list = hoursByMinExpr.get(minExpr)
    if (list) list.push(hour)
    else hoursByMinExpr.set(minExpr, [hour])
  }

  const parts = Array.from(hoursByMinExpr.entries())
    .map(([minExpr, hours]) => ({
      firstHour: Math.min(...hours),
      expr: `${minExpr} ${formatCronNumberList(hours)} * * ${dow}`
    }))
    .sort((a, b) => a.firstHour - b.firstHour)
    .map((p) => p.expr)

  if (parts.length === 0 || parts.length > MAX_CRON_SEGMENTS) return undefined
  const combined = parts.join('; ')
  return parseCronExpression(combined).valid ? combined : undefined
}

export interface ScheduleRepeatOptions {
  repeat: TodoRepeat
  repeatIntervalMinutes?: number
  cronExpression?: string
}

/**
 * Computes the next strict-future schedule date for any TodoRepeat mode.
 */
export function computeNextScheduleDate(
  baseIso: string | undefined,
  options: ScheduleRepeatOptions,
  nowMs = Date.now()
): string | undefined {
  const { repeat, repeatIntervalMinutes, cronExpression } = options
  if (repeat === 'none') return undefined

  if (repeat === 'cron') {
    return cronExpression ? computeNextCronDate(cronExpression, nowMs) : undefined
  }

  const parsedBase = baseIso ? new Date(baseIso) : new Date(nowMs)
  const baseDate = Number.isNaN(parsedBase.getTime()) ? new Date(nowMs) : parsedBase
  const next = new Date(baseDate.getTime())

  if (repeat === 'interval') {
    const mins = Math.max(1, Math.min(10080, Math.round(repeatIntervalMinutes || 30)))
    const stepMs = mins * 60_000
    if (next.getTime() <= nowMs) {
      const skipped = Math.floor((nowMs - next.getTime()) / stepMs) + 1
      return new Date(next.getTime() + skipped * stepMs).toISOString()
    }
    return new Date(next.getTime() + stepMs).toISOString()
  }

  if (repeat === 'hourly') {
    const stepMs = 60 * 60_000
    if (next.getTime() <= nowMs) {
      const skipped = Math.floor((nowMs - next.getTime()) / stepMs) + 1
      return new Date(next.getTime() + skipped * stepMs).toISOString()
    }
    return new Date(next.getTime() + stepMs).toISOString()
  }

  const advanceOnce = (): void => {
    if (repeat === 'daily') {
      next.setDate(next.getDate() + 1)
    } else if (repeat === 'weekdays') {
      do {
        next.setDate(next.getDate() + 1)
      } while (next.getDay() === 0 || next.getDay() === 6)
    } else if (repeat === 'weekly') {
      next.setDate(next.getDate() + 7)
    }
  }

  // O(1) fast-forward when `baseDate` is far in the past (prevents >400-day loop cap trigger storms)
  if (next.getTime() <= nowMs - 86_400_000) {
    const nowDate = new Date(nowMs)
    if (repeat === 'daily' || repeat === 'weekdays') {
      next.setFullYear(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate())
      if (repeat === 'weekdays' && (next.getDay() === 0 || next.getDay() === 6)) {
        advanceOnce()
      } else if (next.getTime() <= nowMs) {
        advanceOnce()
      }
      return next.toISOString()
    }
    if (repeat === 'weekly') {
      const targetDow = next.getDay()
      next.setFullYear(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate())
      const diff = (targetDow - next.getDay() + 7) % 7
      next.setDate(next.getDate() + diff)
      if (next.getTime() <= nowMs) {
        next.setDate(next.getDate() + 7)
      }
      return next.toISOString()
    }
  }

  advanceOnce()
  let guard = 0
  while (next.getTime() <= nowMs && guard < 16) {
    advanceOnce()
    guard++
  }
  return next.toISOString()
}

export function computeInitialScheduleDate(
  options: ScheduleRepeatOptions,
  nowMs = Date.now()
): string | undefined {
  const { repeat, repeatIntervalMinutes, cronExpression } = options
  if (repeat === 'cron' && cronExpression) {
    return computeNextCronDate(cronExpression, nowMs)
  }
  if (repeat === 'interval') {
    const mins = Math.max(1, Math.min(10080, Math.round(repeatIntervalMinutes || 30)))
    return new Date(nowMs + mins * 60_000).toISOString()
  }
  if (repeat === 'hourly') {
    return new Date(nowMs + 60 * 60_000).toISOString()
  }
  if (repeat === 'daily' || repeat === 'weekdays' || repeat === 'weekly') {
    // Provide a sensible default next 09:00 trigger so repeating todos created without an explicit time still fire
    const d = new Date(nowMs)
    d.setHours(9, 0, 0, 0)
    if (d.getTime() <= nowMs) {
      d.setDate(d.getDate() + 1)
    }
    if (repeat === 'weekdays') {
      while (d.getDay() === 0 || d.getDay() === 6) {
        d.setDate(d.getDate() + 1)
      }
    }
    return d.toISOString()
  }
  return undefined
}

export function formatRepeatSummary(options: ScheduleRepeatOptions): string {
  switch (options.repeat) {
    case 'hourly':
      return '每小时'
    case 'daily':
      return '每天'
    case 'weekdays':
      return '工作日'
    case 'weekly':
      return '每周'
    case 'interval': {
      const mins = Math.max(1, Math.round(options.repeatIntervalMinutes || 30))
      if (mins % 60 === 0 && mins >= 60) {
        return `每 ${mins / 60} 小时`
      }
      return `每 ${mins} 分钟`
    }
    case 'cron':
      return options.cronExpression?.trim() ? `Cron · ${options.cronExpression.trim()}` : 'Cron 定时'
    default:
      return '不重复'
  }
}
