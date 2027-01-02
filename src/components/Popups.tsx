import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { useUI } from '../store'

export interface MenuItem {
  label: string
  icon?: ReactNode
  warn?: boolean
  /** Filled with colour so it stands out from the rest of the menu. */
  highlight?: boolean
  /** Set on items of a pick-one menu: true marks the current choice. */
  checked?: boolean
  /** Styles the label, e.g. a font shown in itself. */
  style?: CSSProperties
  run: () => void
}

/** A small grey title over a group of items. */
export interface MenuHeading {
  heading: string
}

/** A small menu placed under (or above) a button. Arrow keys move, Escape closes. */
export function Menu({ anchor, items, onClose }: { anchor: HTMLElement; items: (MenuItem | MenuHeading | 'sep')[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ top: -999, left: -999 })

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    const el = ref.current!
    const h = el.offsetHeight
    const w = el.offsetWidth
    const top = r.bottom + 4 + h > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4
    const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8)
    setPos({ top, left })
    el.querySelector('button')?.focus()
  }, [anchor])

  // pointerdown, not mousedown: a tap on blank space sends no mouse events on iPad and iPhone.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', down)
    return () => document.removeEventListener('pointerdown', down)
  }, [anchor, onClose])

  const onKey = (e: React.KeyboardEvent) => {
    const btns = [...ref.current!.querySelectorAll('button')]
    const i = btns.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') btns[(i + 1) % btns.length]?.focus()
    else if (e.key === 'ArrowUp') btns[(i - 1 + btns.length) % btns.length]?.focus()
    else if (e.key === 'Escape') {
      // Close only the menu, not a dialog it sits in.
      e.stopPropagation()
      onClose()
      anchor.focus()
    } else return
    e.preventDefault()
  }

  return createPortal(
    <div ref={ref} className="menu" role="menu" style={pos} onKeyDown={onKey}>
      {items.map((it, i) =>
        it === 'sep' ? (
          <hr key={i} />
        ) : 'heading' in it ? (
          <div key={i} className="menu-label" role="presentation">
            {it.heading}
          </div>
        ) : (
          <button
            key={i}
            role={it.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={it.checked}
            className={it.warn ? 'warn' : it.highlight ? 'highlight' : undefined}
            onClick={() => {
              onClose()
              it.run()
            }}
          >
            {it.icon}
            {it.style ? <span style={it.style}>{it.label}</span> : it.label}
            {it.checked && <Check size={15} aria-hidden className="menu-check" />}
          </button>
        ),
      )}
    </div>,
    document.body,
  )
}

export function ConfirmHost() {
  const req = useUI((s) => s.confirm)
  const close = useUI((s) => s.closeConfirm)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (req) cancelRef.current?.focus()
  }, [req])

  if (!req) return null
  return createPortal(
    <div
      className="overlay"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      onKeyDown={(e) => e.key === 'Escape' && close()}
    >
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body">
        <h2 id="confirm-title">{req.title}</h2>
        <p id="confirm-body">{req.body}</p>
        <div className="actions">
          <button ref={cancelRef} className="ghost" onClick={close}>
            Cancel
          </button>
          <button
            className="ink danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await req.onConfirm()
              } finally {
                setBusy(false)
                close()
              }
            }}
          >
            {req.confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function ToastHost() {
  const toast = useUI((s) => s.toast)
  const show = useUI((s) => s.showToast)
  if (!toast) return null
  return (
    <div className="toast" role="status">
      <span>{toast.text}</span>
      {toast.action && (
        <button
          onClick={() => {
            toast.action!.run()
            show(null)
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  )
}

/** A small panel placed under (or above) a button: closes on Escape or a click outside, and returns focus to the button. */
export function Popover({
  anchor,
  onClose,
  label,
  className,
  children,
}: {
  anchor: HTMLElement
  onClose: () => void
  label: string
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ top: -999, left: -999 })

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    const el = ref.current!
    const h = el.offsetHeight
    const w = el.offsetWidth
    const top = r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6
    const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8)
    setPos({ top, left })
    el.querySelector<HTMLElement>('input, button')?.focus()
  }, [anchor])

  // pointerdown, not mousedown: a tap on blank space sends no mouse events on iPad and iPhone.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', down)
    return () => document.removeEventListener('pointerdown', down)
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={ref}
      className={`popover${className ? ` ${className}` : ''}`}
      role="dialog"
      aria-label={label}
      style={pos}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
        anchor.focus()
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
