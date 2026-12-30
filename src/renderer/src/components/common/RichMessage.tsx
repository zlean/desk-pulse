import React, { useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import type { NotificationLink } from '@shared/types'
import { getBridge } from '@renderer/lib/ipc'

interface RichMessageProps {
  text: string
  links?: NotificationLink[]
  className?: string
  compact?: boolean
}

type TableAlign = 'left' | 'center' | 'right'

type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; lang: string; code: string }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'hr' }
  | { type: 'ul'; items: Array<{ text: string; checked?: boolean }> }
  | { type: 'ol'; start: number; items: string[] }
  | { type: 'table'; headers: string[]; aligns: TableAlign[]; rows: string[][] }
  | { type: 'paragraph'; lines: string[] }

function formatUrlLabel(url: string): string {
  try {
    const parsed = new URL(url)
    const pathPart = parsed.pathname === '/' ? '' : parsed.pathname
    const combined = `${parsed.hostname}${pathPart}`
    return combined.length > 38 ? `${combined.slice(0, 36)}…` : combined
  } catch {
    return url.length > 38 ? `${url.slice(0, 36)}…` : url
  }
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:'
  } catch {
    return false
  }
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  return trimmed.split('|').map((cell) => cell.trim())
}

function parseTableSeparator(line: string): TableAlign[] | null {
  const cells = splitTableRow(line)
  if (cells.length === 0) return null
  const aligns: TableAlign[] = []
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) aligns.push('center')
    else if (right) aligns.push('right')
    else aligns.push('left')
  }
  return aligns
}

const FENCE_START_RE = /^ {0,3}(```+|~~~+)\s*([A-Za-z0-9_+-]*)\s*$/
const HEADING_RE = /^ {0,3}(#{1,4})\s+(.+?)\s*#*$/
const HR_RE = /^ {0,3}(?:[-*_]\s*){3,}$/
const QUOTE_RE = /^ {0,3}>\s?(.*)$/
const TASK_ITEM_RE = /^ {0,3}[-*+]\s+\[([ xX])\]\s+(.*)$/
const UL_ITEM_RE = /^ {0,3}[-*+]\s+(.*)$/
const OL_ITEM_RE = /^ {0,3}(\d+)\.\s+(.*)$/

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx]
  if (!line.trim()) return true
  if (
    FENCE_START_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    QUOTE_RE.test(line) ||
    UL_ITEM_RE.test(line) ||
    OL_ITEM_RE.test(line)
  ) {
    return true
  }
  if (idx + 1 < lines.length && line.includes('|') && parseTableSeparator(lines[idx + 1])) {
    return true
  }
  return false
}

function parseMarkdownBlocks(input: string): MarkdownBlock[] {
  const lines = input.replace(/\r\n?/g, '\n').split('\n')
  const blocks: MarkdownBlock[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    if (!line.trim()) {
      i++
      continue
    }

    // Fenced code block
    const fenceMatch = line.match(FENCE_START_RE)
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0]
      const fenceLen = fenceMatch[1].length
      const lang = fenceMatch[2] || ''
      const closeRe = new RegExp(`^ {0,3}${fenceChar === '~' ? '~' : '`'}{${fenceLen},}\\s*$`)
      const codeLines: string[] = []
      i++
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') })
      continue
    }

    // Heading
    const headingMatch = line.match(HEADING_RE)
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim()
      })
      i++
      continue
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' })
      i++
      continue
    }

    // Blockquote
    if (QUOTE_RE.test(line)) {
      const quoteLines: string[] = []
      while (i < lines.length) {
        const qm = lines[i].match(QUOTE_RE)
        if (!qm) break
        quoteLines.push(qm[1])
        i++
      }
      blocks.push({ type: 'blockquote', lines: quoteLines })
      continue
    }

    // GFM Table
    if (i + 1 < lines.length && line.includes('|')) {
      const aligns = parseTableSeparator(lines[i + 1])
      if (aligns) {
        const headers = splitTableRow(line)
        i += 2
        const rows: string[][] = []
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]))
          i++
        }
        blocks.push({ type: 'table', headers, aligns, rows })
        continue
      }
    }

    // Unordered or task list
    if (UL_ITEM_RE.test(line)) {
      const items: Array<{ text: string; checked?: boolean }> = []
      while (i < lines.length) {
        const tm = lines[i].match(TASK_ITEM_RE)
        if (tm) {
          items.push({ text: tm[2], checked: tm[1].toLowerCase() === 'x' })
          i++
          continue
        }
        const um = lines[i].match(UL_ITEM_RE)
        if (um) {
          items.push({ text: um[1] })
          i++
          continue
        }
        break
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    // Ordered list
    const olFirst = line.match(OL_ITEM_RE)
    if (olFirst) {
      const start = Number.parseInt(olFirst[1], 10) || 1
      const items: string[] = []
      while (i < lines.length) {
        const om = lines[i].match(OL_ITEM_RE)
        if (!om) break
        items.push(om[2])
        i++
      }
      blocks.push({ type: 'ol', start, items })
      continue
    }

    // Regular paragraph (consume lines until blank line or next block)
    const paraLines: string[] = [line]
    i++
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i])
      i++
    }
    blocks.push({ type: 'paragraph', lines: paraLines })
  }

  return blocks
}

export function hasRichMarkdownSyntax(text: string): boolean {
  if (!text) return false
  return /(?:^|\n) {0,3}(?:```|~~~|#{1,4}\s+|>\s+|[-*+]\s+|\d+\.\s+|\|.+\|\n {0,3}\|?[\s:-]+\|)/m.test(
    text
  )
}

const INLINE_TOKEN_RE =
  /(`[^`\n]+`)|\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)|(https?:\/\/[^\s<>"'`]+)|\*\*\*([^\s*](?:[^*]*?[^\s*])?)\*\*\*|\*\*([^\s*](?:[^*]*?[^\s*])?)\*\*|(?<![A-Za-z0-9_])__([^\s_](?:[^_]*?[^\s_])?)__(?![A-Za-z0-9_])|~~([^~\n]+)~~|==([^=\n]+)==|\*([^\s*](?:[^*\n]*?[^\s*])?)\*|(?<![A-Za-z0-9_])_([^\s_](?:[^_\n]*?[^\s_])?)_(?![A-Za-z0-9_])/g

function renderInlineMarkdown(
  input: string,
  onOpenUrl: (e: React.MouseEvent, url: string) => void,
  depth = 0
): React.ReactNode[] {
  if (depth > 4 || !input) return [input]

  const nodes: React.ReactNode[] = []
  let lastIndex = 0
  let keyIdx = 0

  for (const match of input.matchAll(INLINE_TOKEN_RE)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      nodes.push(input.slice(lastIndex, idx))
    }

    const key = `md-${depth}-${keyIdx++}`

    if (match[1]) {
      // Inline code
      const code = match[1].slice(1, -1)
      nodes.push(
        <code
          key={key}
          className="mx-0.5 rounded-[5px] border px-1.5 py-[1px] font-mono text-[0.86em] font-medium"
          style={{
            background: 'var(--dp-md-inline-code-bg)',
            borderColor: 'var(--dp-border)',
            color: 'var(--dp-text-primary)'
          }}
        >
          {code}
        </code>
      )
    } else if (match[2] && match[3] && isSafeExternalUrl(match[3])) {
      // Markdown link [label](url)
      const label = match[2]
      const url = match[3]
      nodes.push(
        <button
          key={key}
          type="button"
          onClick={(e) => onOpenUrl(e, url)}
          title={url}
          className="mx-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-[1px] align-baseline text-[0.92em] font-medium underline decoration-current/35 underline-offset-2 transition hover:brightness-115 hover:decoration-current"
          style={{
            color: 'var(--dp-accent-secondary)',
            background: 'var(--dp-accent-soft)'
          }}
        >
          <span className="truncate">{label}</span>
          <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-85" />
        </button>
      )
    } else if (match[4]) {
      // Bare URL
      const cleaned = match[4].replace(/[.,!?;:。，！？；：）)】》]+$/, '')
      const trailing = match[4].slice(cleaned.length)
      if (isSafeExternalUrl(cleaned)) {
        nodes.push(
          <button
            key={key}
            type="button"
            onClick={(e) => onOpenUrl(e, cleaned)}
            title={cleaned}
            className="mx-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-[1px] align-baseline text-[0.92em] font-medium underline decoration-current/35 underline-offset-2 transition hover:brightness-115 hover:decoration-current"
            style={{
              color: 'var(--dp-accent-secondary)',
              background: 'var(--dp-accent-soft)'
            }}
          >
            <span className="truncate">{formatUrlLabel(cleaned)}</span>
            <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-85" />
          </button>
        )
        if (trailing) nodes.push(trailing)
      } else {
        nodes.push(match[0])
      }
    } else if (match[5]) {
      // Bold + italic
      nodes.push(
        <strong key={key} className="font-semibold italic" style={{ color: 'var(--dp-text-primary)' }}>
          {renderInlineMarkdown(match[5], onOpenUrl, depth + 1)}
        </strong>
      )
    } else if (match[6] || match[7]) {
      // Bold
      const inner = match[6] ?? match[7]
      nodes.push(
        <strong key={key} className="font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
          {renderInlineMarkdown(inner, onOpenUrl, depth + 1)}
        </strong>
      )
    } else if (match[8]) {
      // Strikethrough
      nodes.push(
        <del key={key} className="opacity-65 line-through">
          {renderInlineMarkdown(match[8], onOpenUrl, depth + 1)}
        </del>
      )
    } else if (match[9]) {
      // Highlight ==text==
      nodes.push(
        <mark
          key={key}
          className="rounded px-1 py-0.5 font-medium"
          style={{
            background: 'rgba(251, 191, 36, 0.22)',
            color: 'var(--dp-text-primary)'
          }}
        >
          {renderInlineMarkdown(match[9], onOpenUrl, depth + 1)}
        </mark>
      )
    } else if (match[10] || match[11]) {
      // Italic
      const inner = match[10] ?? match[11]
      nodes.push(
        <em key={key} className="italic opacity-95">
          {renderInlineMarkdown(inner, onOpenUrl, depth + 1)}
        </em>
      )
    } else {
      nodes.push(match[0])
    }

    lastIndex = idx + match[0].length
  }

  if (lastIndex < input.length) {
    nodes.push(input.slice(lastIndex))
  }

  return nodes
}

const CodeBlockView: React.FC<{ lang: string; code: string; compact: boolean }> = ({
  lang,
  code,
  compact
}) => {
  const [copied, setCopied] = useState(false)

  const handleCopy = async (e: React.MouseEvent): Promise<void> => {
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      // clipboard unavailable
    }
  }

  return (
    <div
      className="overflow-hidden rounded-xl border"
      style={{
        borderColor: 'var(--dp-border)',
        background: 'var(--dp-md-code-bg)'
      }}
    >
      <div
        className="flex items-center justify-between border-b px-2.5 py-1 text-[10px]"
        style={{
          borderColor: 'var(--dp-border)',
          color: 'var(--dp-text-muted)'
        }}
      >
        <span className="font-mono font-medium uppercase tracking-wider">
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={(e) => void handleCopy(e)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition hover:bg-white/10"
          style={{ color: copied ? '#34D399' : 'var(--dp-text-secondary)' }}
          title="复制代码"
        >
          {copied ? <Check className="h-2.5 w-2.5" /> : <Copy className="h-2.5 w-2.5" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre
        className={`dp-scroll overflow-x-auto font-mono leading-relaxed ${
          compact ? 'max-h-36 px-2.5 py-2 text-[11px]' : 'max-h-56 px-3 py-2.5 text-[11.5px]'
        }`}
        style={{ color: 'var(--dp-text-primary)' }}
      >
        <code>{code}</code>
      </pre>
    </div>
  )
}

export const RichMessage: React.FC<RichMessageProps> = ({
  text,
  links,
  className = '',
  compact = false
}) => {
  const blocks = React.useMemo(() => parseMarkdownBlocks(text), [text])

  const handleOpen = React.useCallback((e: React.MouseEvent, url: string): void => {
    e.preventDefault()
    e.stopPropagation()
    void getBridge().openExternal(url)
  }, [])

  const renderLines = (lines: string[]): React.ReactNode =>
    lines.map((line, i) => (
      <React.Fragment key={i}>
        {i > 0 && <br />}
        {renderInlineMarkdown(line, handleOpen)}
      </React.Fragment>
    ))

  return (
    <div
      className={`${compact ? 'space-y-1.5' : 'space-y-2'} ${className}`}
      style={{ color: 'var(--dp-text-secondary)' }}
    >
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading': {
            const headingStyle =
              block.level === 1
                ? compact
                  ? 'text-[13.5px] font-semibold'
                  : 'text-[15px] font-semibold'
                : block.level === 2
                  ? compact
                    ? 'text-[13px] font-semibold'
                    : 'text-[14px] font-semibold'
                  : 'text-[12.5px] font-semibold'
            return (
              <div
                key={idx}
                className={`${headingStyle} tracking-tight leading-snug ${idx > 0 ? 'pt-0.5' : ''}`}
                style={{ color: 'var(--dp-text-primary)' }}
              >
                {renderInlineMarkdown(block.text, handleOpen)}
              </div>
            )
          }

          case 'code':
            return <CodeBlockView key={idx} lang={block.lang} code={block.code} compact={compact} />

          case 'blockquote':
            return (
              <blockquote
                key={idx}
                className="rounded-r-xl border-l-2 px-2.5 py-1.5 leading-relaxed"
                style={{
                  borderLeftColor: 'var(--dp-accent)',
                  background: 'var(--dp-md-quote-bg)',
                  color: 'var(--dp-text-secondary)'
                }}
              >
                {renderLines(block.lines)}
              </blockquote>
            )

          case 'hr':
            return (
              <hr
                key={idx}
                className="my-1.5 border-0 border-t"
                style={{ borderColor: 'var(--dp-border-strong)' }}
              />
            )

          case 'ul':
            return (
              <ul key={idx} className="space-y-1 pl-0.5">
                {block.items.map((item, li) => (
                  <li key={li} className="flex items-start gap-2 leading-relaxed">
                    {item.checked !== undefined ? (
                      <span
                        className="mt-[3px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border"
                        style={{
                          borderColor: item.checked ? '#10B981' : 'var(--dp-border-strong)',
                          background: item.checked ? 'rgba(16,185,129,0.22)' : 'transparent',
                          color: '#34D399'
                        }}
                      >
                        {item.checked && <Check className="h-2.5 w-2.5" />}
                      </span>
                    ) : (
                      <span
                        className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: 'var(--dp-accent-secondary)', opacity: 0.85 }}
                      />
                    )}
                    <span
                      className={`min-w-0 flex-1 break-words ${item.checked ? 'line-through opacity-65' : ''}`}
                    >
                      {renderInlineMarkdown(item.text, handleOpen)}
                    </span>
                  </li>
                ))}
              </ul>
            )

          case 'ol':
            return (
              <ol key={idx} className="space-y-1 pl-0.5">
                {block.items.map((item, li) => (
                  <li key={li} className="flex items-start gap-2 leading-relaxed">
                    <span
                      className="dp-tabular mt-[1px] shrink-0 font-mono text-[0.86em] font-semibold"
                      style={{ color: 'var(--dp-accent-secondary)' }}
                    >
                      {block.start + li}.
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      {renderInlineMarkdown(item, handleOpen)}
                    </span>
                  </li>
                ))}
              </ol>
            )

          case 'table':
            return (
              <div
                key={idx}
                className="dp-scroll overflow-x-auto rounded-xl border"
                style={{ borderColor: 'var(--dp-border)' }}
              >
                <table className="w-full border-collapse text-left text-[0.9em]">
                  <thead>
                    <tr style={{ background: 'var(--dp-md-table-head)' }}>
                      {block.headers.map((header, hi) => (
                        <th
                          key={hi}
                          className="border-b px-2.5 py-1.5 font-semibold whitespace-nowrap"
                          style={{
                            borderColor: 'var(--dp-border)',
                            color: 'var(--dp-text-primary)',
                            textAlign: block.aligns[hi] ?? 'left'
                          }}
                        >
                          {renderInlineMarkdown(header, handleOpen)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr
                        key={ri}
                        style={{
                          background: ri % 2 === 1 ? 'var(--dp-md-table-stripe)' : 'transparent'
                        }}
                      >
                        {block.headers.map((_, ci) => (
                          <td
                            key={ci}
                            className="border-b px-2.5 py-1.5 align-top last:border-b-0"
                            style={{
                              borderColor: 'var(--dp-border)',
                              textAlign: block.aligns[ci] ?? 'left'
                            }}
                          >
                            {renderInlineMarkdown(row[ci] ?? '', handleOpen)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )

          case 'paragraph':
          default:
            return (
              <p key={idx} className="whitespace-pre-wrap break-words leading-relaxed">
                {renderLines(block.lines)}
              </p>
            )
        }
      })}

      {links && links.length > 0 && (
        <div className={`flex flex-wrap gap-1.5 ${compact ? 'pt-1' : 'pt-1.5'}`}>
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
              <ExternalLink
                className="h-3 w-3 shrink-0"
                style={{ color: 'var(--dp-accent-secondary)' }}
              />
              <span className="max-w-[210px] truncate">
                {link.label || formatUrlLabel(link.url)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
