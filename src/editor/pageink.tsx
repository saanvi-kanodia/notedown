import { Check } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { db } from '../db'
import { useUI } from '../store'
import { DrawTools, hits, SIZES, StrokePath, usePen, type Stroke } from './drawing'

/* Draw anywhere on a page: one ink layer over the whole page, saved apart from the text.
   x is measured from the page's centre line and y from the top of the writing area, in pixels,
   so ink stays put beside its text when the window is resized. */

export const useInkMode = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({ on: false, set: (on) => set({ on }) }))

const PX = 0.7 // block sizes are in 1000-wide units; a page column is about 700 pixels
const ERASE_R = 8

export interface PageInkState {
  strokes: Stroke[]
  canUndo: boolean
  canRedo: boolean
  commit: (next: Stroke[]) => void
  undo: () => void
  redo: () => void
}

export function usePageInk(pageId: string): PageInkState {
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const past = useRef<Stroke[][]>([])
  const future = useRef<Stroke[][]>([])
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef<Stroke[]>([])

  useEffect(() => {
    let alive = true
    void db.inks.get(pageId).then((row) => {
      if (alive && row) {
        latest.current = row.strokes as Stroke[]
        setStrokes(latest.current)
      }
    })
    return () => {
      alive = false
    }
  }, [pageId])

  // Saves shortly after each stroke, and straight away when the page closes.
  const save = useCallback(() => {
    window.clearTimeout(timer.current)
    void db.inks.put({ id: pageId, strokes: latest.current, updatedAt: Date.now() })
  }, [pageId])
  useEffect(() => () => {
    if (timer.current !== undefined) save()
  }, [save])

  const write = (next: Stroke[]) => {
    latest.current = next
    setStrokes(next)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(save, 400)
  }

  return {
    strokes,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    commit: (next) => {
      past.current.push(latest.current)
      if (past.current.length > 200) past.current.shift()
      future.current = []
      write(next)
    },
    undo: () => {
      const prev = past.current.pop()
      if (!prev) return
      future.current.push(latest.current)
      write(prev)
    },
    redo: () => {
      const next = future.current.pop()
      if (!next) return
      past.current.push(latest.current)
      write(next)
    },
  }
}

/** The ink tools that take the formatting toolbar's place while you draw. */
export function InkTools({ ink }: { ink: PageInkState }) {
  const setOn = useInkMode((s) => s.set)
  return (
    <DrawTools
      className="toolbar ink-tools"
      canUndo={ink.canUndo}
      canRedo={ink.canRedo}
      onUndo={ink.undo}
      onRedo={ink.redo}
      clearDisabled={ink.strokes.length === 0}
      clearLabel="Clear ink on this page"
      onClear={() =>
        useUI.getState().ask({
          title: 'Clear the ink on this page?',
          body: 'Every stroke drawn on this page goes. The text stays. You can bring the ink back with Undo.',
          confirm: 'Clear ink',
          onConfirm: () => ink.commit([]),
        })
      }
    >
      <button className="ink ink-done" onClick={() => setOn(false)} title="Back to typing  Esc">
        <Check size={15} aria-hidden />
        Done
      </button>
    </DrawTools>
  )
}

/** The layer itself: shows the ink always, and takes the pointer only while drawing is on. */
export function PageInkLayer({ ink, docRef }: { ink: PageInkState; docRef: React.RefObject<HTMLDivElement | null> }) {
  const on = useInkMode((s) => s.on)
  const setOn = useInkMode((s) => s.set)
  const pen = usePen()
  const svgRef = useRef<SVGSVGElement>(null)
  const [box, setBox] = useState({ top: 0, width: 0, docH: 0 })
  const [live, setLive] = useState<Stroke | null>(null)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const erasing = useRef<{ before: Stroke[]; now: Stroke[] } | null>(null)
  const [erased, setErased] = useState<Stroke[] | null>(null)

  // Leave drawing when the page goes away.
  useEffect(() => () => setOn(false), [setOn])

  // Follow the writing area's place and size.
  useLayoutEffect(() => {
    const doc = docRef.current
    const sheet = doc?.parentElement
    if (!doc || !sheet) return
    const measure = () => setBox({ top: doc.offsetTop, width: sheet.clientWidth, docH: doc.offsetHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(doc)
    ro.observe(sheet)
    return () => ro.disconnect()
  }, [docRef])

  // Make room below the text for ink, and more while drawing so you can keep going down.
  let lowest = 0
  for (const s of ink.strokes) for (let i = 1; i < s.pts.length; i += 3) lowest = Math.max(lowest, s.pts[i])
  const need = Math.ceil(lowest + (on ? 480 : 48))
  useLayoutEffect(() => {
    const doc = docRef.current
    if (doc) doc.style.minHeight = `${need}px`
  }, [need, docRef])

  // Esc goes back to typing; ⌘Z undoes ink while drawing.
  useEffect(() => {
    if (!on) return
    const key = (e: KeyboardEvent) => {
      if (useUI.getState().confirm || useUI.getState().paletteOpen) return
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') {
        e.preventDefault()
        setOn(false)
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.stopPropagation()
        if (e.shiftKey) ink.redo()
        else ink.undo()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [on, setOn, ink])

  const cx = box.width / 2
  const toPage = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: Math.round((e.clientX - r.left - cx) * 10) / 10, y: Math.round((e.clientY - r.top) * 10) / 10 }
  }

  const eraseAt = (x: number, y: number) => {
    const cur = erasing.current
    if (!cur) return
    const keep = cur.now.filter((s) => !hits(s, x, y, ERASE_R))
    if (keep.length !== cur.now.length) {
      cur.now = keep
      setErased(keep)
    }
  }

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 5) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y } = toPage(e)
    if (pen.tool === 'eraser' || e.button === 5 || (e.buttons & 32) !== 0) {
      erasing.current = { before: ink.strokes, now: ink.strokes }
      setErased(ink.strokes)
      eraseAt(x, y)
      return
    }
    const tool = pen.tool as 'pen' | 'marker'
    setLive({ tool, color: pen.color, size: SIZES[tool][pen.size] * PX, pts: [x, y, e.pointerType === 'pen' ? e.pressure : 0.5] })
  }

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]
    if (pen.tool === 'eraser') setCursor(toPage(e))
    if (erasing.current) {
      for (const ev of events) {
        const u = toPage(ev)
        eraseAt(u.x, u.y)
      }
      return
    }
    if (!live) return
    const add: number[] = []
    for (const ev of events) {
      const u = toPage(ev)
      add.push(u.x, u.y, ev.pointerType === 'pen' ? Math.round(ev.pressure * 100) / 100 : 0.5)
    }
    setLive({ ...live, pts: [...live.pts, ...add] })
  }

  const onUp = () => {
    if (erasing.current) {
      const { before, now } = erasing.current
      erasing.current = null
      setErased(null)
      if (now.length !== before.length) ink.commit(now)
      return
    }
    if (!live) return
    const s = live
    setLive(null)
    ink.commit([...ink.strokes, s])
  }

  const shown = erased ?? ink.strokes
  if (!on && shown.length === 0) return null
  return (
    <svg
      ref={svgRef}
      className={`page-ink${on ? ' on' : ''}`}
      data-tool={pen.tool}
      style={{ top: box.top, height: Math.max(box.docH, need) }}
      width={box.width}
      role="img"
      aria-label={shown.length ? `Ink on this page, ${shown.length} stroke${shown.length === 1 ? '' : 's'}` : 'Ink layer'}
      onPointerDown={on ? onDown : undefined}
      onPointerMove={on ? onMove : undefined}
      onPointerUp={on ? onUp : undefined}
      onPointerCancel={on ? onUp : undefined}
      onPointerLeave={() => setCursor(null)}
    >
      <g transform={`translate(${cx} 0)`}>
        {shown.map((s, i) => (
          <StrokePath key={i} s={s} />
        ))}
        {live && <StrokePath s={live} live />}
        {on && cursor && pen.tool === 'eraser' && <circle className="dw-eraser" cx={cursor.x} cy={cursor.y} r={ERASE_R} />}
      </g>
    </svg>
  )
}
