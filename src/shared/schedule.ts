import type { TodoRepeat } from './types'

export interface ParsedCron {
  valid: boolean
  error?: string
  minutes: Set<number>
  hours: Set<number>
  daysOfMonth: Set<number>
  months: Set<number>
  daysOfWeek: Set<number>
  domWildcard: boolean
  dowWildcard: boolean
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

/**
 * Parses a standard 5-field cron expression: `minute hour day-of-month month day-of-week`
 * Example: `0 9 * * 1-5` (09:00 on weekdays), `*\/15 * * * *` (every 15 minutes).
 */
export function parseCronExpression(expression: string): ParsedCron {
  const empty = new Set<number>()
  const clean = expression.trim()
  if (!clean) {
    return {
      valid: false,
      error: '请输入 5 段 Cron 表达式（分 时 日 月 周）',
      minutes: empty,
      hours: empty,
      daysOfMonth: empty,
      months: empty,
      daysOfWeek: empty,
      domWildcard: false,
      dowWildcard: false
    }
  }

  const fields = clean.split(/\s+/)
  if (fields.length !== 5) {
    return {
      valid: false,
      error: 'Cron 必须包含 5 个字段：分 时 日 月 周（例如 0 9 * * 1-5）',
      minutes: empty,
      hours: empty,
      daysOfMonth: empty,
      months: empty,
      daysOfWeek: empty,
      domWildcard: false,
      dowWildcard: false
    }
  }

  const minRes = parseCronField(fields[0], 0, 59)
  if (!minRes.values) return { valid: false, error: `分钟字段：${minRes.error}`, minutes: empty, hours: empty, daysOfMonth: empty, months: empty, daysOfWeek: empty, domWildcard: false, dowWildcard: false }

  const hrRes = parseCronField(fields[1], 0, 23)
  if (!hrRes.values) return { valid: false, error: `小时字段：${hrRes.error}`, minutes: empty, hours: empty, daysOfMonth: empty, months: empty, daysOfWeek: empty, domWildcard: false, dowWildcard: false }

  const domRes = parseCronField(fields[2], 1, 31)
  if (!domRes.values) return { valid: false, error: `日期字段：${domRes.error}`, minutes: empty, hours: empty, daysOfMonth: empty, months: empty, daysOfWeek: empty, domWildcard: false, dowWildcard: false }

  const monRes = parseCronField(fields[3], 1, 12)
  if (!monRes.values) return { valid: false, error: `月份字段：${monRes.error}`, minutes: empty, hours: empty, daysOfMonth: empty, months: empty, daysOfWeek: empty, domWildcard: false, dowWildcard: false }

  const dowRes = parseCronField(fields[4], 0, 7, true)
  if (!dowRes.values) return { valid: false, error: `星期字段：${dowRes.error}`, minutes: empty, hours: empty, daysOfMonth: empty, months: empty, daysOfWeek: empty, domWildcard: false, dowWildcard: false }

  return {
    valid: true,
    minutes: minRes.values,
    hours: hrRes.values,
    daysOfMonth: domRes.values,
    months: monRes.values,
    daysOfWeek: dowRes.values,
    domWildcard: domRes.wildcard,
    dowWildcard: dowRes.wildcard
  }
}

/**
 * Computes the next strict-future ISO timestamp matching a 5-field cron expression.
 */
export function computeNextCronDate(expression: string, fromMs = Date.now()): string | undefined {
  const parsed = parseCronExpression(expression)
  if (!parsed.valid) return undefined

  const cursor = new Date(fromMs)
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)

  const maxYear = cursor.getFullYear() + 4
  let iterations = 0

  while (cursor.getFullYear() <= maxYear && iterations < 50000) {
    iterations++
    const month = cursor.getMonth() + 1
    if (!parsed.months.has(month)) {
      cursor.setMonth(cursor.getMonth() + 1, 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }

    const dom = cursor.getDate()
    const dow = cursor.getDay()
    const dayMatches =
      !parsed.domWildcard && !parsed.dowWildcard
        ? parsed.daysOfMonth.has(dom) || parsed.daysOfWeek.has(dow)
        : parsed.daysOfMonth.has(dom) && parsed.daysOfWeek.has(dow)

    if (!dayMatches) {
      cursor.setDate(cursor.getDate() + 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }

    const hour = cursor.getHours()
    if (!parsed.hours.has(hour)) {
      cursor.setHours(hour + 1, 0, 0, 0)
      continue
    }

    const minute = cursor.getMinutes()
    if (!parsed.minutes.has(minute)) {
      cursor.setMinutes(minute + 1, 0, 0)
      continue
    }

    return cursor.toISOString()
  }

  return undefined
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

  advanceOnce()
  let guard = 0
  while (next.getTime() <= nowMs && guard < 400) {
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
