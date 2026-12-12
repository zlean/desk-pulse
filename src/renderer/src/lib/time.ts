export function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime()
  if (Number.isNaN(ts)) return ''
  const diffSec = Math.round((Date.now() - ts) / 1000)

  if (diffSec < 10) return '刚刚'
  if (diffSec < 60) return `${diffSec} 秒前`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr} 小时前`
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatScheduleTime(iso?: string): string {
  if (!iso) return '无定时'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '无定时'

  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const targetDayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const dayDiff = Math.round((targetDayStart - todayStart) / 86400000)

  const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (dayDiff === 0) return `今天 ${hhmm}`
  if (dayDiff === 1) return `明天 ${hhmm}`
  if (dayDiff === 2) return `后天 ${hhmm}`
  if (dayDiff === -1) return `昨天 ${hhmm}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`
}

export function formatCountdown(iso?: string): { text: string; overdue: boolean } | null {
  if (!iso) return null
  const ts = new Date(iso).getTime()
  if (Number.isNaN(ts)) return null
  const diffMs = ts - Date.now()
  const absMin = Math.round(Math.abs(diffMs) / 60000)

  if (diffMs < 0) {
    if (absMin < 1) return { text: '刚刚到期', overdue: true }
    if (absMin < 60) return { text: `已逾期 ${absMin} 分钟`, overdue: true }
    const hr = Math.floor(absMin / 60)
    if (hr < 24) return { text: `已逾期 ${hr} 小时`, overdue: true }
    return { text: `已逾期 ${Math.floor(hr / 24)} 天`, overdue: true }
  }

  if (absMin < 1) return { text: '1 分钟内', overdue: false }
  if (absMin < 60) return { text: `${absMin} 分钟后`, overdue: false }
  const hr = Math.floor(absMin / 60)
  if (hr < 24) return { text: `${hr} 小时后`, overdue: false }
  return { text: `${Math.floor(hr / 24)} 天后`, overdue: false }
}

export function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Natural quick-add parser for Chinese/English Todo shortcuts:
 * Examples:
 * - "10分钟后 喝水休息"
 * - "2小时后 检查发版监控"
 * - "明天 09:30 产品评审"
 * - "今天 18:30 提交周报"
 * - "@15:00 参加站会"
 */
export function parseQuickTodoInput(raw: string): {
  title: string
  dueAt?: string
  priority?: 'low' | 'medium' | 'high'
} {
  let text = raw.trim()
  let dueDate: Date | undefined
  let priority: 'low' | 'medium' | 'high' | undefined

  if (/(^|\s)(!高|!紧急|P0|P1)(\s|$)/i.test(text)) {
    priority = 'high'
    text = text.replace(/(^|\s)(!高|!紧急|P0|P1)(\s|$)/gi, ' ').trim()
  }

  // Half hour shortcut: "半小时后..."
  if (/半小时后|半个小时后/.test(text)) {
    dueDate = new Date(Date.now() + 30 * 60 * 1000)
    text = text.replace(/半个?小时后\s*/, ' ').trim()
  }

  // Relative minutes: "10分钟后喝水" / "10分钟后 开会" / "15m"
  if (!dueDate) {
    const relMin = text.match(/(?:^|\s)(\d{1,3})\s*(?:分钟后|分钟|min|m(?=\s|$))/i)
    if (relMin) {
      dueDate = new Date(Date.now() + Number.parseInt(relMin[1], 10) * 60 * 1000)
      text = text.replace(relMin[0], ' ').trim()
    }
  }

  // Relative hours: "2小时后检查日志" / "2小时后 检查"
  if (!dueDate) {
    const relHr = text.match(/(?:^|\s)(\d{1,2})\s*(?:个小时后|小时后|小时|hr|h(?=\s|$))/i)
    if (relHr) {
      dueDate = new Date(Date.now() + Number.parseInt(relHr[1], 10) * 3600 * 1000)
      text = text.replace(relHr[0], ' ').trim()
    }
  }

  // Explicit day + Chinese/colon time: "明天下午3点半 开会", "今晚8点 散步", "今天 18:30 写周报", "@15:00"
  if (!dueDate) {
    const explicit = text.match(
      /(今天|明天|后天|今晚|明早|明晚|@)?\s*(上午|早上|中午|下午|晚上)?\s*(\d{1,2})(?:[:：](\d{2})|[点时](?:(\d{1,2})分?|(半))?)/
    )
    if (explicit) {
      const dayToken = explicit[1]
      const period = explicit[2]
      let hh = Number.parseInt(explicit[3], 10)
      const mm = explicit[4]
        ? Number.parseInt(explicit[4], 10)
        : explicit[5]
          ? Number.parseInt(explicit[5], 10)
          : explicit[6] === '半'
            ? 30
            : 0

      if ((period === '下午' || period === '晚上' || dayToken === '今晚' || dayToken === '明晚') && hh < 12) {
        hh += 12
      }
      if (period === '中午' && hh < 11) {
        hh += 12
      }

      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        const d = new Date()
        d.setSeconds(0, 0)
        d.setHours(hh, mm)
        if (dayToken === '明天' || dayToken === '明早' || dayToken === '明晚') d.setDate(d.getDate() + 1)
        else if (dayToken === '后天') d.setDate(d.getDate() + 2)
        else if (!dayToken || dayToken === '@') {
          if (d.getTime() <= Date.now()) {
            d.setDate(d.getDate() + 1)
          }
        }
        dueDate = d
        text = text.replace(explicit[0], ' ').trim()
      }
    }
  }

  return {
    title: text || raw.trim(),
    dueAt: dueDate?.toISOString(),
    priority
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}
