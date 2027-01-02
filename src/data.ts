import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo } from 'react'
import { archivedRoot, db, isHidden, ringsIn, setSetting, type TreeNode } from './db'
import { applyPageFont } from './fonts'
import { themeById, type PageFont, type ThemeId } from './themes'

export interface Tree {
  all: TreeNode[]
  byId: Map<string, TreeNode>
  /** Children that are not in the trash or archived themselves, sorted. */
  kids: (parentId: string | null) => TreeNode[]
  /** Neither in the trash nor in the archive. */
  visible: (n: TreeNode) => boolean
  trashed: TreeNode[]
  /** Archived items, newest first. One archived inside another shows with the outer one. */
  archived: TreeNode[]
}

export function useTree(): Tree | undefined {
  const rows = useLiveQuery(() => db.nodes.toArray(), [])
  const rings = useMemo(() => (rows ? ringsIn(rows) : []), [rows])
  // Mend a ring for good; until that is saved, the tree below is drawn without it.
  useEffect(() => {
    for (const { id, parentId } of rings) void db.nodes.update(id, { parentId })
  }, [rings])
  if (!rows) return undefined
  const mended = new Map(rings.map((m) => [m.id, m.parentId]))
  const all = mended.size ? rows.map((n) => (mended.has(n.id) ? { ...n, parentId: mended.get(n.id)! } : n)) : rows
  const byId = new Map(all.map((n) => [n.id, n]))
  const byParent = new Map<string | null, TreeNode[]>()
  for (const n of all) {
    if (n.trashedAt || n.archivedAt) continue
    const list = byParent.get(n.parentId) ?? []
    list.push(n)
    byParent.set(n.parentId, list)
  }
  for (const list of byParent.values()) list.sort((a, b) => a.order - b.order)
  const trashed = all.filter((n) => n.trashedAt && !(n.parentId && byId.has(n.parentId) && isHidden(byId.get(n.parentId)!, byId)))
  trashed.sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0))
  const archived = all.filter((n) => n.archivedAt && !isHidden(n, byId) && archivedRoot(n, byId) === n)
  archived.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
  return {
    all,
    byId,
    kids: (parentId) => byParent.get(parentId) ?? [],
    visible: (n) => !isHidden(n, byId) && !archivedRoot(n, byId),
    trashed,
    archived,
  }
}

export interface Prefs {
  theme: ThemeId
  font: PageFont
  backdrop: Record<string, string>
  customBackdrop: string | null
  /** False until the saved settings have been read. */
  ready: boolean
}

const DEFAULT_PREFS: Prefs = { theme: 'space', font: 'sans', backdrop: {}, customBackdrop: null, ready: false }

export function usePrefs(): Prefs {
  const rows = useLiveQuery(() => db.settings.where('key').anyOf('theme', 'font', 'backdrop').toArray(), [])
  const p = { ...DEFAULT_PREFS }
  for (const r of rows ?? []) (p as Record<string, unknown>)[r.key] = r.value
  if (!rows) p.theme = (localStorage.getItem('nd-theme') as ThemeId) ?? 'space'
  p.ready = !!rows
  return p
}

export async function setTheme(theme: ThemeId) {
  localStorage.setItem('nd-theme', theme)
  document.documentElement.dataset.theme = theme
  await setSetting('theme', theme)
}

export async function setBackdrop(theme: ThemeId, id: string, current: Record<string, string>) {
  await setSetting('backdrop', { ...current, [theme]: id })
}

/** Which backdrop a theme shows now: the user's pick, else the theme's first photo. */
export function currentBackdrop(prefs: Prefs) {
  const theme = themeById(prefs.theme)
  if (!theme.backdrops.length) return null
  const picked = prefs.backdrop[theme.id]
  if (picked === 'custom') return { id: 'custom', title: 'Your photo', credit: '' }
  return theme.backdrops.find((b) => b.id === picked) ?? theme.backdrops[0]
}

/** Object URL for the user's own backdrop photo, kept for the life of the blob. */
export function useCustomBackdropUrl() {
  const row = useLiveQuery(() => db.files.get('custom-backdrop'), [])
  const url = useMemo(() => (row ? URL.createObjectURL(row.blob) : null), [row])
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])
  return url
}

export function useApplyPrefs(prefs: Prefs) {
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    // Wait for the saved choice, so a Google font put in place by index.html is not taken away for a moment.
    if (prefs.ready) applyPageFont(prefs.font)
    localStorage.setItem('nd-theme', prefs.theme)
    const meta = document.querySelector('meta[name="theme-color"]')
    meta?.setAttribute('content', prefs.theme === 'dark' ? '#191919' : prefs.theme === 'space' || prefs.theme === 'ocean' ? '#000000' : '#ffffff')
  }, [prefs.theme, prefs.font, prefs.ready])
  // boot.js starts loading this photo on the next visit, before the app itself has loaded.
  const photo = currentBackdrop(prefs)?.id ?? ''
  useEffect(() => {
    if (prefs.ready) localStorage.setItem('nd-backdrop', photo === 'custom' ? '' : photo)
  }, [photo, prefs.ready])
}
