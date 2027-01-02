import MiniSearch from 'minisearch'
import { Archive, ArrowLeft, Columns2, FilePlus2, FileUp, FileText, FolderPlus, Keyboard, Palette as PaletteIcon, Search, Settings, SquareCheck, StickyNote, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { newNotebook, newPage } from '../actions'
import { archivedRoot, db, isHidden, pathOf } from '../db'
import { setTheme, type Tree } from '../data'
import { pickWord } from '../later'
import { go, openBeside, useIsMobile, useRoute, useUI } from '../store'
import { THEMES } from '../themes'
import { composeNote } from './Board'

interface Hit {
  key: string
  group: 'Pages' | 'Quick notes' | 'Commands'
  title: string
  sub?: string
  icon: ReactNode
  run: () => void
  /** ⌥↵: open this page beside the one that is open. */
  beside?: () => void
  terms?: string[]
}

interface IndexDoc {
  id: string
  kind: 'page' | 'note'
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
  const mobile = useIsMobile()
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
    Promise.all([db.docs.toArray(), db.notes.toArray()]).then(([rows, notes]) => {
      if (!alive) return
      const text = new Map(rows.map((r) => [r.id, r.text]))
      setDocs([
        ...tree.all
          .filter((n) => n.kind === 'page' && !isHidden(n, tree.byId))
          .map((n) => ({ id: n.id, kind: 'page' as const, title: n.title || 'Untitled', text: text.get(n.id) ?? '' })),
        ...notes
          .filter((n) => !n.trashedAt)
          .map((n) => {
            const lines = n.items ? n.items.map((i) => i.text) : n.body.split('\n')
            const first = n.title.trim() || lines.find((l) => l.trim()) || 'Untitled note'
            return { id: n.id, kind: 'note' as const, title: first, text: [n.body, ...(n.items ?? []).map((i) => i.text), ...n.labels].join('\n') }
          }),
      ])
    })
    return () => {
      alive = false
    }
  }, [tree])

  const index = useMemo(() => {
    if (!docs) return null
    const ms = new MiniSearch<IndexDoc>({
      fields: ['title', 'text'],
      storeFields: ['title', 'kind'],
      searchOptions: { boost: { title: 3 }, prefix: true, fuzzy: 0.2, combineWith: 'AND' },
    })
    ms.addAll(docs)
    return ms
  }, [docs])

  const currentPage = route.name === 'page' ? route.id : undefined
  const openPages = route.name === 'page' ? [route.id, route.split] : []
  // Picking a page to show beside the open one: only pages, and not the one already open.
  const beside = useUI((s) => s.besideOpen) && !!currentPage
  useEffect(() => setQ(''), [beside])
  const commands: Hit[] = [
    ...(currentPage && route.name === 'page' && !route.split
      ? [{ key: 'c-split', group: 'Commands' as const, title: 'Open a page beside this one', icon: <Columns2 size={16} />, run: () => useUI.getState().setBeside(true) }]
      : []),
    { key: 'c-new', group: 'Commands', title: 'New page', icon: <FilePlus2 size={16} />, run: () => void newPage(currentPage) },
    { key: 'c-qn', group: 'Commands', title: 'New quick note', icon: <StickyNote size={16} />, run: () => composeNote('text') },
    { key: 'c-cl', group: 'Commands', title: 'New checklist', icon: <SquareCheck size={16} />, run: () => composeNote('checklist') },
    { key: 'c-nb', group: 'Commands', title: 'New notebook', icon: <FolderPlus size={16} />, run: () => void newNotebook() },
    { key: 'c-word', group: 'Commands', title: 'Import Word file', icon: <FileUp size={16} />, run: () => pickWord(currentPage) },
    { key: 'c-theme', group: 'Commands', title: 'Change theme', icon: <PaletteIcon size={16} />, run: () => go('/settings') },
    ...THEMES.map((t) => ({
      key: `c-t-${t.id}`,
      group: 'Commands' as const,
      title: `Theme: ${t.name}`,
      icon: <PaletteIcon size={16} />,
      run: () => void setTheme(t.id),
    })),
    { key: 'c-notes', group: 'Commands', title: 'Open quick notes', icon: <StickyNote size={16} />, run: () => go('/notes') },
    { key: 'c-arch', group: 'Commands', title: 'Open archive', icon: <Archive size={16} />, run: () => go('/notes/archive') },
    { key: 'c-trash', group: 'Commands', title: 'Open trash', icon: <Trash2 size={16} />, run: () => go('/trash') },
    { key: 'c-all', group: 'Commands', title: 'All commands and shortcuts', icon: <Keyboard size={16} />, run: () => go('/commands') },
    { key: 'c-set', group: 'Commands', title: 'Settings', icon: <Settings size={16} />, run: () => go('/settings') },
  ]

  const where = (id: string) => {
    const n = tree.byId.get(id)
    if (!n) return ''
    const path = pathOf(n, tree.byId).map((p) => p.title || 'Untitled')
    return (archivedRoot(n, tree.byId) ? ['Archive', ...path] : path).join(' / ')
  }

  const hits: Hit[] = (() => {
    const query = q.trim()
    const pageHit = (id: string, title: string, terms?: string[]): Hit => ({
      key: id,
      group: 'Pages',
      title,
      sub: where(id),
      icon: <FileText size={16} />,
      run: () => (beside ? openBeside(id) : go(`/page/${id}`)),
      beside: currentPage && !openPages.includes(id) ? () => openBeside(id) : undefined,
      terms,
    })
    if (!query) {
      const recent = tree.all
        .filter((n) => n.kind === 'page' && tree.visible(n) && !openPages.includes(n.id))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, beside ? 8 : 6)
        .map((n) => pageHit(n.id, n.title || 'Untitled'))
      return beside ? recent : [...recent, ...commands.slice(0, 3)]
    }
    const noteHit = (id: string, title: string, terms?: string[]): Hit => ({
      key: id,
      group: 'Quick notes',
      title,
      icon: <StickyNote size={16} />,
      run: () => {
        go('/notes')
        useUI.getState().setOpenNote(id)
      },
      terms,
    })
    const found = index ? index.search(query).slice(0, 24) : []
    const pages = [
      ...found.filter((r) => r.kind === 'page').map((r) => pageHit(r.id as string, r.title as string, r.terms)),
      ...found.filter((r) => r.kind === 'note').map((r) => noteHit(r.id as string, r.title as string, r.terms)),
    ]
    const ql = query.toLowerCase()
    if (beside) return pages.filter((h) => h.group === 'Pages' && !openPages.includes(h.key))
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
    else if (e.key === 'Enter' && e.altKey && hits[sel]?.beside) {
      close()
      hits[sel].beside!()
    } else if (e.key === 'Enter') choose(hits[sel])
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
  }

  let lastGroup = ''
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={beside ? 'Open a page beside this one' : 'Search and commands'}>
        <div className="palette-input">
          {mobile ? (
            <button className="tb" aria-label="Close search" onClick={close}>
              <ArrowLeft size={20} aria-hidden />
            </button>
          ) : (
            <Search size={18} aria-hidden className="muted" />
          )}
          <input
            ref={inputRef}
            value={q}
            placeholder={beside ? 'Pick a page to open beside this one' : mobile ? 'Search notes' : 'Search pages and notes, or type a command'}
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={hits[sel] ? `ph-${hits[sel].key}` : undefined}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
          />
          {mobile && q && (
            <button className="tb" aria-label="Clear search" onClick={() => setQ('')}>
              <X size={18} aria-hidden />
            </button>
          )}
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
            <kbd>↑↓</kbd> to move
          </span>
          <span>
            <kbd>↵</kbd> to open
          </span>
          {currentPage && !beside && (
            <span>
              <kbd>⌥↵</kbd> to open beside
            </span>
          )}
          <span>
            <kbd>esc</kbd> to close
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
