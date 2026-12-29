import { Check, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { db } from '../db'
import { usePageZoom, useUI } from '../store'
import { onRemoteChange } from '../sync/engine'
import { DrawTools, hits, SIZES, StrokePath, usePen, type Stroke } from './drawing'

/* Draw anywhere on a page: one ink layer over the whole page, saved apart from the text.
   x is measured from the page's centre line and y from the top of the writing area, in pixels,
   so ink stays put beside its text when the window is resized. */

/** The page being drawn on, if any. With two pages open side by side, only one draws at a time. */
export const useInkMode = create<{ page: string | null; set: (page: string | null) => void }>((set) => ({ page: null, set: (page) => set({ page }) }))
/** Turns drawing on or off for one page; turning it off leaves another page's drawing alone. */
export function setInk(page: string, on: boolean) {
  const st = useInkMode.getState()
  if (on) st.set(page)
  else if (st.page === page) st.set(null)
}

const PX = 0.7 // block sizes are in 1000-wide units; a page column is about 700 pixels
const ERASE_R = 8

export interface PageInkState {
  pageId: string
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
    // Another device drew on this page: show its strokes, unless strokes drawn here are still waiting to be saved.
    const off = onRemoteChange((table, ids) => {
      if (table !== 'inks' || !ids.includes(pageId) || timer.current !== undefined) return
      void db.inks.get(pageId).then((row) => {
        if (!alive) return
        latest.current = (row?.strokes as Stroke[] | undefined) ?? []
        setStrokes(latest.current)
      })
    })
    return () => {
      alive = false
      off()
    }
  }, [pageId])

  // Saves shortly after each stroke, and straight away when the page closes.
  const save = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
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
    pageId,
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
  const setOn = (on: boolean) => setInk(ink.pageId, on)
  return (
    <DrawTools
      className="toolbar ink-tools"
      canUndo={ink.canUndo}
      canRedo={ink.canRedo}
      onUndo={ink.undo}
      onRedo={ink.redo}
      clearDisabled={ink.strokes.length === 0}
      clearLabel="Clear ink on this page"
      withSelect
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

type Box = { x: number; y: number; w: number; h: number }
type Corner = 'nw' | 'ne' | 'sw' | 'se'

/** The area a set of strokes covers, with their thickness. */
function boundsOf(strokes: Stroke[], sel: number[]): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const i of sel) {
    const s = strokes[i]
    if (!s) continue
    const r = s.size / 2
    for (let k = 0; k < s.pts.length; k += 3) {
      x0 = Math.min(x0, s.pts[k] - r)
      y0 = Math.min(y0, s.pts[k + 1] - r)
      x1 = Math.max(x1, s.pts[k] + r)
      y1 = Math.max(y1, s.pts[k + 1] + r)
    }
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

const r1 = (n: number) => Math.round(n * 10) / 10

function moved(s: Stroke, dx: number, dy: number): Stroke {
  const pts = s.pts.slice()
  for (let k = 0; k < pts.length; k += 3) {
    pts[k] = r1(pts[k] + dx)
    pts[k + 1] = r1(pts[k + 1] + dy)
  }
  return { ...s, pts }
}

function scaled(s: Stroke, ax: number, ay: number, f: number): Stroke {
  const pts = s.pts.slice()
  for (let k = 0; k < pts.length; k += 3) {
    pts[k] = r1(ax + (pts[k] - ax) * f)
    pts[k + 1] = r1(ay + (pts[k + 1] - ay) * f)
  }
  return { ...s, pts, size: Math.max(0.5, s.size * f) }
}

type Drag =
  | { kind: 'draw' }
  | { kind: 'erase'; before: Stroke[]; now: Stroke[] }
  | { kind: 'move'; x: number; y: number; base: Stroke[] }
  | { kind: 'scale'; ax: number; ay: number; d0: number; base: Stroke[] }
  | { kind: 'marquee'; x: number; y: number }

/** The layer itself: shows the ink always, and takes the pointer only while drawing is on.
    Pen strokes can be clicked even while typing, to select them. */
export function PageInkLayer({ ink, docRef }: { ink: PageInkState; docRef: React.RefObject<HTMLDivElement | null> }) {
  const on = useInkMode((s) => s.page === ink.pageId)
  const setOn = useCallback((v: boolean) => setInk(ink.pageId, v), [ink.pageId])
  const pen = usePen()
  const svgRef = useRef<SVGSVGElement>(null)
  // Page zoom scales the text and this layer alike; strokes keep page units, so they stay put on the text.
  const z = usePageZoom(ink.pageId)
  const [box, setBox] = useState({ top: 0, width: 0, docH: 0 })
  const [live, setLive] = useState<Stroke | null>(null)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<Stroke[] | null>(null)
  const [sel, setSel] = useState<number[]>([])
  const [marquee, setMarquee] = useState<Box | null>(null)

  // Leave drawing when the page goes away.
  useEffect(() => () => setOn(false), [setOn])
  // While drawing, keys belong to the ink: the text gives up focus so Delete can't remove words.
  useEffect(() => {
    if (!on) return
    const a = document.activeElement as HTMLElement | null
    if (a?.closest?.('.ProseMirror') || a?.classList.contains('title-input')) a.blur()
  }, [on])
  // A selection only lives in the Select tool, and goes when the strokes change under it.
  useEffect(() => {
    if (!on || pen.tool !== 'select') setSel([])
  }, [on, pen.tool])
  useEffect(() => {
    setSel((cur) => cur.filter((i) => i < ink.strokes.length))
  }, [ink.strokes])

  // Follow the writing area's place and size.
  useLayoutEffect(() => {
    const doc = docRef.current
    const sheet = doc?.parentElement
    if (!doc || !sheet) return
    // Measured on screen and turned into page units, so the layer lines up at any zoom.
    const measure = () => {
      const d = doc.getBoundingClientRect()
      const sh = sheet.getBoundingClientRect()
      setBox({ top: (d.top - sh.top - sheet.clientTop + sheet.scrollTop) / z, width: sheet.clientWidth / z, docH: d.height / z })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(doc)
    ro.observe(sheet)
    return () => ro.disconnect()
  }, [docRef, z])

  // Make room below the text for ink, and more while drawing so you can keep going down.
  let lowest = 0
  for (const s of ink.strokes) for (let i = 1; i < s.pts.length; i += 3) lowest = Math.max(lowest, s.pts[i])
  const need = Math.ceil(lowest + (on ? 480 : 48))
  useLayoutEffect(() => {
    const doc = docRef.current
    if (doc) doc.style.setProperty('--ink-need', `${need}px`)
  }, [need, docRef])

  const removeSelected = () => {
    if (!sel.length) return
    const gone = new Set(sel)
    ink.commit(ink.strokes.filter((_, i) => !gone.has(i)))
    setSel([])
  }
  const nudge = (dx: number, dy: number) => {
    if (!sel.length) return
    const pick = new Set(sel)
    ink.commit(ink.strokes.map((s, i) => (pick.has(i) ? moved(s, dx, dy) : s)))
  }

  // Esc lets go of a selection, then goes back to typing. Delete removes the selection; arrows nudge it.
  useEffect(() => {
    if (!on) return
    const key = (e: KeyboardEvent) => {
      if (useUI.getState().confirm || useUI.getState().paletteOpen) return
      const t = e.target as HTMLElement
      if (t.closest?.('input, textarea, .ProseMirror')) return
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') {
        e.preventDefault()
        if (sel.length) setSel([])
        else setOn(false)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel.length) {
        e.preventDefault()
        removeSelected()
      } else if (e.key.startsWith('Arrow') && sel.length) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        nudge(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0)
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.stopPropagation()
        setSel([])
        if (e.shiftKey) ink.redo()
        else ink.undo()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  const cx = box.width / 2
  const toPage = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: r1((e.clientX - r.left) / z - cx), y: r1((e.clientY - r.top) / z) }
  }

  const strokeAt = (x: number, y: number, list: Stroke[]) => {
    for (let i = list.length - 1; i >= 0; i--) if (hits(list[i], x, y, 5)) return i
    return -1
  }

  const bounds = sel.length ? boundsOf(preview ?? ink.strokes, sel) : null
  const PAD = 6

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 5) return
    const target = e.target as Element
    const { x, y } = toPage(e)

    // Typing mode: a click on a pen stroke picks it up.
    if (!on) {
      const i = Number(target.getAttribute('data-i'))
      if (!Number.isFinite(i) || target.getAttribute('data-i') === null) return
      e.preventDefault()
      setOn(true)
      pen.set({ tool: 'select' })
      setSel([i])
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { kind: 'move', x, y, base: ink.strokes }
      return
    }

    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)

    if (pen.tool === 'select') {
      const corner = target.getAttribute('data-corner') as Corner | null
      if (corner && bounds) {
        const b = { x: bounds.x - PAD, y: bounds.y - PAD, w: bounds.w + PAD * 2, h: bounds.h + PAD * 2 }
        const ax = corner.includes('w') ? b.x + b.w : b.x
        const ay = corner.includes('n') ? b.y + b.h : b.y
        drag.current = { kind: 'scale', ax, ay, d0: Math.hypot(x - ax, y - ay) || 1, base: ink.strokes }
        return
      }
      const inside = bounds && x >= bounds.x - PAD && x <= bounds.x + bounds.w + PAD && y >= bounds.y - PAD && y <= bounds.y + bounds.h + PAD
      if (inside) {
        drag.current = { kind: 'move', x, y, base: ink.strokes }
        return
      }
      const i = strokeAt(x, y, ink.strokes)
      if (i >= 0) {
        setSel(e.shiftKey ? [...new Set([...sel, i])] : [i])
        drag.current = { kind: 'move', x, y, base: ink.strokes }
        return
      }
      if (!e.shiftKey) setSel([])
      drag.current = { kind: 'marquee', x, y }
      setMarquee({ x, y, w: 0, h: 0 })
      return
    }

    if (pen.tool === 'eraser' || e.button === 5 || (e.buttons & 32) !== 0) {
      drag.current = { kind: 'erase', before: ink.strokes, now: ink.strokes }
      setPreview(ink.strokes)
      eraseAt(x, y)
      return
    }
    const tool = pen.tool === 'marker' ? 'marker' : 'pen'
    drag.current = { kind: 'draw' }
    setLive({ tool, color: pen.color, size: SIZES[tool][pen.size] * PX, pts: [x, y, e.pointerType === 'pen' ? e.pressure : 0.5] })
  }

  function eraseAt(x: number, y: number) {
    const d = drag.current
    if (d?.kind !== 'erase') return
    const keep = d.now.filter((s) => !hits(s, x, y, ERASE_R))
    if (keep.length !== d.now.length) {
      d.now = keep
      setPreview(keep)
    }
  }

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!on) return
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]
    const p = toPage(e)
    if (pen.tool === 'eraser') setCursor(p)
    const d = drag.current
    if (!d) return
    if (d.kind === 'erase') {
      for (const ev of events) {
        const u = toPage(ev)
        eraseAt(u.x, u.y)
      }
    } else if (d.kind === 'draw' && live) {
      const add: number[] = []
      for (const ev of events) {
        const u = toPage(ev)
        add.push(u.x, u.y, ev.pointerType === 'pen' ? Math.round(ev.pressure * 100) / 100 : 0.5)
      }
      setLive({ ...live, pts: [...live.pts, ...add] })
    } else if (d.kind === 'move') {
      const pick = new Set(sel)
      setPreview(d.base.map((s, i) => (pick.has(i) ? moved(s, p.x - d.x, p.y - d.y) : s)))
    } else if (d.kind === 'scale') {
      const f = Math.max(0.1, Math.hypot(p.x - d.ax, p.y - d.ay) / d.d0)
      const pick = new Set(sel)
      setPreview(d.base.map((s, i) => (pick.has(i) ? scaled(s, d.ax, d.ay, f) : s)))
    } else if (d.kind === 'marquee') {
      setMarquee({ x: Math.min(d.x, p.x), y: Math.min(d.y, p.y), w: Math.abs(p.x - d.x), h: Math.abs(p.y - d.y) })
    }
  }

  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.kind === 'erase') {
      setPreview(null)
      if (d.now.length !== d.before.length) ink.commit(d.now)
    } else if (d.kind === 'draw' && live) {
      const s = live
      setLive(null)
      ink.commit([...ink.strokes, s])
    } else if (d.kind === 'move' || d.kind === 'scale') {
      if (preview && preview !== d.base) ink.commit(preview)
      setPreview(null)
    } else if (d.kind === 'marquee' && marquee) {
      const m = marquee
      const inside = ink.strokes
        .map((s, i) => {
          for (let k = 0; k < s.pts.length; k += 3)
            if (s.pts[k] >= m.x && s.pts[k] <= m.x + m.w && s.pts[k + 1] >= m.y && s.pts[k + 1] <= m.y + m.h) return i
          return -1
        })
        .filter((i) => i >= 0)
      setSel((cur) => [...new Set([...cur, ...inside])])
      setMarquee(null)
    }
  }

  const shown = preview ?? ink.strokes
  if (!on && shown.length === 0) return null
  const b = bounds && { x: bounds.x - PAD, y: bounds.y - PAD, w: bounds.w + PAD * 2, h: bounds.h + PAD * 2 }
  return (
    <>
      <svg
        ref={svgRef}
        className={`page-ink${on ? ' on' : ''}`}
        data-tool={pen.tool}
        style={{ top: box.top, height: Math.max(box.docH, need) }}
        width={box.width}
        role="img"
        aria-label={shown.length ? `Ink on this page, ${shown.length} stroke${shown.length === 1 ? '' : 's'}` : 'Ink layer'}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setCursor(null)}
      >
        <g transform={`translate(${cx} 0)`}>
          {shown.map((s, i) => (
            <StrokePath key={i} s={s} i={i} />
          ))}
          {live && <StrokePath s={live} live />}
          {on && cursor && pen.tool === 'eraser' && <circle className="dw-eraser" cx={cursor.x} cy={cursor.y} r={ERASE_R} />}
          {marquee && <rect className="ink-marquee" x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} />}
          {on && b && (
            <g className="ink-sel">
              <rect className="ink-sel-box" x={b.x} y={b.y} width={b.w} height={b.h} />
              {(['nw', 'ne', 'sw', 'se'] as Corner[]).map((c) => (
                <rect
                  key={c}
                  className={`ink-handle ${c}`}
                  data-corner={c}
                  x={(c.includes('w') ? b.x : b.x + b.w) - 5}
                  y={(c.includes('n') ? b.y : b.y + b.h) - 5}
                  width={10}
                  height={10}
                />
              ))}
            </g>
          )}
        </g>
      </svg>
      {on && b && !drag.current && (
        <div className="ink-sel-bar" style={{ top: box.top + Math.max(0, b.y - 44), left: cx + b.x + b.w / 2 }}>
          <span>
            {sel.length} stroke{sel.length === 1 ? '' : 's'}
          </span>
          <button className="tb" aria-label="Delete selection" title="Delete  ⌫" onClick={removeSelected}>
            <Trash2 size={15} aria-hidden />
          </button>
        </div>
      )}
    </>
  )
}
