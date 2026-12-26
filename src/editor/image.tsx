import { Image } from '@tiptap/extension-image'
import { NodeSelection } from '@tiptap/pm/state'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { AlignCenter, AlignLeft, AlignRight, RotateCcw, RotateCw, Scaling, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

type Corner = 'nw' | 'ne' | 'sw' | 'se'
type Drag =
  | { kind: 'move'; sx: number; sy: number; dx: number; dy: number }
  | { kind: 'size'; corner: Corner; sx: number; w0: number; w: number }
  | { kind: 'turn'; cx: number; cy: number; a0: number; r0: number; r: number }

const MIN_W = 48
const norm = (deg: number) => ((Math.round(deg) % 360) + 360) % 360

/**
 * A picture you can resize from its corners, turn from the handle above it, and drag anywhere on the page:
 * it drops between the lines nearest the pointer, at the left-right place you let go.
 * width is in page pixels, rotate in degrees, x is where it sits across the free space (0 left, 0.5 centre, 1 right).
 */
export const PageImage = Image.extend({
  draggable: false,
  addAttributes() {
    return {
      ...this.parent?.(),
      width: { default: null, parseHTML: (el) => Number(el.getAttribute('data-width')) || null, renderHTML: (a) => (a.width ? { 'data-width': a.width } : {}) },
      rotate: { default: 0, parseHTML: (el) => Number(el.getAttribute('data-rotate')) || 0, renderHTML: (a) => (a.rotate ? { 'data-rotate': a.rotate } : {}) },
      x: { default: 0, parseHTML: (el) => Number(el.getAttribute('data-x')) || 0, renderHTML: (a) => (a.x ? { 'data-x': a.x } : {}) },
    }
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView, { stopEvent: ({ event }) => !event.type.startsWith('drag') && !(event.type === 'keydown') })
  },
}).configure({ allowBase64: true })

function ImageView({ node, updateAttributes, selected, editor, getPos, deleteNode }: ReactNodeViewProps) {
  const { src, alt, width, rotate, x } = node.attrs as { src: string; alt: string | null; width: number | null; rotate: number; x: number }
  const wrap = useRef<HTMLDivElement>(null)
  const [ratio, setRatio] = useState(0.66)
  const [natural, setNatural] = useState(0)
  const [drag, setDrag] = useState<Drag | null>(null)
  // The zoom of the page this picture is on.
  const z = Number(getComputedStyle(wrap.current?.closest('.sheet') ?? document.documentElement).getPropertyValue('--zoom')) || 1
  // Lay out again when the column changes width.
  const [, relayout] = useState(0)
  useEffect(() => {
    const col = wrap.current?.parentElement
    if (!col) return
    const ro = new ResizeObserver(() => relayout((n) => n + 1))
    ro.observe(col)
    return () => ro.disconnect()
  }, [])

  const colW = () => wrap.current?.parentElement?.clientWidth ?? 680
  // The size it shows at: what it was set to, else its own width, never wider than the column.
  const baseW = Math.min(width ?? (natural || 680), colW())
  const w = drag?.kind === 'size' ? drag.w : baseW
  const r = drag?.kind === 'turn' ? drag.r : rotate
  const h = w * ratio
  // A turned picture takes the room of its turned outline, so it never sits on the text around it.
  const rad = (r * Math.PI) / 180
  const boxW = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))
  const boxH = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad))
  const free = Math.max(0, colW() - boxW)
  const left = free * Math.min(1, Math.max(0, x))

  const select = () => {
    const pos = getPos()
    if (typeof pos !== 'number') return
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)))
    editor.view.focus()
  }

  const start = (e: React.PointerEvent, d: Drag) => {
    if (!editor.isEditable || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    select()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    setDrag(d)
  }

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return
    if (drag.kind === 'move') setDrag({ ...drag, dx: (e.clientX - drag.sx) / z, dy: (e.clientY - drag.sy) / z })
    else if (drag.kind === 'size') {
      const grow = ((e.clientX - drag.sx) / z) * (drag.corner.includes('w') ? -1 : 1)
      setDrag({ ...drag, w: Math.round(Math.min(colW(), Math.max(MIN_W, drag.w0 + grow))) })
    } else {
      const a = (Math.atan2(e.clientY - drag.cy, e.clientX - drag.cx) * 180) / Math.PI
      let next = drag.r0 + (a - drag.a0)
      // Shift turns in 15° steps; near a right angle it settles on it.
      if (e.shiftKey) next = Math.round(next / 15) * 15
      else {
        const near = Math.round(next / 90) * 90
        if (Math.abs(next - near) < 4) next = near
      }
      setDrag({ ...drag, r: norm(next) })
    }
  }

  const onUp = (e: React.PointerEvent) => {
    if (!drag) return
    const d = drag
    setDrag(null)
    if (d.kind === 'size') updateAttributes({ width: d.w })
    else if (d.kind === 'turn') updateAttributes({ rotate: d.r })
    else if (Math.abs(d.dx) + Math.abs(d.dy) > 3) dropAt(e.clientX, e.clientY, d.dx)
  }

  /** Moves the picture between the blocks nearest the pointer, keeping where it was let go across the line. */
  const dropAt = (cx: number, cy: number, dx: number) => {
    const from = getPos()
    if (typeof from !== 'number') return
    const nx = free ? Math.min(1, Math.max(0, (left + dx) / free)) : x
    const view = editor.view
    // Look past the picture itself, which is under the pointer while it moves.
    const self = wrap.current
    if (self) self.style.pointerEvents = 'none'
    const hit = view.posAtCoords({ left: cx, top: cy })
    if (self) self.style.pointerEvents = ''
    let to = from
    if (hit) {
      const $p = view.state.doc.resolve(hit.pos)
      if ($p.depth === 0) to = hit.pos
      else {
        const blockStart = $p.before(1)
        const dom = view.nodeDOM(blockStart) as HTMLElement | null
        const rect = dom?.getBoundingClientRect?.()
        to = rect && cy > rect.top + rect.height / 2 ? $p.after(1) : blockStart
      }
    }
    const size = node.nodeSize
    if (to === from || to === from + size) {
      updateAttributes({ x: nx })
      return
    }
    const moved = node.type.create({ ...node.attrs, x: nx })
    const tr = view.state.tr.delete(from, from + size)
    const at = tr.mapping.map(to)
    tr.insert(at, moved)
    tr.setSelection(NodeSelection.create(tr.doc, at))
    view.dispatch(tr.scrollIntoView())
  }

  const turnBy = (deg: number) => updateAttributes({ rotate: norm(rotate + deg) })
  const setX = (v: number) => updateAttributes({ x: v })
  const moving = drag?.kind === 'move' ? drag : null
  const show = selected || !!drag

  return (
    <NodeViewWrapper
      ref={wrap}
      className={`pimg${show ? ' selected' : ''}${moving ? ' moving' : ''}`}
      contentEditable={false}
      style={{ height: boxH }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => setDrag(null)}
    >
      <div
        className="pimg-frame"
        style={{
          left: left + (boxW - w) / 2,
          top: (boxH - h) / 2,
          width: w,
          height: h,
          transform: `${moving ? `translate(${moving.dx}px, ${moving.dy}px) ` : ''}rotate(${r}deg)`,
        }}
      >
        <img
          src={src}
          alt={alt ?? ''}
          draggable={false}
          onLoad={(e) => {
            const i = e.currentTarget
            if (i.naturalWidth) {
              setRatio(i.naturalHeight / i.naturalWidth)
              setNatural(i.naturalWidth)
            }
          }}
          onPointerDown={(e) => start(e, { kind: 'move', sx: e.clientX, sy: e.clientY, dx: 0, dy: 0 })}
        />
        {show && editor.isEditable && (
          <>
            {(['nw', 'ne', 'sw', 'se'] as Corner[]).map((c) => (
              <span
                key={c}
                className={`pimg-handle ${c}`}
                aria-hidden
                onPointerDown={(e) => start(e, { kind: 'size', corner: c, sx: e.clientX, w0: w, w })}
              />
            ))}
            <span
              className="pimg-turn"
              title="Drag to turn; Shift for 15° steps"
              aria-hidden
              onPointerDown={(e) => {
                const b = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect()
                const cx = b.left + b.width / 2
                const cy = b.top + b.height / 2
                start(e, { kind: 'turn', cx, cy, a0: (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI, r0: rotate, r: rotate })
              }}
            >
              <RotateCw size={12} />
            </span>
            {drag && <span className="pimg-read">{drag.kind === 'turn' ? `${drag.r}°` : drag.kind === 'size' ? `${drag.w} px` : ''}</span>}
          </>
        )}
      </div>
      {selected && !drag && editor.isEditable && (
        <div className="pimg-bar" role="toolbar" aria-label="Image" style={{ top: Math.max(0, boxH - 48), left: Math.min(Math.max(0, left + boxW / 2 - 140), Math.max(0, colW() - 280)) }}>
          <button className="tb" aria-label="Left" title="Left" aria-pressed={x === 0} onClick={() => setX(0)}>
            <AlignLeft size={15} aria-hidden />
          </button>
          <button className="tb" aria-label="Centre" title="Centre" aria-pressed={x === 0.5} onClick={() => setX(0.5)}>
            <AlignCenter size={15} aria-hidden />
          </button>
          <button className="tb" aria-label="Right" title="Right" aria-pressed={x === 1} onClick={() => setX(1)}>
            <AlignRight size={15} aria-hidden />
          </button>
          <span className="sep" />
          <button className="tb" aria-label="Turn left" title="Turn left 90°" onClick={() => turnBy(-90)}>
            <RotateCcw size={15} aria-hidden />
          </button>
          <button className="tb" aria-label="Turn right" title="Turn right 90°" onClick={() => turnBy(90)}>
            <RotateCw size={15} aria-hidden />
          </button>
          <button className="tb" aria-label="Original size" title="Original size, no turn" disabled={!width && !rotate} onClick={() => updateAttributes({ width: null, rotate: 0 })}>
            <Scaling size={15} aria-hidden />
          </button>
          <span className="sep" />
          <button className="tb" aria-label="Delete image" title="Delete  ⌫" onClick={() => deleteNode()}>
            <Trash2 size={15} aria-hidden />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  )
}
