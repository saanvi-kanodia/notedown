import MiniSearch from 'minisearch'
import { FilePlus2, FileText, FolderPlus, Palette as PaletteIcon, Search, Settings, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { newNotebook, newPage } from '../actions'
import { db, pathOf } from '../db'
import { setTheme, type Tree } from '../data'
import { go, useRoute, useUI } from '../store'
import { THEMES } from '../themes'

interface Hit {
  key: string
  group: 'Pages' | 'Commands'
  title: string
  sub?: string
  icon: ReactNode
  run: () => void
  terms?: string[]
}

interface IndexDoc {
  id: string
  title: string
  text: string
}

export function Palette({ tree }: { tree: Tree | undefined }) {
  const open = useUI((s) => s.paletteOpen)
  if (!open || !tree) return null
  return <PaletteDialog tree={tree} />
}

function PaletteDialog({ tree }: { tree: Tree }) {
  const close = () => useUI.getState().setPalette(false)
  const route = useRoute()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [docs, setDocs] = useState<IndexDoc[] | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef<Element | null>(document.activeElement)
  const inputRef = useRef<HTMLInputElement>(null)

  // Focus the search box, and give focus back to where it was on close.
  useEffect(() => {
    const prev = restoreFocus.current
    inputRef.current?.focus()
    return () => {
      if (prev instanceof HTMLElement) prev.focus()
    }
  }, [])

  // Index every page's title and text when the palette opens.
  useEffect(() => {
    let alive = true
    db.docs.toArray().then((rows) => {
      if (!alive) return
      const text = new Map(rows.map((r) => [r.id, r.text]))
      setDocs(
        tree.all
          .filter((n) => n.kind === 'page' && tree.visible(n))
          .map((n) => ({ id: n.id, title: n.title || 'Untitled', text: text.get(n.id) ?? '' })),
      )
    })
    return () => {
      alive = false
    }
  }, [tree])

  const index = useMemo(() => {
    if (!docs) return null
    const ms = new MiniSearch<IndexDoc>({
      fields: ['title', 'text'],
      storeFields: ['title'],
      searchOptions: { boost: { title: 3 }, prefix: true, fuzzy: 0.2, combineWith: 'AND' },
    })
    ms.addAll(docs)
    return ms
  }, [docs])

  const currentPage = route.name === 'page' ? route.id : undefined
  const commands: Hit[] = [
    { key: 'c-new', group: 'Commands', title: 'New page', icon: <FilePlus2 size={16} />, run: () => void newPage(currentPage) },
    { key: 'c-nb', group: 'Commands', title: 'New notebook', icon: <FolderPlus size={16} />, run: () => void newNotebook() },
    { key: 'c-theme', group: 'Commands', title: 'Change theme', icon: <PaletteIcon size={16} />, run: () => go('/settings') },
    ...THEMES.map((t) => ({
      key: `c-t-${t.id}`,
      group: 'Commands' as const,
      title: `Theme: ${t.name}`,
      icon: <PaletteIcon size={16} />,
      run: () => void setTheme(t.id),
    })),
    { key: 'c-trash', group: 'Commands', title: 'Open trash', icon: <Trash2 size={16} />, run: () => go('/trash') },
    { key: 'c-set', group: 'Commands', title: 'Settings', icon: <Settings size={16} />, run: () => go('/settings') },
  ]

  const where = (id: string) => {
    const n = tree.byId.get(id)
    return n ? pathOf(n, tree.byId).map((p) => p.title || 'Untitled').join(' / ') : ''
  }

  const hits: Hit[] = (() => {
    const query = q.trim()
    const pageHit = (id: string, title: string, terms?: string[]): Hit => ({
      key: id,
      group: 'Pages',
      title,
      sub: where(id),
      icon: <FileText size={16} />,
      run: () => go(`/page/${id}`),
      terms,
    })
    if (!query) {
      const recent = tree.all
        .filter((n) => n.kind === 'page' && tree.visible(n) && n.id !== currentPage)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 6)
        .map((n) => pageHit(n.id, n.title || 'Untitled'))
      return [...recent, ...commands.slice(0, 3)]
    }
    const pages = index ? index.search(query).slice(0, 20).map((r) => pageHit(r.id as string, r.title as string, r.terms)) : []
    const ql = query.toLowerCase()
    const cmds = commands.filter((c) => c.title.toLowerCase().includes(ql))
    return [...pages, ...cmds]
  })()

  useEffect(() => setSel(0), [q])
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const choose = (h: Hit | undefined) => {
    if (!h) return
    close()
    h.run()
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') setSel((i) => Math.min(hits.length - 1, i + 1))
    else if (e.key === 'ArrowUp') setSel((i) => Math.max(0, i - 1))
    else if (e.key === 'Enter') choose(hits[sel])
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
  }

  let lastGroup = ''
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search and commands">
        <div className="palette-input">
          <Search size={18} aria-hidden className="muted" />
          <input
            ref={inputRef}
            value={q}
            placeholder="Search pages or type a command"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={hits[sel] ? `ph-${hits[sel].key}` : undefined}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
          />
        </div>
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {hits.length === 0 && <div className="palette-empty">{index ? `Nothing matches “${q.trim()}”.` : 'Searching'}</div>}
          {hits.map((h, i) => {
            const head = h.group !== lastGroup ? (q.trim() || h.group === 'Commands' ? h.group : 'Recent') : null
            lastGroup = h.group
            return (
              <div key={h.key}>
                {head && <div className="palette-group">{head}</div>}
                <button
                  id={`ph-${h.key}`}
                  className="palette-item"
                  role="option"
                  aria-selected={i === sel}
                  tabIndex={-1}
                  onMouseMove={() => setSel(i)}
                  onClick={() => choose(h)}
                >
                  <span aria-hidden className="muted">
                    {h.icon}
                  </span>
                  <span className="pi-text">
                    <span className="pi-title">
                      <Highlight text={h.title} terms={h.terms ?? (q.trim() ? [q.trim()] : [])} />
                    </span>
                    {h.sub && <span className="pi-sub">{h.sub}</span>}
                  </span>
                </button>
              </div>
            )
          })}
        </div>
        <div className="palette-foot">
          <span>
            <span className="mono">↑↓</span> to move
          </span>
          <span>
            <span className="mono">↵</span> to open
          </span>
          <span>
            <span className="mono">esc</span> to close
          </span>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const clean = terms.filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!clean.length) return <>{text}</>
  const re = new RegExp(`(${clean.join('|')})`, 'ig')
  const parts = text.split(re)
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))}
    </>
  )
}
