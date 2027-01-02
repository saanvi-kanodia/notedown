import { useEffect } from 'react'

/* ⌥← and ⌥→ move a card on Home and on the quick notes board. Cards carry data-move with their id. */

const idAt = (el: Element | null) => el?.closest?.('[data-move]')?.getAttribute('data-move') ?? null
const handleOf = (id: string | null) => (id ? document.querySelector<HTMLElement>(`[data-move="${CSS.escape(id)}"] :is(a.card, .qn-open)`) : null)

let turn = 0

/** Redrawing the cards in a new order can drop focus. Puts it back on the moved card, so the keys can be pressed again. */
export function keepFocusOn(id: string) {
  const mine = ++turn // A newer move takes over from an older one.
  const until = performance.now() + 600
  const step = () => {
    if (mine !== turn) return
    if (document.activeElement === document.body) handleOf(id)?.focus()
    if (performance.now() < until) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

/** Makes the keys act on the card under the pointer, not only on a card reached with Tab. */
export function useMoveKeys() {
  useEffect(() => {
    // The id, not the element: a card that changes column is built anew.
    let pointed: string | null = null
    let at = { x: 0, y: 0 }
    // Where the pointer was at the last move. Until it travels on, the keys stay with the moved card, not the one that slid under the pointer.
    let held: { x: number; y: number } | null = null
    const move = (e: PointerEvent) => {
      at = { x: e.clientX, y: e.clientY }
      if (held && Math.hypot(at.x - held.x, at.y - held.y) < 8) return
      held = null
      pointed = e.pointerType === 'mouse' ? idAt(e.target as Element) : null
    }
    const key = (e: KeyboardEvent) => {
      if (!e.isTrusted || !e.altKey || e.metaKey || e.ctrlKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      const t = e.target as HTMLElement
      if (t.isContentEditable || t.closest('input, textarea, select') || document.querySelector('.menu, .popover, .overlay, .palette')) return
      const el = handleOf(pointed) ?? handleOf(idAt(t))
      if (!el) return
      held = at
      if (el === t) return
      e.preventDefault()
      e.stopPropagation()
      el.focus()
      el.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, altKey: true, bubbles: true, cancelable: true }))
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('keydown', key, true)
    }
  }, [])
}
