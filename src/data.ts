import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState } from 'react'
import { db, isHidden, setSetting, type TreeNode } from './db'
import { applyPageFont } from './fonts'
import { backdropUrl, themeById, type PageFont, type ThemeId } from './themes'

export interface Tree {
  all: TreeNode[]
  byId: Map<string, TreeNode>
  /** Children that are not in the trash, sorted. */
  kids: (parentId: string | null) => TreeNode[]
  visible: (n: TreeNode) => boolean
  trashed: TreeNode[]
}

export function useTree(): Tree | undefined {
  const all = useLiveQuery(() => db.nodes.toArray(), [])
  if (!all) return undefined
  const byId = new Map(all.map((n) => [n.id, n]))
  const byParent = new Map<string | null, TreeNode[]>()
  for (const n of all) {
    if (n.trashedAt) continue
    const list = byParent.get(n.parentId) ?? []
    list.push(n)
    byParent.set(n.parentId, list)
  }
  for (const list of byParent.values()) list.sort((a, b) => a.order - b.order)
  const trashed = all.filter((n) => n.trashedAt && !(n.parentId && isHidden(byId.get(n.parentId)!, byId)))
  trashed.sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0))
  return {
    all,
    byId,
    kids: (parentId) => byParent.get(parentId) ?? [],
    visible: (n) => !isHidden(n, byId),
    trashed,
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

const DEFAULT_PREFS: Prefs = { theme: 'forest', font: 'sans', backdrop: {}, customBackdrop: null, ready: false }

export function usePrefs(): Prefs {
  const rows = useLiveQuery(() => db.settings.where('key').anyOf('theme', 'font', 'backdrop').toArray(), [])
  const p = { ...DEFAULT_PREFS }
  for (const r of rows ?? []) (p as Record<string, unknown>)[r.key] = r.value
  if (!rows) p.theme = (localStorage.getItem('nd-theme') as ThemeId) ?? 'forest'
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

/** Active backdrop image URL (preset or custom uploaded photo), plus object-position. */
export function useActiveBackdrop(prefs: Prefs) {
  const b = currentBackdrop(prefs)
  const custom = useCustomBackdropUrl()
  if (!b) return null
  const src = b.id === 'custom' ? custom : backdropUrl(b.id)
  if (!src) return null
  return { src, position: 'position' in b ? b.position : undefined }
}

/** Samples the average colour of the active backdrop image (including custom uploads) so overlays dynamically harmonize with it. */
export function useBackdropTint(src: string | null) {
  const [tint, setTint] = useState<string | null>(null)
  useEffect(() => {
    if (!src) {
      document.documentElement.style.removeProperty('--photo-tint')
      return
    }
    let alive = true
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (!alive) return
      try {
        const c = document.createElement('canvas')
        c.width = 16
        c.height = 16
        const g = c.getContext('2d', { willReadFrequently: true })
        if (!g) return
        g.drawImage(img, 0, 0, 16, 16)
        const d = g.getImageData(0, 0, 16, 16).data
        let r = 0, gr = 0, b = 0, n = 0
        for (let i = 0; i < d.length; i += 4) {
          r += d[i]
          gr += d[i + 1]
          b += d[i + 2]
          n++
        }
        if (n) {
          // Deepen the sampled colour into a calm, legible overlay tint.
          const tr = Math.round((r / n) * 0.32)
          const tg = Math.round((gr / n) * 0.32)
          const tb = Math.round((b / n) * 0.32)
          const value = `${tr} ${tg} ${tb}`
          document.documentElement.style.setProperty('--photo-tint', value)
          setTint(value)
        }
      } catch {
        document.documentElement.style.removeProperty('--photo-tint')
      }
    }
    img.src = src
    return () => {
      alive = false
    }
  }, [src])
  return tint
}

export function useApplyPrefs(prefs: Prefs) {
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    // Wait for the saved choice, so a Google font put in place by index.html is not taken away for a moment.
    if (prefs.ready) applyPageFont(prefs.font)
    localStorage.setItem('nd-theme', prefs.theme)
    const meta = document.querySelector('meta[name="theme-color"]')
    meta?.setAttribute(
      'content',
      prefs.theme === 'dark' || prefs.theme === 'space' || prefs.theme === 'ocean'
        ? '#151618'
        : prefs.theme === 'forest'
          ? '#f3f5f2'
          : prefs.theme === 'mountain'
            ? '#f3f5f8'
            : '#ffffff',
    )
  }, [prefs.theme, prefs.font, prefs.ready])
}
