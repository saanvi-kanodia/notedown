import { ChevronRight, Columns2, Download, FileCode2, FileText, GripHorizontal, House, MoreHorizontal, MoreVertical, Palette, PanelLeftClose, PanelLeftOpen, Pencil, Plus, LayoutDashboard, Search, Settings, SquareCheck, SquarePen, StickyNote, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { moveToTrash, newChild, newNotebook, newPage } from '../actions'
import { canHold, moveNode, renameNode, type TreeNode } from '../db'
import { setTheme, usePrefs, type Tree } from '../data'
import { go, openBeside, useRoute, useUI } from '../store'
import { backdropThumb, THEMES } from '../themes'
import { composeNote } from './Board'
import { exportPage } from '../export'
import { Logo } from './Logo'
import { Menu, NotebookColorDialog, type MenuItem } from './Popups'
import { Wordmark } from './Wordmark'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
const SEARCH_KEY = isMac ? '⌘K' : 'Ctrl+K'

function useSideMenus() {
  const prefs = usePrefs()
  const route = useRoute()
  const [themeMenu, setThemeMenu] = useState<HTMLElement | null>(null)
  const [newMenu, setNewMenu] = useState<HTMLElement | null>(null)

  const themeItems: (MenuItem | 'sep')[] = [
    ...THEMES.map((t) => ({
      label: t.name,
      checked: t.id === prefs.theme,
      icon: (
        <span
          className="theme-dot"
          aria-hidden
          style={
            t.backdrops[0]
              ? { backgroundImage: `url(${backdropThumb(t.backdrops[0].id)})` }
              : t.id === 'dark'
                ? { background: '#191919' }
                : undefined
          }
        />
      ),
      run: () => void setTheme(t.id),
    })),
    'sep',
    { label: 'More in Settings', icon: <Settings size={15} aria-hidden />, run: () => go('/settings') },
  ]

  const newItems: MenuItem[] = [
    { label: 'Page', icon: <FileText size={15} aria-hidden />, run: () => void newPage(route.name === 'page' ? route.id : undefined) },
    { label: 'Quick note', icon: <StickyNote size={15} aria-hidden />, run: () => composeNote('text') },
    { label: 'Checklist', icon: <SquareCheck size={15} aria-hidden />, run: () => composeNote('checklist') },
  ]

  return { themeMenu, setThemeMenu, newMenu, setNewMenu, themeItems, newItems }
}

export function Sidebar({ tree, mobile = false, onNavigate }: { tree: Tree | undefined; mobile?: boolean; onNavigate?: () => void }) {
  const route = useRoute()
  const setPalette = useUI((s) => s.setPalette)
  const { themeMenu, setThemeMenu, newMenu, setNewMenu, themeItems, newItems } = useSideMenus()
  const notebooks = tree?.kids(null) ?? []
  const nav = () => {
    useUI.getState().setHomeFolder(null)
    onNavigate?.()
  }
  return (
    <nav className={`side${mobile ? ' side-drawer' : ''}`} aria-label="Notebooks">
      <div className="side-body">
      <div className="side-top">
        {mobile ? (
          <>
            <Wordmark />
            <button className="tb" aria-label="Close menu" title="Close menu" onClick={onNavigate}>
              <X size={20} aria-hidden />
            </button>
          </>
        ) : (
          <>
            <div className="side-top-acts">
              <button
                className="tb"
                aria-label="Theme"
                title="Theme"
                aria-haspopup="menu"
                aria-expanded={!!themeMenu}
                onClick={(e) => setThemeMenu(themeMenu ? null : e.currentTarget)}
              >
                <Palette size={16} aria-hidden />
              </button>
              <button
                className="tb"
                aria-label="New"
                title="New"
                aria-haspopup="menu"
                aria-expanded={!!newMenu}
                onClick={(e) => setNewMenu(newMenu ? null : e.currentTarget)}
              >
                <SquarePen size={16} aria-hidden />
              </button>
            </div>
            <button className="tb" aria-label="Hide sidebar" title="Hide sidebar  ⌘\" onClick={() => useUI.getState().setSide(false)}>
              <PanelLeftClose size={16} aria-hidden />
            </button>
          </>
        )}
      </div>
      {!mobile && (
        <div className="side-controls">
          <button className="side-search" onClick={() => setPalette(true)}>
            <span>Search notes</span>
            <kbd>{SEARCH_KEY}</kbd>
          </button>
          {newMenu && <Menu anchor={newMenu} onClose={() => setNewMenu(null)} items={newItems} />}
          {themeMenu && <Menu anchor={themeMenu} onClose={() => setThemeMenu(null)} items={themeItems} />}
        </div>
      )}
      <a className="nav-link" href="#/" aria-current={route.name === 'home' ? 'page' : undefined} onClick={nav}>
        <House size={16} aria-hidden />
        Home
      </a>
      <a className="nav-link" href="#/notes" aria-current={route.name === 'notes' ? 'page' : undefined} onClick={onNavigate}>
        <LayoutDashboard size={16} aria-hidden />
        Quick notes
      </a>
      <div className="nav-label">
        Notebooks
        <button className="tb sm" aria-label="New notebook" title="New notebook" onClick={() => void newNotebook()}>
          <Plus size={15} aria-hidden />
        </button>
      </div>
      {tree && notebooks.length === 0 && <p className="side-empty">No notebooks yet.</p>}
      {tree && (
        <ul role="tree" aria-label="Notebooks" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {notebooks.map((n) => (
            <Branch key={n.id} node={n} tree={tree} depth={0} currentId={route.name === 'page' ? route.id : undefined} mobile={mobile} onNavigate={onNavigate} />
          ))}
        </ul>
      )}
      <div style={{ flex: 1, minHeight: 24 }} />
      <a className="nav-link" href="#/trash" aria-current={route.name === 'trash' ? 'page' : undefined} onClick={onNavigate}>
        <Trash2 size={16} aria-hidden />
        Trash
      </a>
      <a className="nav-link" href="#/settings" aria-current={route.name === 'settings' ? 'page' : undefined} onClick={onNavigate}>
        <Settings size={16} aria-hidden />
        Settings
      </a>
      {!mobile && (
        <div className="side-brand">
          <Wordmark />
        </div>
      )}
      </div>
    </nav>
  )
}

/** Slide-over navigation drawer on mobile. */
export function MobileDrawer({ tree }: { tree: Tree | undefined }) {
  const open = useUI((s) => s.drawerOpen)
  const close = () => useUI.getState().setDrawer(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return createPortal(
    <div
      className={`drawer-wrap${open ? ' open' : ''}`}
      aria-hidden={!open}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="drawer-panel" role="dialog" aria-modal="true" aria-label="Navigation">
        {open && <Sidebar tree={tree} mobile onNavigate={close} />}
      </div>
    </div>,
    document.body,
  )
}

/** The row being dragged in the sidebar. */
let dragging: TreeNode | null = null
type Drop = 'before' | 'after' | 'inside'

/** Where a dragged item would land on this row, if it may land there at all. */
function dropZone(node: TreeNode, tree: Tree, y: number): Drop | null {
  const d = dragging
  if (!d || d.id === node.id) return null
  for (let cur: TreeNode | undefined = node; cur; cur = cur.parentId ? tree.byId.get(cur.parentId) : undefined) if (cur.id === d.id) return null
  const parent = node.parentId ? (tree.byId.get(node.parentId) ?? null) : null
  const beside = canHold(parent, d.kind)
  const inside = canHold(node, d.kind)
  if (beside && inside) return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside'
  if (inside) return 'inside'
  if (beside) return y < 0.5 ? 'before' : 'after'
  return null
}

function placeBy(node: TreeNode, tree: Tree, drop: Drop, id: string) {
  if (drop === 'inside') {
    useUI.getState().toggle(node.id, true)
    return moveNode(id, node.id, null)
  }
  const sibs = tree.kids(node.parentId).filter((k) => k.id !== id)
  const i = sibs.findIndex((k) => k.id === node.id)
  return moveNode(id, node.parentId, drop === 'before' ? node.id : (sibs[i + 1]?.id ?? null))
}

function Branch({
  node,
  tree,
  depth,
  currentId,
  mobile = false,
  onNavigate,
}: {
  node: TreeNode
  tree: Tree
  depth: number
  currentId?: string
  mobile?: boolean
  onNavigate?: () => void
}) {
  const [drop, setDrop] = useState<Drop | null>(null)
  const expanded = useUI((s) => !!s.expanded[node.id])
  const toggle = useUI((s) => s.toggle)
  const renaming = useUI((s) => s.renaming === node.id)
  const setRenaming = useUI((s) => s.setRenaming)
  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null)
  const [recoloring, setRecoloring] = useState(false)
  const kids = tree.kids(node.id)
  const hasKids = kids.length > 0
  const route = useRoute()
  // In split view both open pages are marked.
  const isCurrent = node.id === currentId || (route.name === 'page' && route.split === node.id)
  const besideable = node.kind === 'page' && route.name === 'page' && route.id !== node.id && route.split !== node.id
  const rowRef = useRef<HTMLDivElement>(null)

  // Open the branches that lead to a page when you go to it. Only on arrival, so you can still fold them away.
  const opened = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!currentId || opened.current === currentId) return
    opened.current = currentId
    let cur = tree.byId.get(currentId)
    while (cur?.parentId) {
      if (cur.parentId === node.id) {
        if (!useUI.getState().expanded[node.id]) toggle(node.id, true)
        break
      }
      cur = tree.byId.get(cur.parentId)
    }
  }, [currentId, node.id, toggle, tree.byId])

  useEffect(() => {
    if (isCurrent) rowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [isCurrent])

  // ⌥-click opens the page beside the one you are reading.
  const open = (e?: { altKey: boolean }) => {
    if (!mobile && e?.altKey && besideable) openBeside(node.id)
    else if (node.kind === 'page') {
      go(`/page/${node.id}`)
      onNavigate?.()
    } else toggle(node.id)
  }

  const childLabel = node.kind === 'notebook' ? 'New section' : node.kind === 'section' ? 'New page' : 'New subpage'

  return (
    <li role="treeitem" aria-expanded={hasKids || node.kind !== 'page' ? expanded : undefined} aria-selected={isCurrent}>
      <div
        ref={rowRef}
        className={`row${drop ? ` drop-${drop}` : ''}`}
        style={{ '--depth': depth } as React.CSSProperties}
        draggable={!renaming}
        onDragStart={(e) => {
          dragging = node
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', node.title || 'Untitled')
        }}
        onDragEnd={() => {
          dragging = null
          setDrop(null)
        }}
        onDragOver={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const z = dropZone(node, tree, (e.clientY - r.top) / r.height)
          if (!z) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          if (z !== drop) setDrop(z)
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={(e) => {
          e.preventDefault()
          const d = dragging
          const z = drop
          setDrop(null)
          dragging = null
          if (d && z) void placeBy(node, tree, z, d.id)
        }}
        aria-current={isCurrent ? 'page' : undefined}
        tabIndex={0}
        onClick={(e) => open(e)}
        onDoubleClick={() => node.kind !== 'page' && setRenaming(node.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter') open(e)
          else if (e.key === 'ArrowRight') toggle(node.id, true)
          else if (e.key === 'ArrowLeft') toggle(node.id, false)
          else if (e.key === 'F2') setRenaming(node.id)
          else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            // ⌥↑ and ⌥↓ move the row among its neighbours.
            const sibs = tree.kids(node.parentId)
            const i = sibs.findIndex((k) => k.id === node.id)
            const j = e.key === 'ArrowUp' ? i - 1 : i + 1
            if (j >= 0 && j < sibs.length) void placeBy(sibs[j], tree, e.key === 'ArrowUp' ? 'before' : 'after', node.id)
          } else return
          e.preventDefault()
        }}
      >
        {!renaming && <GripHorizontal className="grip" size={12} aria-hidden />}
        {hasKids || node.kind !== 'page' ? (
          <button
            className="twisty"
            tabIndex={-1}
            aria-label={expanded ? 'Collapse' : 'Expand'}
            onClick={(e) => {
              e.stopPropagation()
              toggle(node.id)
            }}
          >
            <ChevronRight size={13} aria-hidden className={expanded ? 'open' : undefined} />
          </button>
        ) : (
          <span className="twisty-gap" />
        )}
        <span className="ico" aria-hidden>
          {node.kind === 'notebook' && <span className="swatch-nb" style={{ background: node.color }} />}
          {node.kind === 'section' && <span className="swatch-sec" style={{ color: node.color }} />}
          {node.kind === 'page' && <FileText size={15} />}
        </span>
        {renaming ? (
          <RenameInput node={node} onDone={() => setRenaming(null)} />
        ) : (
          <span className={`label${node.title ? '' : ' untitled'}`}>{node.title || 'Untitled'}</span>
        )}
        {!renaming && (
          <span className={`acts${menuAt ? ' open' : ''}`}>
            {!mobile && (
              <button
                className="tb sm"
                aria-label={childLabel}
                title={childLabel}
                onClick={(e) => {
                  e.stopPropagation()
                  void newChild(node)
                }}
              >
                <Plus size={14} aria-hidden />
              </button>
            )}
            <button
              className="tb sm"
              aria-label="More"
              aria-haspopup="menu"
              onClick={(e) => {
                e.stopPropagation()
                setMenuAt(menuAt ? null : e.currentTarget)
              }}
            >
              {mobile ? <MoreVertical size={15} aria-hidden /> : <MoreHorizontal size={14} aria-hidden />}
            </button>
          </span>
        )}
      </div>
      {menuAt && (
        <Menu
          anchor={menuAt}
          onClose={() => setMenuAt(null)}
          items={[
            {
              label: childLabel,
              icon: <Plus size={15} aria-hidden />,
              run: () => {
                void newChild(node)
                if (mobile && node.kind !== 'notebook') onNavigate?.()
              },
            },
            { label: 'Rename', icon: <Pencil size={15} aria-hidden />, run: () => setRenaming(node.id) },
            ...(node.kind === 'notebook'
              ? [{ label: 'Change colour', icon: <Palette size={15} aria-hidden />, run: () => setRecoloring(true) }]
              : []),
            ...(!mobile && besideable ? [{ label: 'Open in split view', icon: <Columns2 size={15} aria-hidden />, run: () => openBeside(node.id) }] : []),
            ...(node.kind === 'page'
              ? [
                  'sep' as const,
                  { heading: 'Download' },
                  { label: 'Download as PDF', icon: <Download size={15} aria-hidden />, run: () => void exportPage(node, 'pdf', undefined, tree.byId) },
                  { label: 'Download as Markdown', icon: <FileText size={15} aria-hidden />, run: () => void exportPage(node, 'markdown', undefined, tree.byId) },
                  { label: 'Download as HTML', icon: <FileCode2 size={15} aria-hidden />, run: () => void exportPage(node, 'html', undefined, tree.byId) },
                ]
              : []),
            'sep',
            { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => moveToTrash(node, currentId) },
          ]}
        />
      )}
      {recoloring && <NotebookColorDialog node={node} onClose={() => setRecoloring(false)} />}
      {expanded && !hasKids && node.kind !== 'page' && (
        <div className="row row-empty" style={{ '--depth': depth + 1 } as React.CSSProperties}>
          <span className="twisty-gap" />
          <span className="label untitled">{node.kind === 'notebook' ? 'No sections' : 'No pages'}</span>
          <button
            className="tb sm row-empty-add"
            onClick={() => {
              void newChild(node)
              if (mobile && node.kind !== 'notebook') onNavigate?.()
            }}
          >
            <Plus size={13} aria-hidden />
            {node.kind === 'notebook' ? 'Section' : 'Page'}
          </button>
        </div>
      )}
      {expanded && hasKids && (
        <ul role="group" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 }}>
          {kids.map((k) => (
            <Branch key={k.id} node={k} tree={tree} depth={depth + 1} currentId={currentId} mobile={mobile} onNavigate={onNavigate} />
          ))}
        </ul>
      )}
    </li>
  )
}

function RenameInput({ node, onDone }: { node: TreeNode; onDone: () => void }) {
  const [value, setValue] = useState(node.title)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const save = () => {
    const t = value.trim()
    if (t !== node.title) void renameNode(node.id, t || node.title)
    onDone()
  }
  return (
    <input
      ref={ref}
      value={value}
      aria-label="Name"
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') save()
        if (e.key === 'Escape') onDone()
      }}
    />
  )
}

/** The sidebar folded to a slim rail: the same places as icons, and each notebook as its colour. */
export function Rail({ tree }: { tree: Tree | undefined }) {
  const route = useRoute()
  const setPalette = useUI((s) => s.setPalette)
  const { themeMenu, setThemeMenu, newMenu, setNewMenu, themeItems, newItems } = useSideMenus()
  const notebooks = tree?.kids(null) ?? []
  const expand = (nbId?: string) => {
    if (nbId) useUI.getState().toggle(nbId, true)
    useUI.getState().setSide(true)
  }
  return (
    <nav className="side rail" aria-label="Notebooks">
      <div className="side-body">
      <div className="side-top">
        <a className="rail-logo" href="#/" aria-label="NoteDown, home" title="NoteDown">
          <Logo size={24} />
        </a>
        <button className="tb" aria-label="Show sidebar" title="Show sidebar  ⌘\" onClick={() => expand()}>
          <PanelLeftOpen size={17} aria-hidden />
        </button>
      </div>
      <button className="nav-link" aria-label="Search notes" title="Search notes  ⌘K" onClick={() => setPalette(true)}>
        <Search size={16} aria-hidden />
      </button>
      <button
        className="nav-link"
        aria-label="New"
        title="New"
        aria-haspopup="menu"
        aria-expanded={!!newMenu}
        onClick={(e) => setNewMenu(newMenu ? null : e.currentTarget)}
      >
        <SquarePen size={16} aria-hidden />
      </button>
      <button
        className="nav-link"
        aria-label="Theme"
        title="Theme"
        aria-haspopup="menu"
        aria-expanded={!!themeMenu}
        onClick={(e) => setThemeMenu(themeMenu ? null : e.currentTarget)}
      >
        <Palette size={16} aria-hidden />
      </button>
      {newMenu && <Menu anchor={newMenu} onClose={() => setNewMenu(null)} items={newItems} />}
      {themeMenu && <Menu anchor={themeMenu} onClose={() => setThemeMenu(null)} items={themeItems} />}
      <span className="rail-sep" aria-hidden />
      <a className="nav-link" href="#/" aria-label="Home" title="Home" aria-current={route.name === 'home' ? 'page' : undefined}>
        <House size={16} aria-hidden />
      </a>
      <a className="nav-link" href="#/notes" aria-label="Quick notes" title="Quick notes" aria-current={route.name === 'notes' ? 'page' : undefined}>
        <LayoutDashboard size={16} aria-hidden />
      </a>
      <span className="rail-sep" aria-hidden />
      {notebooks.map((nb) => (
        <button key={nb.id} className="nav-link" aria-label={nb.title || 'Untitled'} title={nb.title || 'Untitled'} onClick={() => expand(nb.id)}>
          <span className="swatch-nb" style={{ background: nb.color }} aria-hidden />
        </button>
      ))}
      <div style={{ flex: 1, minHeight: 24 }} />
      <a className="nav-link" href="#/trash" aria-label="Trash" title="Trash" aria-current={route.name === 'trash' ? 'page' : undefined}>
        <Trash2 size={16} aria-hidden />
      </a>
      <a className="nav-link" href="#/settings" aria-label="Settings" title="Settings" aria-current={route.name === 'settings' ? 'page' : undefined}>
        <Settings size={16} aria-hidden />
      </a>
      </div>
    </nav>
  )
}
