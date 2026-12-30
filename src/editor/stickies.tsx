import { useLiveQuery } from 'dexie-react-hooks'
import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { db, STICKY_COLORS, uid, type Sticky, type StickyColor } from '../db'
import { usePageZoom, useUI } from '../store'
import { useInkMode } from './pageink'

const W = 200
const H = 180
const MIN = 120

/** The open page's sticky layer, so the toolbar and slash menu can add a note to it. */
export const useStickyLayer = create<{ adds: Record<string, () => void> }>(() => ({ adds: {} }))
export const addSticky = (pageId: string) => useStickyLayer.getState().adds[pageId]?.()

const LABEL: Record<StickyColor, string> = { yellow: 'Yellow', pink: 'Pink', green: 'Green', blue: 'Blue', orange: 'Orange', purple: 'Purple' }

/**
 * Sticky notes over a page: write in them, drag them by their top edge, resize from the corner,
 * change their colour, throw them away. They keep their place against the writing, like the ink.
 */
export function StickyLayer({ pageId, docRef }: { pageId: string; docRef: React.RefObject<HTMLDivElement | null> }) {
  const notes = useLiveQuery(() => db.stickies.where('pageId').equals(pageId).sortBy('createdAt'), [pageId])
  const z = usePageZoom(pageId)
  const inking = useInkMode((s) => s.page === pageId)
  const [box, setBox] = useState({ top: 0, width: 0 })
  const [front, setFront] = useState<string | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)

  // Follow the writing area, in page units, the same way the ink does.
  useLayoutEffect(() => {
    const doc = docRef.current
    const sheet = doc?.parentElement
    if (!doc || !sheet) return
    const measure = () => {
      const d = doc.getBoundingClientRect()
      const sh = sheet.getBoundingClientRect()
      setBox({ top: (d.top - sh.top - sheet.clientTop + sheet.scrollTop) / z, width: sheet.clientWidth / z })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(doc)
    ro.observe(sheet)
    return () => ro.disconnect()
  }, [docRef, z])

  // The page grows to hold its lowest note.
  const lowest = (notes ?? []).reduce((m, n) => Math.max(m, n.y + n.h), 0)
  useLayoutEffect(() => {
    docRef.current?.style.setProperty('--sticky-need', `${Math.ceil(lowest + 48)}px`)
  }, [lowest, docRef])

  const cx = box.width / 2

  // New notes go to the right of the text where there is room, near the top of what you can see.
  useEffect(() => {
    const add = () => {
        const sheet = docRef.current?.parentElement
        const view = sheet ? (sheet.scrollTop + Math.max(0, -sheet.getBoundingClientRect().top)) / z - box.top + 72 : 0
        const right = Math.min(380 + 24, cx - W - 16)
        const x = Math.max(-cx + 16, right)
        let y = Math.max(0, Math.round(view))
        while ((notes ?? []).some((n) => Math.abs(n.x - x) < 8 && Math.abs(n.y - y) < 8)) y += 24
        const n: Sticky = { id: uid(), pageId, x: Math.round(x), y, w: W, h: H, color: 'yellow', text: '', createdAt: Date.now() }
        void db.stickies.add(n)
        setFresh(n.id)
        setFront(n.id)
    }
    useStickyLayer.setState((s) => ({ adds: { ...s.adds, [pageId]: add } }))
    return () =>
      useStickyLayer.setState((s) => {
        const { [pageId]: _gone, ...adds } = s.adds
        return s.adds[pageId] === add ? { adds } : s
      })
  }, [pageId, notes, box.top, cx, z, docRef])

  if (!notes?.length) return null
  return (
    <div className={`sticky-layer${inking ? ' inking' : ''}`} style={{ top: box.top, width: box.width }} aria-label="Sticky notes">
      {notes.map((n) => (
        <StickyNote
          key={n.id}
          note={n}
          cx={cx}
          z={z}
          front={front === n.id}
          autoFocus={fresh === n.id}
          onFront={() => setFront(n.id)}
        />
      ))}
    </div>
  )
}

type Drag = { kind: 'move' | 'size'; sx: number; sy: number; a: number; b: number }

function StickyNote({ note, cx, z, front, autoFocus, onFront }: { note: Sticky; cx: number; z: number; front: boolean; autoFocus: boolean; onFront: () => void }) {
  const [text, setText] = useState(note.text)
  const [drag, setDrag] = useState<(Drag & { dx: number; dy: number }) | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (autoFocus) area.current?.focus()
  }, [autoFocus])
  // Text typed here is saved a moment after you stop.
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const type = (v: string) => {
    setText(v)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void db.stickies.update(note.id, { text: v }), 300)
  }

  const start = (e: React.PointerEvent, kind: Drag['kind']) => {
    if (e.button !== 0) return
    e.preventDefault()
    onFront()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    setDrag({ kind, sx: e.clientX, sy: e.clientY, a: kind === 'move' ? note.x : note.w, b: kind === 'move' ? note.y : note.h, dx: 0, dy: 0 })
  }
  const move = (e: React.PointerEvent) => drag && setDrag({ ...drag, dx: (e.clientX - drag.sx) / z, dy: (e.clientY - drag.sy) / z })
  const end = () => {
    if (!drag) return
    const d = drag
    setDrag(null)
    if (Math.abs(d.dx) + Math.abs(d.dy) < 1) return
    if (d.kind === 'move') void db.stickies.update(note.id, { x: Math.round(d.a + d.dx), y: Math.max(0, Math.round(d.b + d.dy)) })
    else void db.stickies.update(note.id, { w: Math.max(MIN, Math.round(d.a + d.dx)), h: Math.max(MIN, Math.round(d.b + d.dy)) })
  }

  const x = drag?.kind === 'move' ? drag.a + drag.dx : note.x
  const y = drag?.kind === 'move' ? Math.max(0, drag.b + drag.dy) : note.y
  const w = drag?.kind === 'size' ? Math.max(MIN, drag.a + drag.dx) : note.w
  const h = drag?.kind === 'size' ? Math.max(MIN, drag.b + drag.dy) : note.h

  const remove = () => {
    void db.stickies.delete(note.id)
    if (text.trim())
      useUI.getState().showToast({ text: 'Sticky note deleted', action: { label: 'Undo', run: () => void db.stickies.put({ ...note, text }) } })
  }

  // Arrow keys on the top edge move the note; Shift moves it further.
  const nudge = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 2
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (!d) return
    e.preventDefault()
    void db.stickies.update(note.id, { x: note.x + d[0], y: Math.max(0, note.y + d[1]) })
  }

  return (
    <div
      className={`sticky${front ? ' front' : ''}${drag ? ' dragging' : ''}`}
      data-color={note.color}
      style={{ left: cx + x, top: y, width: w, height: h }}
      onPointerDown={onFront}
    >
      <div
        className="sticky-bar"
        tabIndex={0}
        role="button"
        aria-label="Move sticky note: drag, or use the arrow keys"
        title="Drag to move"
        onPointerDown={(e) => start(e, 'move')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={nudge}
      >
        <span className="sticky-colors" onPointerDown={(e) => e.stopPropagation()}>
          {STICKY_COLORS.map((c) => (
            <button
              key={c}
              className="sticky-dot"
              data-color={c}
              aria-label={LABEL[c]}
              aria-pressed={note.color === c}
              title={LABEL[c]}
              onClick={() => void db.stickies.update(note.id, { color: c })}
            />
          ))}
        </span>
        <button className="sticky-x" aria-label="Delete sticky note" title="Delete" onPointerDown={(e) => e.stopPropagation()} onClick={remove}>
          <X size={14} aria-hidden />
        </button>
      </div>
      <textarea
        ref={area}
        className="sticky-text"
        value={text}
        placeholder="Write here"
        aria-label="Sticky note"
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            e.currentTarget.blur()
          }
        }}
      />
      <span
        className="sticky-size"
        aria-hidden
        onPointerDown={(e) => start(e, 'size')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={() => setDrag(null)}
      />
    </div>
  )
}
