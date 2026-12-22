import { useSyncExternalStore } from 'react'
import { create } from 'zustand'

/* ---------- Hash routes: #/page/<id>, #/notes, #/notes/archive, #/trash, #/settings, #/ ---------- */
export type Route =
  | { name: 'home' }
  | { name: 'page'; id: string }
  | { name: 'notes'; archive: boolean }
  | { name: 'trash' }
  | { name: 'settings' }

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/')
  if (parts[0] === 'page' && parts[1]) return { name: 'page', id: parts[1] }
  if (parts[0] === 'notes') return { name: 'notes', archive: parts[1] === 'archive' }
  if (parts[0] === 'trash') return { name: 'trash' }
  if (parts[0] === 'settings') return { name: 'settings' }
  return { name: 'home' }
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return parse(hash)
}

export function go(path: string) {
  window.location.hash = path
}

/* ---------- UI state ---------- */
export interface ConfirmRequest {
  title: string
  body: string
  confirm: string
  onConfirm: () => void | Promise<void>
}

export interface Toast {
  text: string
  action?: { label: string; run: () => void }
}

interface UI {
  paletteOpen: boolean
  setPalette: (open: boolean) => void
  expanded: Record<string, boolean>
  toggle: (id: string, open?: boolean) => void
  renaming: string | null
  setRenaming: (id: string | null) => void
  confirm: ConfirmRequest | null
  ask: (req: ConfirmRequest) => void
  closeConfirm: () => void
  toast: Toast | null
  showToast: (t: Toast | null) => void
  sideOpen: boolean
  setSide: (open: boolean) => void
  /** The centre panel fills the screen: no sidebar, no top bar. */
  full: boolean
  setFull: (on: boolean) => void
  /** How large a page reads, 0.5 to 2, kept on this device. */
  zoom: number
  setZoom: (z: number) => void
  /** The centre panel is tucked away so the background shows. */
  mini: boolean
  setMini: (on: boolean) => void
  /** The quick note open in the editor dialog. */
  openNote: string | null
  setOpenNote: (id: string | null) => void
  /** Asks the Quick notes board to open its composer, as text or as a checklist. */
  compose: 'text' | 'checklist' | null
  setCompose: (kind: 'text' | 'checklist' | null) => void
}

const savedExpanded = (() => {
  try {
    return JSON.parse(localStorage.getItem('nd-expanded') ?? '{}') as Record<string, boolean>
  } catch {
    return {}
  }
})()

let toastTimer: number | undefined

export const useUI = create<UI>((set, get) => ({
  paletteOpen: false,
  setPalette: (open) => set({ paletteOpen: open }),
  expanded: savedExpanded,
  toggle: (id, open) => {
    const expanded = { ...get().expanded, [id]: open ?? !get().expanded[id] }
    localStorage.setItem('nd-expanded', JSON.stringify(expanded))
    set({ expanded })
  },
  renaming: null,
  setRenaming: (id) => set({ renaming: id }),
  confirm: null,
  ask: (req) => set({ confirm: req }),
  closeConfirm: () => set({ confirm: null }),
  sideOpen: localStorage.getItem('nd-side') !== 'closed',
  setSide: (open) => {
    localStorage.setItem('nd-side', open ? 'open' : 'closed')
    set({ sideOpen: open })
  },
  full: false,
  setFull: (on) => set({ full: on }),
  zoom: Math.min(2, Math.max(0.5, Number(localStorage.getItem('nd-zoom')) || 1)),
  setZoom: (z) => {
    const v = Math.round(Math.min(2, Math.max(0.5, z)) * 100) / 100
    localStorage.setItem('nd-zoom', String(v))
    set({ zoom: v })
  },
  mini: false,
  setMini: (on) => set({ mini: on }),
  openNote: null,
  setOpenNote: (id) => set({ openNote: id }),
  compose: null,
  setCompose: (kind) => set({ compose: kind }),
  toast: null,
  showToast: (t) => {
    window.clearTimeout(toastTimer)
    set({ toast: t })
    if (t) toastTimer = window.setTimeout(() => set({ toast: null }), 6000)
  },
}))
