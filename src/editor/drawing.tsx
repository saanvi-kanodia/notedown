import { Node } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { getStroke } from 'perfect-freehand'
import { Eraser, Highlighter, MousePointer2, PenLine, Redo2, Trash2, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { useUI } from '../store'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    drawing: { insertDrawing: () => ReturnType }
  }
}

/* ---------- Data ---------- */

export type Tool = 'pen' | 'marker' | 'eraser' | 'select'
export const INKS = ['ink', 'red', 'orange', 'green', 'blue', 'purple'] as const
export type Ink = (typeof INKS)[number]

/** Points are in drawing units: the block is always 1000 units wide, so a drawing scales with the page. */
export interface Stroke {
  tool: 'pen' | 'marker'
  color: Ink
  size: number
  /** Flat list: x, y, pressure, x, y, pressure… */
  pts: number[]
}

const W = 1000
const MIN_H = 160
const MAX_H = 4000
export const SIZES: Record<'pen' | 'marker', number[]> = { pen: [3, 6, 11], marker: [16, 28, 44] }
const INK_NAME: Record<Ink, string> = { ink: 'Ink', red: 'Red', orange: 'Orange', green: 'Green', blue: 'Blue', purple: 'Purple' }
const inkVar = (c: Ink) => (c === 'ink' ? 'var(--ink)' : `var(--draw-${c})`)

/** The pen you picked stays picked across drawings and visits. */
interface Pen {
  tool: Tool
  color: Ink
  size: number
  set: (p: Partial<Pick<Pen, 'tool' | 'color' | 'size'>>) => void
}
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem('nd-pen') ?? '{}')
  } catch {
    return {}
  }
})()
export const usePen = create<Pen>((set, get) => ({
  tool: saved.tool ?? 'pen',
  color: saved.color ?? 'ink',
  size: saved.size ?? 1,
  set: (p) => {
    set(p)
    const { tool, color, size } = get()
    localStorage.setItem('nd-pen', JSON.stringify({ tool, color, size }))
  },
}))

/* ---------- Drawing a stroke ---------- */

function outline(s: Stroke, last = true) {
  const pts: number[][] = []
  for (let i = 0; i < s.pts.length; i += 3) pts.push([s.pts[i], s.pts[i + 1], s.pts[i + 2]])
  const real = pts.some((p) => p[2] !== 0.5)
  return getStroke(pts, {
    size: s.size,
    thinning: s.tool === 'pen' ? 0.55 : 0,
    smoothing: 0.5,
    streamline: s.tool === 'pen' ? 0.45 : 0.3,
    simulatePressure: s.tool === 'pen' && !real,
    start: { cap: true },
    end: { cap: true },
    last,
  })
}

function pathOf(points: number[][]) {
  if (points.length < 2) return ''
  const r = (n: number) => Math.round(n * 10) / 10
  let d = `M${r(points[0][0])},${r(points[0][1])} Q`
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]
    const [x1, y1] = points[(i + 1) % points.length]
    d += `${r(x0)},${r(y0)} ${r((x0 + x1) / 2)},${r((y0 + y1) / 2)} `
  }
  return d + 'Z'
}

export function StrokePath({ s, live, i }: { s: Stroke; live?: boolean; i?: number }) {
  return (
    <path
      d={pathOf(outline(s, !live))}
      fill={inkVar(s.color)}
      fillOpacity={s.tool === 'marker' ? 0.38 : 1}
      className={s.tool === 'marker' ? 'marker' : 'pen'}
      data-i={i}
    />
  )
}

/** Strokes as an SVG picture in the light theme's colours, for documents. */
export function strokesToSvg(strokes: Stroke[], box: { x: number; y: number; w: number; h: number }, scale: number) {
  const hex: Record<Ink, string> = { ink: '#37352f', red: '#d44c47', orange: '#d9730d', green: '#448361', blue: '#2383e2', purple: '#9065b0' }
  const paths = strokes.map((s) => `<path d="${pathOf(outline(s))}" fill="${hex[s.color] ?? hex.ink}" fill-opacity="${s.tool === 'marker' ? 0.38 : 1}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${box.w * scale}" height="${box.h * scale}" viewBox="${box.x} ${box.y} ${box.w} ${box.h}">${paths}</svg>`
}

/** True when the eraser at (x, y) touches the stroke. */
export function hits(s: Stroke, x: number, y: number, r: number) {
  const reach = r + s.size / 2
  for (let i = 0; i < s.pts.length; i += 3) {
    const dx = s.pts[i] - x
    const dy = s.pts[i + 1] - y
    if (dx * dx + dy * dy <= reach * reach) return true
  }
  return false
}

/* ---------- The block ---------- */

export const Drawing = Node.create({
  name: 'drawing',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      strokes: { default: [] as Stroke[] },
      height: { default: 420 },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-type="drawing"]',
        getAttrs: (el) => {
          try {
            const e = el as HTMLElement
            return { strokes: JSON.parse(e.dataset.strokes ?? '[]'), height: Number(e.dataset.height) || 420 }
          } catch {
            return { strokes: [], height: 420 }
          }
        },
      },
    ]
  },
  renderHTML({ node }) {
    return ['div', { 'data-type': 'drawing', 'data-strokes': JSON.stringify(node.attrs.strokes), 'data-height': node.attrs.height }]
  },
  renderText() {
    return ''
  },
  addCommands() {
    return {
      insertDrawing:
        () =>
        ({ chain }) =>
          chain().insertContent([{ type: this.name }, { type: 'paragraph' }]).run(),
    }
  },
  addNodeView() {
    // The block handles its own pointer and key events; the editor leaves them alone.
    return ReactNodeViewRenderer(DrawingView, { stopEvent: () => true })
  },
})

function DrawingView({ node, updateAttributes, deleteNode, selected }: ReactNodeViewProps) {
  const strokes = node.attrs.strokes as Stroke[]
  const height = node.attrs.height as number
  const pen = usePen()
  const svgRef = useRef<SVGSVGElement>(null)
  const [live, setLive] = useState<Stroke | null>(null)
  const [draftH, setDraftH] = useState<number | null>(null)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const past = useRef<Stroke[][]>([])
  const future = useRef<Stroke[][]>([])
  const lastWritten = useRef(strokes)
  const [, bump] = useState(0)
  const erasing = useRef<{ before: Stroke[]; now: Stroke[] } | null>(null)
  const [erased, setErased] = useState<Stroke[] | null>(null)

  // Undo here covers this drawing only. A change from elsewhere (⌘Z in the page) starts the history fresh.
  useEffect(() => {
    if (strokes !== lastWritten.current) {
      past.current = []
      future.current = []
      lastWritten.current = strokes
      bump((n) => n + 1)
    }
  }, [strokes])

  const commit = (next: Stroke[], grow?: number) => {
    past.current.push(strokes)
    if (past.current.length > 200) past.current.shift()
    future.current = []
    lastWritten.current = next
    updateAttributes(grow ? { strokes: next, height: grow } : { strokes: next })
    bump((n) => n + 1)
  }

  const undo = () => {
    const prev = past.current.pop()
    if (!prev) return
    future.current.push(strokes)
    lastWritten.current = prev
    updateAttributes({ strokes: prev })
    bump((n) => n + 1)
  }
  const redo = () => {
    const next = future.current.pop()
    if (!next) return
    past.current.push(strokes)
    lastWritten.current = next
    updateAttributes({ strokes: next })
    bump((n) => n + 1)
  }

  const toUnits = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect()
    const k = W / r.width
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }
  }

  const eraseAt = (x: number, y: number) => {
    const cur = erasing.current
    if (!cur) return
    const r = 10
    const keep = cur.now.filter((s) => !hits(s, x, y, r))
    if (keep.length !== cur.now.length) {
      cur.now = keep
      setErased(keep)
    }
  }

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 5) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y } = toUnits(e)
    // The eraser end of a stylus erases whatever tool is picked.
    if (pen.tool === 'eraser' || e.button === 5 || (e.buttons & 32) !== 0) {
      erasing.current = { before: strokes, now: strokes }
      setErased(strokes)
      eraseAt(x, y)
      return
    }
    const tool = pen.tool === 'marker' ? 'marker' : 'pen'
    const p = e.pointerType === 'pen' ? e.pressure : 0.5
    setLive({ tool, color: pen.color, size: SIZES[tool][pen.size], pts: [x, y, p] })
  }

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const { x, y } = toUnits(e)
    if (pen.tool === 'eraser') setCursor({ x, y })
    if (erasing.current) {
      for (const ev of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
        const u = toUnits(ev)
        eraseAt(u.x, u.y)
      }
      return
    }
    if (!live) return
    const add: number[] = []
    for (const ev of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
      const u = toUnits(ev)
      add.push(Math.round(u.x * 10) / 10, Math.round(u.y * 10) / 10, ev.pointerType === 'pen' ? Math.round(ev.pressure * 100) / 100 : 0.5)
    }
    setLive({ ...live, pts: [...live.pts, ...add] })
  }

  const onUp = () => {
    if (erasing.current) {
      const { before, now } = erasing.current
      erasing.current = null
      setErased(null)
      if (now.length !== before.length) commit(now)
      return
    }
    if (!live) return
    const s = live
    setLive(null)
    // Drawing near the bottom edge makes room below.
    let low = 0
    for (let i = 1; i < s.pts.length; i += 3) low = Math.max(low, s.pts[i])
    const grow = low > height - 60 ? Math.min(MAX_H, Math.ceil(low + 200)) : undefined
    commit([...strokes, s], grow)
  }

  // Drag the bottom edge to change the height; arrow keys do it too.
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const k = W / svgRef.current!.getBoundingClientRect().width
    const y0 = e.clientY
    const move = (ev: PointerEvent) => setDraftH(Math.round(Math.min(MAX_H, Math.max(MIN_H, height + (ev.clientY - y0) * k))))
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      const h = Math.round(Math.min(MAX_H, Math.max(MIN_H, height + (ev.clientY - y0) * k)))
      setDraftH(null)
      updateAttributes({ height: h })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  const shown = erased ?? strokes
  const h = draftH ?? height
  const canUndo = past.current.length > 0
  const canRedo = future.current.length > 0

  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    }
  }

  return (
    <NodeViewWrapper className={`drawing${selected ? ' selected' : ''}`} contentEditable={false} data-tool={pen.tool} onKeyDown={onKey}>
      <DrawTools
        className="dw-tools"
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        clearDisabled={strokes.length === 0}
        onClear={() =>
          useUI.getState().ask({
            title: 'Clear this drawing?',
            body: 'Every stroke in it goes. You can bring them back with Undo.',
            confirm: 'Clear',
            onConfirm: () => commit([]),
          })
        }
      >
        <button
          className="tb"
          aria-label="Remove drawing"
          title="Remove drawing"
          onClick={() =>
            strokes.length === 0
              ? deleteNode()
              : useUI.getState().ask({
                  title: 'Remove this drawing?',
                  body: 'The drawing and everything in it leave the page. ⌘Z in the page brings it back.',
                  confirm: 'Remove',
                  onConfirm: () => deleteNode(),
                })
          }
        >
          <X size={16} aria-hidden />
        </button>
      </DrawTools>
      <svg
        ref={svgRef}
        className="dw-canvas"
        viewBox={`0 0 ${W} ${h}`}
        role="img"
        aria-label={strokes.length ? `Drawing with ${strokes.length} stroke${strokes.length === 1 ? '' : 's'}` : 'Empty drawing'}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setCursor(null)}
      >
        {shown.map((s, i) => (
          <StrokePath key={i} s={s} />
        ))}
        {live && <StrokePath s={live} live />}
        {cursor && pen.tool === 'eraser' && <circle className="dw-eraser" cx={cursor.x} cy={cursor.y} r={10} />}
      </svg>
      {strokes.length === 0 && !live && <span className="dw-hint">Draw here</span>}
      <div
        className="dw-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Drawing height"
        aria-valuenow={h}
        aria-valuemin={MIN_H}
        aria-valuemax={MAX_H}
        tabIndex={0}
        title="Drag to change the height"
        onPointerDown={startResize}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          updateAttributes({ height: Math.min(MAX_H, Math.max(MIN_H, height + (e.key === 'ArrowDown' ? 60 : -60))) })
        }}
      />
    </NodeViewWrapper>
  )
}

/** Pen, marker, eraser, colours, sizes, undo and redo, then whatever the caller adds at the end. */
export function DrawTools({
  className,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClear,
  clearDisabled,
  clearLabel = 'Clear drawing',
  withSelect = false,
  children,
}: {
  className: string
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onClear: () => void
  clearDisabled: boolean
  clearLabel?: string
  withSelect?: boolean
  children?: ReactNode
}) {
  const pen = usePen()
  return (
    <div className={className} role="toolbar" aria-label="Drawing tools">
      {withSelect && (
        <button
          className="tb"
          aria-label="Select"
          title="Select: click or drag around ink to move, resize or delete it"
          aria-pressed={pen.tool === 'select'}
          onClick={() => pen.set({ tool: 'select' })}
        >
          <MousePointer2 size={16} aria-hidden />
        </button>
      )}
      <button className="tb" aria-label="Pen" title="Pen" aria-pressed={pen.tool === 'pen'} onClick={() => pen.set({ tool: 'pen' })}>
        <PenLine size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Marker" title="Marker" aria-pressed={pen.tool === 'marker'} onClick={() => pen.set({ tool: 'marker' })}>
        <Highlighter size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Eraser" title="Eraser: wipes whole strokes" aria-pressed={pen.tool === 'eraser'} onClick={() => pen.set({ tool: 'eraser' })}>
        <Eraser size={16} aria-hidden />
      </button>
      <span className="sep" aria-hidden />
      <span role="radiogroup" aria-label="Colour" className="dw-inks">
        {INKS.map((c) => (
          <button
            key={c}
            role="radio"
            aria-checked={pen.color === c}
            aria-label={INK_NAME[c]}
            title={INK_NAME[c]}
            className="dw-ink"
            style={{ color: inkVar(c) }}
            onClick={() => pen.set({ color: c, tool: pen.tool === 'eraser' || pen.tool === 'select' ? 'pen' : pen.tool })}
          >
            <i />
          </button>
        ))}
      </span>
      <span className="sep" aria-hidden />
      <span role="radiogroup" aria-label="Size" className="dw-sizes">
        {[0, 1, 2].map((i) => (
          <button
            key={i}
            role="radio"
            aria-checked={pen.size === i}
            aria-label={['Thin', 'Medium', 'Thick'][i]}
            title={['Thin', 'Medium', 'Thick'][i]}
            className="tb dw-size"
            onClick={() => pen.set({ size: i, tool: pen.tool === 'eraser' || pen.tool === 'select' ? 'pen' : pen.tool })}
          >
            <i style={{ width: 4 + i * 4, height: 4 + i * 4 }} />
          </button>
        ))}
      </span>
      <span className="sep" aria-hidden />
      <button className="tb" aria-label="Undo" title="Undo  ⌘Z" disabled={!canUndo} onClick={onUndo}>
        <Undo2 size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Redo" title="Redo  ⇧⌘Z" disabled={!canRedo} onClick={onRedo}>
        <Redo2 size={16} aria-hidden />
      </button>
      <span className="dw-spacer" />
      <button className="tb" aria-label={clearLabel} title={clearLabel} disabled={clearDisabled} onClick={onClear}>
        <Trash2 size={16} aria-hidden />
      </button>
      {children}
    </div>
  )
}
