import type { JSONContent } from '@tiptap/react'

export interface Glimpse {
  /** The start of the page, one line per block. */
  text: string
  /** The first picture on the page, or the picture of its first link preview. */
  image: string
}

const LINES = 8
const words = (n: JSONContent): string => (n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? ' ' : (n.content ?? []).map(words).join(''))

/** What a page's card on the phone's Home shows: its first lines as they are laid out, not run together. */
export function glimpse(content: JSONContent | null, title: string): Glimpse {
  const lines: string[] = []
  let image = ''
  const add = (raw: string, lead = '') => {
    const line = raw.replace(/\s+/g, ' ').trim()
    // Rules between table rows, a repeat of the title and a repeated line say nothing new.
    if (!line || /^[\s|:=_-]+$/.test(line) || (!lines.length && line === title.trim()) || lines.at(-1) === lead + line) return
    if (lines.length < LINES) lines.push(lead + line.replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, '  ').trim().slice(0, 160))
  }
  const walk = (n: JSONContent, lead = '') => {
    if (lines.length >= LINES && image) return
    const kids = n.content ?? []
    if (n.type === 'image') image ||= String(n.attrs?.src ?? '')
    else if (n.type === 'linkCard') {
      image ||= String(n.attrs?.image ?? '')
      add(String(n.attrs?.title || n.attrs?.href || ''))
    } else if (n.type === 'tableRow') add(kids.map((c) => (c.content ?? []).map(words).join(' ')).filter((t) => t.trim()).join('  |  '))
    else if (n.type === 'listItem' || n.type === 'taskItem') kids.forEach((k, i) => walk(k, i === 0 ? '• ' : ''))
    else if (kids.some((k) => k.type === 'text')) {
      if (n.type === 'codeBlock') words(n).split('\n').forEach((l) => add(l))
      else add(words(n), lead)
    } else kids.forEach((k) => walk(k))
  }
  if (content) walk(content)
  return { text: lines.join('\n'), image: /^(https:|data:image\/|blob:)/.test(image) ? image : '' }
}
