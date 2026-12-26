import { useMemo, useSyncExternalStore } from 'react'
import { create } from 'zustand'

/* ---------- Hash routes: #/page/<id>, #/notes, #/notes/archive, #/trash, #/settings, #/ ---------- */
export type Route =
  | { name: 'home' }
  | { name: 'page'; id: string; split?: string }
  | { name: 'notes'; archive: boolean }
  | { name: 'trash' }
  | { name: 'settings' }

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/')
  if (parts[0] === 'page' && parts[1]) return parts[2] && parts[2] !== parts[1] ? { name: 'page', id: parts[1], split: parts[2] } : { name: 'page', id: parts[1] }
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
  return useMemo(() => parse(hash), [hash])
}

const mobileQuery = () => window.matchMedia('(max-width: 860px)')
function subscribeMobile(cb: () => void) {
  const mq = mobileQuery()
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}

/** True on phone / narrow screens where the mobile layout is active. */
export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribeMobile,
    () => mobileQuery().matches,
    () => false,
  )
}

let scrollHidden = false
let lastScrollY = typeof window !== 'undefined' ? window.scrollY : 0
const scrollListeners = new Set<() => void>()
let scrollWired = false

function wireScrollHide() {
  if (scrollWired || typeof window === 'undefined') return
  scrollWired = true
  const notify = () => scrollListeners.forEach((fn) => fn())
  window.addEventListener(
    'scroll',
    () => {
      const y = Math.max(0, window.scrollY)
      const delta = y - lastScrollY
      lastScrollY = y
      let next = scrollHidden
      if (y <= 24) next = false
      else if (delta > 8) next = true
      else if (delta < -6) next = false
      if (next !== scrollHidden) {
        scrollHidden = next
        notify()
      }
    },
    { passive: true },
  )
  window.addEventListener('hashchange', () => {
    lastScrollY = Math.max(0, window.scrollY)
    if (scrollHidden) {
      scrollHidden = false
      notify()
    }
  })
}

function subscribeScrollHide(cb: () => void) {
  wireScrollHide()
  scrollListeners.add(cb)
  return () => {
    scrollListeners.delete(cb)
  }
}

/** True while scrolling down away from the top; resets when scrolling up or navigating. */
export function useScrollHide(enabled = true): boolean {
  const hidden = useSyncExternalStore(subscribeScrollHide, () => scrollHidden, () => false)
  return enabled && hidden
}

export function go(path: string) {
  window.location.hash = path
}

/* Split view: #/page/<left>/<right>. While two pages are open, opening another page (from the sidebar,
   search, a link) replaces the side you last worked in, and opening one that is already open keeps both.
   This runs before React reads the new address, so the single-page address never shows. */
let exact = false
/** Goes exactly where asked, even out of split view. */
export function goExact(path: string) {
  exact = true
  window.location.hash = path
}
let lastHash = window.location.hash
window.addEventListener('hashchange', () => {
  const prev = parse(lastHash)
  const next = parse(window.location.hash)
  if (!exact && prev.name === 'page' && prev.split && next.name === 'page' && !next.split) {
    const right = useUI.getState().activePage === prev.split
    const to =
      next.id === prev.id || next.id === prev.split
        ? `#/page/${prev.id}/${prev.split}`
        : right
          ? `#/page/${prev.id}/${next.id}`
          : `#/page/${next.id}/${prev.split}`
    history.replaceState(history.state, '', to)
    useUI.getState().setActivePage(next.id)
  }
  exact = false
  lastHash = window.location.hash
})

/** The pages open now: one, or two in split view. */
export function openPages(): string[] {
  const r = parse(window.location.hash)
  return r.name !== 'page' ? [] : r.split ? [r.id, r.split] : [r.id]
}

/** Opens a page beside the one that is open. */
export function openBeside(id: string) {
  const r = parse(window.location.hash)
  if (r.name !== 'page' || r.id === id) return goExact(`/page/${id}`)
  useUI.getState().setActivePage(id)
  goExact(`/page/${r.id}/${id}`)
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
  /** How large a page reads, 0.5 to 2, kept on this device. Each page keeps its own; new pages open at the last one used. */
  zoom: number
  zooms: Record<string, number>
  /** Zooms one page (the one you are working in, if none is named). Pages open beside it keep theirs. */
  setZoom: (z: number, page?: string | null) => void
  /** The centre panel is tucked away so the background shows. */
  mini: boolean
  setMini: (on: boolean) => void
  /** The quick note open in the editor dialog. */
  openNote: string | null
  setOpenNote: (id: string | null) => void
  /** Asks the Quick notes board to open its composer, as text or as a checklist. */
  compose: 'text' | 'checklist' | null
  setCompose: (kind: 'text' | 'checklist' | null) => void
  /** Pages show the background through frosted glass; off makes them solid. Kept on this device. */
  glass: boolean
  setGlass: (on: boolean) => void
  /** Frosted glass intensity (0–100) on themes with a background image. Kept on this device. */
  frost: number
  setFrost: (v: number) => void
  /** In split view, the page you last clicked or typed in. */
  activePage: string | null
  setActivePage: (id: string | null) => void
  /** Search opens to pick a page to show beside this one. */
  besideOpen: boolean
  setBeside: (open: boolean) => void
  /** Mobile navigation drawer. */
  drawerOpen: boolean
  setDrawer: (open: boolean) => void
  /** Mobile Home folder drilldown: null = recent/all pages, 'root' = notebooks list, or a notebook/section id. */
  homeFolder: string | null
  setHomeFolder: (id: string | null) => void
}

const savedExpanded = (() => {
  try {
    return JSON.parse(localStorage.getItem('nd-expanded') ?? '{}') as Record<string, boolean>
  } catch {
    return {}
  }
})()

const savedZooms = (() => {
  try {
    return JSON.parse(localStorage.getItem('nd-zooms') ?? '{}') as Record<string, number>
  } catch {
    return {}
  }
})()

/** A page's zoom. */
export const usePageZoom = (id: string | null | undefined) => useUI((s) => (id && s.zooms[id]) || s.zoom)

let toastTimer: number | undefined

export const useUI = create<UI>((set, get) => ({
  paletteOpen: false,
  setPalette: (open) => set(open ? { paletteOpen: true } : { paletteOpen: false, besideOpen: false }),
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
  zooms: savedZooms,
  setZoom: (z, page) => {
    const v = Math.round(Math.min(2, Math.max(0.5, z)) * 100) / 100
    const { zoom, zooms, activePage } = get()
    const id = page ?? activePage
    const next = { ...zooms }
    // The other open page holds the zoom it shows now.
    for (const p of openPages()) if (p !== id && next[p] === undefined) next[p] = zoom
    if (id) {
      delete next[id]
      next[id] = v
    }
    // Remember the most recent 300 pages.
    const keys = Object.keys(next)
    for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete next[k]
    localStorage.setItem('nd-zoom', String(v))
    localStorage.setItem('nd-zooms', JSON.stringify(next))
    set({ zoom: v, zooms: next })
  },
  mini: false,
  setMini: (on) => set({ mini: on }),
  openNote: null,
  setOpenNote: (id) => set({ openNote: id }),
  compose: null,
  setCompose: (kind) => set({ compose: kind }),
  glass: localStorage.getItem('nd-glass') !== 'off',
  setGlass: (on) => {
    localStorage.setItem('nd-glass', on ? 'on' : 'off')
    if (on) delete document.documentElement.dataset.glass
    else document.documentElement.dataset.glass = 'off'
    set({ glass: on })
  },
  frost: (() => {
    const raw = localStorage.getItem('nd-frost')
    if (raw === null) return 60
    const n = Number(raw)
    return Number.isNaN(n) ? 60 : Math.min(100, Math.max(0, Math.round(n)))
  })(),
  setFrost: (v) => {
    const clamped = Math.min(100, Math.max(0, Math.round(v)))
    localStorage.setItem('nd-frost', String(clamped))
    document.documentElement.style.setProperty('--frost', String(clamped / 100))
    if (!get().glass) {
      localStorage.setItem('nd-glass', 'on')
      delete document.documentElement.dataset.glass
      set({ frost: clamped, glass: true })
    } else {
      set({ frost: clamped })
    }
  },
  activePage: null,
  setActivePage: (id) => get().activePage !== id && set({ activePage: id }),
  besideOpen: false,
  setBeside: (open) => set({ besideOpen: open, paletteOpen: open }),
  drawerOpen: false,
  setDrawer: (open) => set({ drawerOpen: open }),
  homeFolder: null,
  setHomeFolder: (id) => set({ homeFolder: id }),
  toast: null,
  showToast: (t) => {
    window.clearTimeout(toastTimer)
    set({ toast: t })
    if (t) toastTimer = window.setTimeout(() => set({ toast: null }), 6000)
  },
}))
