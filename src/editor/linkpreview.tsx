import { getMarkRange, mergeAttributes, Node, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState } from '@tiptap/pm/state'
import { NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type ReactNodeViewProps } from '@tiptap/react'
import { Link2, LoaderCircle, PanelTop, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useUI } from '../store'
import { follow } from './linkopen'

/* Link previews: a web link in a page can be shown as a card with the site's title, description and picture.
   The details are looked up once, when asked for, by api/preview.ts, and then kept in the page. */

interface Card {
  href: string
  /** The words the link had, so the card can turn back into it. */
  text: string
  title: string
  description: string
  image: string
  site: string
}
const FIELDS = ['href', 'text', 'title', 'description', 'image', 'site'] as const

const webUrl = (href: unknown, secure = false): URL | null => {
  try {
    const url = new URL(String(href))
    return url.protocol === 'https:' || (!secure && url.protocol === 'http:') ? url : null
  } catch {
    return null
  }
}

export const LinkCard = Node.create({
  name: 'linkCard',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return Object.fromEntries(
      FIELDS.map((f) => [f, { default: '', parseHTML: (el: HTMLElement) => el.getAttribute(`data-${f}`) ?? '', renderHTML: (a: Record<string, string>) => (a[f] ? { [`data-${f}`]: a[f] } : {}) }]),
    )
  },
  parseHTML() {
    return [{ tag: 'div[data-type="link-card"]', getAttrs: (el) => (webUrl((el as HTMLElement).dataset.href) ? null : false) }]
  },
  // Pasted into another app, a card is an ordinary link.
  renderHTML({ node, HTMLAttributes }) {
    const href = webUrl(node.attrs.href)?.href
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'link-card' }), ['a', href ? { href, rel: 'noopener noreferrer' } : {}, node.attrs.title || node.attrs.href]]
  },
  renderText({ node }) {
    const { title, description, href } = node.attrs as Card
    return [title, description, href].filter(Boolean).join('\n')
  },
  addNodeView() {
    return ReactNodeViewRenderer(LinkCardView)
  },
})

function LinkCardView({ node, editor, getPos, deleteNode, selected }: ReactNodeViewProps) {
  const { href, text, title, description, image, site } = node.attrs as Card
  const url = webUrl(href)
  const src = webUrl(image, true)?.href
  const [broken, setBroken] = useState('')
  const link = useRef<HTMLAnchorElement>(null)

  // Enter on the card opens it; without this the page would also take it as a new line.
  useEffect(() => {
    const el = link.current
    const stop = (e: KeyboardEvent) => e.key === 'Enter' && e.stopPropagation()
    el?.addEventListener('keydown', stop)
    return () => el?.removeEventListener('keydown', stop)
  }, [])

  const asLink = () => {
    const pos = getPos()
    if (pos === undefined) return
    editor
      .chain()
      .focus()
      .insertContentAt(
        { from: pos, to: pos + node.nodeSize },
        { type: 'paragraph', content: [{ type: 'text', text: text || href, marks: [{ type: 'link', attrs: { href } }] }] },
      )
      .run()
  }

  return (
    <NodeViewWrapper className={`link-card-wrap${selected ? ' selected' : ''}`}>
      <a
        ref={link}
        className="link-card"
        href={url?.href}
        target="_blank"
        rel="noopener noreferrer"
        contentEditable={false}
        draggable={false}
        onClick={(e) => {
          e.preventDefault()
          if (url) follow(url.href)
        }}
      >
        <span className="link-card-text">
          <span className="link-card-title">{title || href}</span>
          {description && <span className="link-card-desc">{description}</span>}
          <span className="link-card-site">{site || url?.hostname}</span>
        </span>
        {src && broken !== src && (
          <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(src)} />
        )}
      </a>
      <span className="link-card-tools" contentEditable={false}>
        <button className="tb" aria-label="Show as link" title="Show as link" onClick={asLink}>
          <Link2 size={15} aria-hidden />
        </button>
        <button className="tb" aria-label="Remove preview" title="Remove" onClick={() => deleteNode()}>
          <Trash2 size={15} aria-hidden />
        </button>
      </span>
    </NodeViewWrapper>
  )
}

/* ---------- Finding links ---------- */

interface Found {
  from: number
  to: number
  href: string
}

/** The web link at a position. Links to NoteDown's own pages have nothing to look up. */
function linkAt(state: EditorState, pos: number): Found | null {
  if (pos < 0 || pos > state.doc.content.size) return null
  const $pos = state.doc.resolve(pos)
  const type = state.schema.marks.link
  for (const n of [$pos.nodeAfter, $pos.nodeBefore]) {
    const mark = n && type.isInSet(n.marks)
    if (!mark) continue
    const url = webUrl(mark.attrs.href)
    const range = url && url.origin !== window.location.origin && getMarkRange($pos, type, mark.attrs)
    if (range) return { ...range, href: mark.attrs.href as string }
  }
  return null
}

/** The link the cursor is in or just after; a space typed after an address still counts. */
function linkAtCursor(state: EditorState): Found | null {
  const { $from, empty } = state.selection
  if (!empty || !$from.parent.isTextblock) return null
  const spaced = $from.parentOffset > 1 && /\s/.test(state.doc.textBetween($from.pos - 1, $from.pos))
  return linkAt(state, $from.pos) ?? (spaced ? linkAt(state, $from.pos - 1) : null)
}

/** The same link again after the page may have changed: the nearest one with that address. */
function findAgain(state: EditorState, near: Found): Found | null {
  let best: Found | null = null
  state.doc.descendants((node: PMNode, pos) => {
    if (!node.isText || state.schema.marks.link.isInSet(node.marks)?.attrs.href !== near.href) return
    if (!best || Math.abs(pos - near.from) < Math.abs(best.from - near.from)) best = linkAt(state, pos)
  })
  return best
}

/** Puts the card where the link's line was, or under it when the line holds other words or must stay. */
function insertCard(editor: Editor, link: Found, details: Omit<Card, 'href' | 'text'>) {
  const { state } = editor
  const { schema, doc } = state
  const card = schema.nodes.linkCard.create({ ...details, href: link.href, text: doc.textBetween(link.from, link.to) })
  const $at = doc.resolve(link.from)
  const depth = $at.depth
  const parent = $at.node(depth - 1)
  const index = $at.index(depth - 1)
  const tr = state.tr
  const alone = $at.parent.type.name === 'paragraph' && $at.parent.textContent.trim() === card.attrs.text.trim() && $at.parent.content.content.every((n) => n.isText)
  if (alone && parent.canReplaceWith(index, index + 1, card.type)) {
    const from = $at.before(depth)
    const hadCursor = state.selection.from >= from && state.selection.to <= $at.after(depth)
    const last = index === parent.childCount - 1
    tr.replaceWith(from, $at.after(depth), last ? [card, schema.nodes.paragraph.create()] : card)
    // Keep typing under the card, never over it.
    if (hadCursor) tr.setSelection(TextSelection.near(tr.doc.resolve(from + card.nodeSize)))
  } else {
    let d = depth
    while (d > 0 && !$at.node(d - 1).canReplaceWith($at.indexAfter(d - 1), $at.indexAfter(d - 1), card.type)) d--
    if (d === 0) return false
    tr.insert($at.after(d), card)
  }
  editor.view.dispatch(tr)
  return true
}

/* ---------- The "Show preview" button ---------- */

const say = (text: string) => useUI.getState().showToast({ text })

/** A small button under the link you point at, or the one the cursor is in. */
export function LinkPreviewBar({ editor }: { editor: Editor }) {
  const [hover, setHover] = useState<Found | null>(null)
  const [busy, setBusy] = useState<Found | null>(null)
  const [closed, setClosed] = useState('')
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  // True while you work in the page, or have moved from it onto the button.
  const [focused, setFocused] = useState(() => editor.isFocused)
  const { cursor, doc } = useEditorState({
    editor,
    selector: ({ editor: e }) => ({ cursor: linkAtCursor(e.state), doc: e.state.doc }),
    equalityFn: (a, b) => a.doc === b?.doc && a.cursor?.from === b?.cursor?.from && a.cursor?.href === b?.cursor?.href,
  })
  const key = (f: Found | null) => (f ? `${f.from} ${f.href}` : '')
  const shown = busy ?? hover ?? (focused && key(cursor) !== closed ? cursor : null)

  const later = useCallback((ms: number, run: () => void) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(run, ms)
  }, [])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // Editing moves links about, so a pointed-at link is forgotten when the text changes.
  useEffect(() => setHover(null), [doc])
  useEffect(() => {
    if (!cursor) setClosed('')
  }, [cursor])

  useEffect(() => {
    const dom = editor.view.dom
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return
      const a = (e.target as HTMLElement).closest?.('a[href]')
      if (!a || a.matches('.page-link, .link-card')) return later(250, () => setHover(null))
      const found = linkAt(editor.state, editor.view.posAtDOM(a, 0))
      later(found ? 120 : 250, () => setHover(found))
    }
    const out = () => later(250, () => setHover(null))
    const focus = () => setFocused(true)
    const blur = (e: FocusEvent) => setFocused(!!bar.current?.contains(e.relatedTarget as HTMLElement | null))
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const at = linkAtCursor(editor.state)
      setHover(null)
      setClosed(at ? `${at.from} ${at.href}` : '')
    }
    dom.addEventListener('focusin', focus)
    dom.addEventListener('focusout', blur)
    dom.addEventListener('keydown', key)
    dom.addEventListener('pointerover', over)
    dom.addEventListener('pointerleave', out)
    return () => {
      dom.removeEventListener('focusin', focus)
      dom.removeEventListener('focusout', blur)
      dom.removeEventListener('keydown', key)
      dom.removeEventListener('pointerover', over)
      dom.removeEventListener('pointerleave', out)
    }
  }, [editor, later])

  // Sit beside a link that ends its line, so a list of links stays readable, or else under it. Follows scrolling.
  const from = shown?.from
  const to = shown?.to
  useLayoutEffect(() => {
    if (from === undefined || to === undefined) return setPos(null)
    const place = () => {
      const el = bar.current
      const sheet = editor.view.dom.closest('.sheet')?.getBoundingClientRect()
      if (!el || !sheet || to > editor.state.doc.content.size) return
      const a = editor.view.coordsAtPos(from, 1)
      const b = editor.view.coordsAtPos(to, -1)
      const head = editor.view.dom.closest('.sheet')?.querySelector('.sticky-head')?.getBoundingClientRect().bottom ?? sheet.top
      const h = el.offsetHeight
      const hidden = b.bottom < head || a.top > sheet.bottom
      const $to = editor.state.doc.resolve(to)
      const ends = !$to.parent.textBetween($to.parentOffset, $to.parent.content.size).trim()
      if (ends && b.right + 10 + el.offsetWidth < sheet.right - 8) return setPos(hidden ? null : { top: (b.top + b.bottom - h) / 2, left: b.right + 10 })
      const floor = window.visualViewport?.height ?? window.innerHeight
      const top = b.bottom + 6 + h > floor - 8 ? a.top - h - 6 : b.bottom + 6
      const left = Math.min(Math.max(8, a.top === b.top || b.left - a.left > 0 ? a.left : sheet.left + 8), window.innerWidth - el.offsetWidth - 8)
      setPos(hidden ? null : { top, left })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [editor, from, to, doc])

  const load = async (link: Found) => {
    setBusy(link)
    let details: Omit<Card, 'href' | 'text'> | null = null
    let missing = false
    try {
      const res = await fetch('/api/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: link.href }), signal: AbortSignal.timeout(15000) })
      const body = (await res.json()) as Record<string, unknown>
      missing = res.status === 404 || res.status === 400
      const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : '')
      if (res.ok && str('title')) details = { title: str('title'), description: str('description'), image: webUrl(body.image, true)?.href ?? '', site: str('site') }
    } catch {
      // Offline, too slow, or a copy of the site that has no lookup: said below.
    }
    setBusy(null)
    setHover(null)
    if (editor.isDestroyed) return
    if (!details) return say(missing ? 'This site has no preview to show.' : 'Could not load the preview. Check your connection and try again.')
    const now = editor.isEditable ? findAgain(editor.state, link) : null
    if (!now) return
    if (!insertCard(editor, now, details)) say('A preview does not fit here. Move the link to its own line.')
  }

  if (!shown) return null
  return createPortal(
    <div
      ref={bar}
      className="link-bar"
      style={pos ?? { top: 0, left: 0, visibility: 'hidden' }}
      onPointerEnter={() => window.clearTimeout(timer.current)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && later(250, () => setHover(null))}
      // Pressing the button keeps the cursor, and a phone's keyboard, where they are.
      onMouseDown={(e) => e.preventDefault()}
      onBlur={(e) => {
        if (!editor.view.dom.contains(e.relatedTarget) && !e.currentTarget.contains(e.relatedTarget)) setFocused(false)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        setHover(null)
        setClosed(key(cursor))
        editor.commands.focus()
      }}
    >
      <button disabled={!!busy} onClick={() => void load(shown)}>
        {busy ? <LoaderCircle size={15} className="spin" aria-hidden /> : <PanelTop size={15} aria-hidden />}
        <span aria-live="polite">{busy ? 'Loading preview' : 'Show preview'}</span>
      </button>
    </div>,
    document.body,
  )
}
