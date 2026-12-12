import React from 'react'
import { ExternalLink } from 'lucide-react'
import type { NotificationLink } from '@shared/types'
import { getBridge } from '@renderer/lib/ipc'

interface RichMessageProps {
  text: string
  links?: NotificationLink[]
  className?: string
  compact?: boolean
}

type Segment =
  | { type: 'text'; value: string }
  | { type: 'link'; label: string; url: string }

const LINK_REGEX = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"']+)/g

function parseTextSegments(input: string): Segment[] {
  const segments: Segment[] = []
  let lastIndex = 0

  for (const match of input.matchAll(LINK_REGEX)) {
    const index = match.index ?? 0
    if (index > lastIndex) {
      segments.push({ type: 'text', value: input.slice(lastIndex, index) })
    }

    if (match[1] && match[2]) {
      segments.push({ type: 'link', label: match[1], url: match[2] })
    } else if (match[3]) {
      // Trim common trailing Chinese/English punctuation accidentally glued to bare URLs
      const cleaned = match[3].replace(/[.,!?;:。，！？；：）)]+$/, '')
      const trailing = match[3].slice(cleaned.length)
      segments.push({ type: 'link', label: formatUrlLabel(cleaned), url: cleaned })
      if (trailing) {
        segments.push({ type: 'text', value: trailing })
      }
    }

    lastIndex = index + match[0].length
  }

  if (lastIndex < input.length) {
    segments.push({ type: 'text', value: input.slice(lastIndex) })
  }
  return segments
}

function formatUrlLabel(url: string): string {
  try {
    const parsed = new URL(url)
    const pathPart = parsed.pathname === '/' ? '' : parsed.pathname
    const combined = `${parsed.hostname}${pathPart}`
    return combined.length > 36 ? `${combined.slice(0, 34)}…` : combined
  } catch {
    return url.length > 36 ? `${url.slice(0, 34)}…` : url
  }
}

export const RichMessage: React.FC<RichMessageProps> = ({
  text,
  links,
  className = '',
  compact = false
}) => {
  const segments = React.useMemo(() => parseTextSegments(text), [text])

  const handleOpen = (e: React.MouseEvent, url: string): void => {
    e.preventDefault()
    e.stopPropagation()
    void getBridge().openExternal(url)
  }

  return (
    <div className={className} style={{ color: 'var(--dp-text-secondary)' }}>
      <p className="whitespace-pre-wrap break-words leading-relaxed">
        {segments.map((seg, idx) =>
          seg.type === 'text' ? (
            <React.Fragment key={idx}>{seg.value}</React.Fragment>
          ) : (
            <button
              key={idx}
              type="button"
              onClick={(e) => handleOpen(e, seg.url)}
              title={seg.url}
              className="mx-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 align-baseline text-[0.92em] font-medium underline decoration-current/35 underline-offset-2 transition hover:decoration-current"
              style={{
                color: 'var(--dp-accent-secondary)',
                background: 'var(--dp-accent-soft)'
              }}
            >
              <span className="truncate">{seg.label}</span>
              <ExternalLink className="h-3 w-3 shrink-0 opacity-80" />
            </button>
          )
        )}
      </p>

      {links && links.length > 0 && (
        <div className={`flex flex-wrap gap-1.5 ${compact ? 'mt-2' : 'mt-2.5'}`}>
          {links.map((link, idx) => (
            <button
              key={`${link.url}-${idx}`}
              type="button"
              onClick={(e) => handleOpen(e, link.url)}
              title={link.url}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition hover:brightness-110 active:scale-[0.98]"
              style={{
                borderColor: 'var(--dp-border-strong)',
                background: 'var(--dp-accent-soft)',
                color: 'var(--dp-text-primary)'
              }}
            >
              <ExternalLink className="h-3 w-3 shrink-0" style={{ color: 'var(--dp-accent-secondary)' }} />
              <span className="max-w-[200px] truncate">{link.label || formatUrlLabel(link.url)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
