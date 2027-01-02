import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowDown, ArrowLeft, Check, ChevronDown, Download, FileText, Folder, FolderPlus, Keyboard, LayoutGrid, List, MoreVertical, Notebook, Pencil, Plus, RotateCcw, StickyNote, Trash2, Upload, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { exportBackup, importBackup } from '../backup'
import { keepFocusOn } from '../movekeys'
import { SyncSettings } from './SyncSettings'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { fontById, FONT_GROUPS, fontStack, GOOGLE_FONTS, loadPreviews } from '../fonts'
import { deleteForever, moveToTrash, newChild, newNotebook, newPage } from '../actions'
import { db, emptyTrash, pathOf, purgeNodes, renameNode, restoreNode, restoreNodes, setSetting, type TreeNode } from '../db'
import { currentBackdrop, setBackdrop, setTheme, useCustomBackdropUrl, usePrefs, type Tree } from '../data'
import { glimpse } from '../glimpse'
import { go, useIsMobile, useUI } from '../store'
import { backdropThumb, backdropUrl, isDarkTheme, THEMES, type PageFont, type Theme } from '../themes'
import { deleteNoteForever, restoreNote, useTrashedNotes } from '../notes'
import { archiveItem } from './Archived'
import { Menu } from './Popups'

const dateFmt = (t: number) =>
  new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

/** "Edited 12:21" today, "Edited yesterday", else "Edited 18 Dec". */
export function edited(t: number) {
  const d = new Date(t)
  const today = new Date()
  const yest = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return `Edited ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`
  if (d.toDateString() === yest.toDateString()) return 'Edited yesterday'
  return `Edited ${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}`
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The drawn covers of the Brand new theme, ordered so that neighbours look different. */
const COVERS = ['ball', 'umbrellas', 'path', 'pencil', 'sheets', 'pillars', 'bridge', 'plane', 'desks', 'people', 'steps', 'ladder']

/** Covers go to notebooks in the order they were made, so none repeats until all twelve are used and moving a notebook does not change its cover. */
function coversOf(tree: Tree) {
  const made = tree.all.filter((n) => n.kind === 'notebook').sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
  return new Map(made.map((n, i) => [n.id, COVERS[i % COVERS.length]]))
}

/** A notebook drawn as a spiral notebook: a grainy white cover (a drawn one on Brand new), with its colour kept to a small dot by the counts. */
function Book({ nb, sub, cover, menuOpen = false, onOpen, onMore }: { nb: TreeNode; sub: string; cover?: string; menuOpen?: boolean; onOpen: () => void; onMore: (anchor: HTMLElement) => void }) {
  const title = nb.title || 'Untitled'
  return (
    <div className={menuOpen ? 'book menu-open' : 'book'} style={{ '--cover': `url("/covers/brandnew-${cover ?? COVERS[0]}.webp")` } as CSSProperties}>
      <button className="book-open" onClick={onOpen}>
        <span className="book-title">{title}</span>
        <span className="book-sub">
          {nb.color && <span className="swatch-nb" style={{ background: nb.color }} aria-hidden />}
          <span className="book-count">{sub}</span>
        </span>
      </button>
      <button className="tb book-more" aria-label={`More options for ${title}`} title="More options" aria-haspopup="menu" aria-expanded={menuOpen} onClick={(e) => onMore(e.currentTarget)}>
        <MoreVertical size={18} aria-hidden />
      </button>
    </div>
  )
}

export function HomeView({ tree }: { tree: Tree }) {
  const mobile = useIsMobile()
  if (mobile) return <MobileHomeView tree={tree} />
  return <DesktopHomeView tree={tree} />
}

type HomeSort = 'updated' | 'title' | 'created'
const SORT_LABELS: Record<HomeSort, string> = {
  updated: 'Last edited',
  title: 'Name',
  created: 'Last created',
}

function MobileHomeView({ tree }: { tree: Tree }) {
  const homeFolder = useUI((s) => s.homeFolder)
  const setHomeFolder = useUI((s) => s.setHomeFolder)
  const [sort, setSort] = useState<HomeSort>(() => (localStorage.getItem('nd-home-sort') as HomeSort) || 'updated')
  const [layout, setLayout] = useState<'grid' | 'list'>(() => (localStorage.getItem('nd-home-layout') === 'list' ? 'list' : 'grid'))
  const [sortMenu, setSortMenu] = useState<HTMLElement | null>(null)
  const [cardMenu, setCardMenu] = useState<{ anchor: HTMLElement; node: TreeNode } | null>(null)
  const [renamingNode, setRenamingNode] = useState<TreeNode | null>(null)

  const pickSort = (next: HomeSort) => {
    setSort(next)
    localStorage.setItem('nd-home-sort', next)
  }
  const toggleLayout = () => {
    const next = layout === 'grid' ? 'list' : 'grid'
    setLayout(next)
    localStorage.setItem('nd-home-layout', next)
  }

  // Pages shown either across all notebooks or inside the selected folder/notebook/section.
  const folderNode = homeFolder && homeFolder !== 'root' ? tree.byId.get(homeFolder) : undefined
  const activeFolder = homeFolder === 'root' ? 'root' : folderNode && tree.visible(folderNode) ? folderNode : null

  const allPages = tree.all.filter((n) => n.kind === 'page' && tree.visible(n))
  const sortedPages = (list: TreeNode[]) =>
    [...list].sort((a, b) => {
      if (sort === 'title') return (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { sensitivity: 'base' })
      if (sort === 'created') return b.createdAt - a.createdAt
      return b.updatedAt - a.updatedAt
    })

  const visiblePages = activeFolder === null ? sortedPages(allPages) : activeFolder === 'root' ? [] : sortedPages(tree.kids(activeFolder.id).filter((k) => k.kind === 'page'))
  const ids = visiblePages.map((p) => p.id).join(',')
  const looks = useLiveQuery(
    async () => {
      const docs = layout === 'grid' && ids ? await db.docs.bulkGet(ids.split(',')) : []
      return new Map(docs.filter((d) => !!d).map((d) => [d!.id, glimpse(d!.content, tree.byId.get(d!.id)?.title ?? '')]))
    },
    [ids, layout],
  )

  const notebooks = tree.kids(null)
  const covers = coversOf(tree)
  const counts = (nb: TreeNode) => {
    let sections = 0
    let pages = 0
    const walk = (id: string) =>
      tree.kids(id).forEach((k) => {
        if (k.kind === 'section') sections++
        else pages++
        walk(k.id)
      })
    walk(nb.id)
    return `${plural(sections, 'section')}, ${plural(pages, 'page')}`
  }

  const goUp = () => {
    if (!activeFolder || activeFolder === 'root') setHomeFolder(null)
    else if (activeFolder.parentId) setHomeFolder(activeFolder.parentId)
    else setHomeFolder('root')
  }

  return (
    <div className="sheet home m-home">
      <div className="view m-home-view">
        {activeFolder ? (
          <div className="m-folder-head">
            <button className="tb" aria-label="Back" onClick={goUp}>
              <ArrowLeft size={20} aria-hidden />
            </button>
            <h1 className="m-folder-title">{activeFolder === 'root' ? 'Notebooks' : activeFolder.title || 'Untitled'}</h1>
            {activeFolder === 'root' ? (
              <button
                className="tb"
                aria-label="New notebook"
                onClick={() =>
                  void newNotebook().then(({ nb }) => {
                    useUI.getState().setRenaming(null)
                    setRenamingNode(nb)
                  })
                }
              >
                <FolderPlus size={20} aria-hidden />
              </button>
            ) : (
              <button
                className="tb"
                aria-label={activeFolder.kind === 'notebook' ? 'New section' : 'New page'}
                onClick={() =>
                  void newChild(activeFolder).then((child) => {
                    if (child.kind === 'section') {
                      useUI.getState().setRenaming(null)
                      setRenamingNode(child)
                    }
                  })
                }
              >
                <Plus size={20} aria-hidden />
              </button>
            )}
          </div>
        ) : (
          <div className="m-sort-row">
            <button
              className="m-sort-btn"
              aria-haspopup="menu"
              aria-expanded={!!sortMenu}
              onClick={(e) => setSortMenu(sortMenu ? null : e.currentTarget)}
            >
              <span>{SORT_LABELS[sort]}</span>
              <ArrowDown size={15} aria-hidden />
            </button>
            {sortMenu && (
              <Menu
                anchor={sortMenu}
                onClose={() => setSortMenu(null)}
                items={(['updated', 'title', 'created'] as HomeSort[]).map((k) => ({
                  label: SORT_LABELS[k],
                  checked: sort === k,
                  run: () => pickSort(k),
                }))}
              />
            )}
            <button
              className="tb"
              aria-label={layout === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
              title={layout === 'grid' ? 'List view' : 'Grid view'}
              onClick={toggleLayout}
            >
              {layout === 'grid' ? <List size={20} aria-hidden /> : <LayoutGrid size={20} aria-hidden />}
            </button>
          </div>
        )}

        {activeFolder === 'root' && (
          notebooks.length === 0 ? (
            <p className="empty m-empty">No notebooks yet.</p>
          ) : (
            <div className="books">
              {notebooks.map((nb) => (
                <Book key={nb.id} nb={nb} sub={counts(nb)} cover={covers.get(nb.id)} onOpen={() => setHomeFolder(nb.id)} onMore={(anchor) => setCardMenu({ anchor, node: nb })} />
              ))}
            </div>
          )
        )}

        {activeFolder && activeFolder !== 'root' && activeFolder.kind === 'notebook' && (
          (() => {
            const sections = tree.kids(activeFolder.id).filter((k) => k.kind === 'section')
            if (sections.length === 0) return <p className="empty m-empty">No sections yet. Tap + to add one.</p>
            return (
              <div className="m-folder-list">
                {sections.map((sec) => {
                  const secPages = tree.kids(sec.id).filter((k) => k.kind === 'page')
                  return (
                    <div key={sec.id} className="m-folder-row">
                      <button className="m-folder-main" onClick={() => setHomeFolder(sec.id)}>
                        <Folder size={20} style={{ color: sec.color ?? 'var(--muted)' }} aria-hidden />
                        <span className="m-folder-text">
                          <span className="m-folder-name">{sec.title || 'Untitled'}</span>
                          <span className="m-folder-sub">{plural(secPages.length, 'page')}</span>
                        </span>
                      </button>
                      <button
                        className="tb"
                        aria-label={`More options for ${sec.title || 'Untitled'}`}
                        onClick={(e) => setCardMenu({ anchor: e.currentTarget, node: sec })}
                      >
                        <MoreVertical size={18} aria-hidden />
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })()
        )}

        {(activeFolder === null || (activeFolder !== 'root' && activeFolder.kind === 'section')) && (
          visiblePages.length === 0 ? (
            <p className="empty m-empty">No pages yet. Tap + to start writing.</p>
          ) : layout === 'grid' ? (
            <div className="m-doc-grid">
              {visiblePages.map((n) => {
                const path = pathOf(n, tree.byId)
                const nb = path[0]
                const look = looks?.get(n.id)
                return (
                  <div key={n.id} className="m-doc-card">
                    <a className="m-doc-open" href={`#/page/${n.id}`}>
                      {look?.image && (
                        <img key={look.image} className="m-doc-pic" src={look.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.hidden = true)} />
                      )}
                      <span className="m-doc-title">{n.title || 'Untitled'}</span>
                      {looks && <span className="m-doc-text">{look?.text || (look?.image ? '' : 'Empty page')}</span>}
                      <span className="m-doc-foot">
                        <FileText size={14} style={{ color: nb?.color }} aria-hidden />
                        {edited(n.updatedAt).replace(/^Edited /, '').replace(/^y/, 'Y')}
                      </span>
                    </a>
                    <button
                      className="m-doc-more"
                      aria-label={`More options for ${n.title || 'Untitled'}`}
                      onClick={(e) => setCardMenu({ anchor: e.currentTarget, node: n })}
                    >
                      <MoreVertical size={18} aria-hidden />
                    </button>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="m-doc-list">
              {visiblePages.map((n) => {
                const path = pathOf(n, tree.byId)
                const nb = path[0]
                return (
                  <div key={n.id} className="m-doc-row">
                    <a className="m-doc-row-main" href={`#/page/${n.id}`}>
                      <span className="m-doc-ico" style={{ color: nb?.color }} aria-hidden>
                        <FileText size={18} />
                      </span>
                      <span className="m-doc-row-text">
                        <span className="m-doc-row-title">{n.title || 'Untitled'}</span>
                        <span className="m-doc-row-sub">
                          {path.map((p) => p.title || 'Untitled').join(' / ')} · {edited(n.updatedAt)}
                        </span>
                      </span>
                    </a>
                    <button
                      className="tb"
                      aria-label={`More options for ${n.title || 'Untitled'}`}
                      onClick={(e) => setCardMenu({ anchor: e.currentTarget, node: n })}
                    >
                      <MoreVertical size={18} aria-hidden />
                    </button>
                  </div>
                )
              })}
            </div>
          )
        )}
      </div>

      {cardMenu && (
        <Menu
          anchor={cardMenu.anchor}
          onClose={() => setCardMenu(null)}
          items={[
            ...(cardMenu.node.kind === 'page'
              ? [{ label: 'Open', icon: <FileText size={15} aria-hidden />, run: () => go(`/page/${cardMenu.node.id}`) }]
              : []),
            { label: 'Rename', icon: <Pencil size={15} aria-hidden />, run: () => setRenamingNode(cardMenu.node) },
            archiveItem(cardMenu.node, tree),
            'sep',
            { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => moveToTrash(cardMenu.node) },
          ]}
        />
      )}
      {renamingNode && <RenameDialog node={renamingNode} onClose={() => setRenamingNode(null)} />}
    </div>
  )
}

function RenameDialog({ node, onClose }: { node: TreeNode; onClose: () => void }) {
  const [value, setValue] = useState(node.title)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])
  const save = () => {
    const t = value.trim()
    if (t && t !== node.title) void renameNode(node.id, t)
    onClose()
  }
  return createPortal(
    <div
      className="overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="rename-title">
        <h2 id="rename-title">Rename {node.kind}</h2>
        <input
          ref={inputRef}
          className="m-rename-input"
          value={value}
          placeholder="Untitled"
          aria-label="Name"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
        />
        <div className="actions">
          <button className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="ink" onClick={save}>
            Save
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function DesktopHomeView({ tree }: { tree: Tree }) {
  // Pages show newest first, unless you have arranged them: then yours come first, in your order.
  const order = useLiveQuery(() => db.settings.get('homeOrder').then((r) => (r?.value as string[] | undefined) ?? null), [])
  const pages = tree.all.filter((n) => n.kind === 'page' && tree.visible(n)).sort((a, b) => b.updatedAt - a.updatedAt)
  const placed = (order ?? []).map((id) => pages.find((p) => p.id === id)).filter((p): p is TreeNode => !!p)
  const recent = [...placed, ...pages.filter((p) => !placed.includes(p))].slice(0, 9)
  const [cardMenu, setCardMenu] = useState<{ anchor: HTMLElement; node: TreeNode } | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<{ id: string; side: 'before' | 'after' } | null>(null)
  const arrange = (id: string, target: string, side: 'before' | 'after') => {
    if (id === target) return
    const ids = recent.map((n) => n.id).filter((x) => x !== id)
    const i = ids.indexOf(target)
    ids.splice(side === 'before' ? i : i + 1, 0, id)
    void setSetting('homeOrder', ids)
  }
  const ids = recent.map((n) => n.id).join(',')
  const texts = useLiveQuery(
    async () => {
      const docs = await db.docs.bulkGet(ids ? ids.split(',') : [])
      return new Map(docs.filter((d) => !!d).map((d) => [d!.id, d!.text.slice(0, 220)]))
    },
    [ids],
  )
  const notebooks = tree.kids(null)
  const covers = coversOf(tree)
  const counts = (nb: TreeNode) => {
    let sections = 0
    let pages = 0
    const walk = (id: string) =>
      tree.kids(id).forEach((k) => {
        if (k.kind === 'section') sections++
        else pages++
        walk(k.id)
      })
    walk(nb.id)
    return `${plural(sections, 'section')}, ${plural(pages, 'page')}`
  }

  // Brand new shows no photo behind the app, so the picture chosen in Settings is the banner here. Its first one has a wide version in the styles.
  const prefs = usePrefs()
  const customUrl = useCustomBackdropUrl()
  const backdrop = prefs.theme === 'brandnew' ? currentBackdrop(prefs) : null
  const banner = !backdrop || backdrop.id === 'brandnew-pencil' ? null : backdrop.id === 'custom' ? customUrl : backdropUrl(backdrop.id)

  return (
    <div className="sheet home">
      <div className="view">
        <div className="view-head" style={banner ? ({ '--banner': `url("${banner}")` } as CSSProperties) : undefined}>
          <h1>Home</h1>
          <button className="ghost" onClick={() => void newPage()}>
            <Plus size={16} aria-hidden />
            New page
          </button>
        </div>
        <div className="h2-row">
          <h2>{order ? 'Pages' : 'Recent pages'}</h2>
          {order && (
            <button className="text-btn" onClick={() => void db.settings.delete('homeOrder')}>
              Sort by recent
            </button>
          )}
        </div>
        {recent.length === 0 ? (
          <p className="empty">No pages yet. Make one with New page.</p>
        ) : (
          <div className="cards">
            {recent.map((n) => {
              const path = pathOf(n, tree.byId)
              const nb = path[0]
              return (
                <div key={n.id} data-move={n.id} className={cardMenu?.node.id === n.id ? 'card-wrap menu-open' : 'card-wrap'}>
                  <a
                    className={`card${drag === n.id ? ' dragging' : ''}${dropAt?.id === n.id ? ` drop-${dropAt.side}` : ''}`}
                    href={`#/page/${n.id}`}
                    title="Drag to rearrange; ⌥← ⌥→ with the keyboard"
                    onDragStart={(e) => {
                      setDrag(n.id)
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragEnd={() => {
                      setDrag(null)
                      setDropAt(null)
                    }}
                    onDragOver={(e) => {
                      if (!drag || drag === n.id) return
                      e.preventDefault()
                      const r = e.currentTarget.getBoundingClientRect()
                      const side = e.clientX < r.left + r.width / 2 ? 'before' : 'after'
                      if (dropAt?.id !== n.id || dropAt.side !== side) setDropAt({ id: n.id, side })
                    }}
                    onDragLeave={() => setDropAt(null)}
                    onDrop={(e) => {
                      e.preventDefault()
                      if (drag && dropAt) arrange(drag, dropAt.id, dropAt.side)
                      setDrag(null)
                      setDropAt(null)
                    }}
                    onKeyDown={(e) => {
                      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                      e.preventDefault()
                      const i = recent.indexOf(n)
                      const j = e.key === 'ArrowLeft' ? i - 1 : i + 1
                      if (j < 0 || j >= recent.length) return
                      arrange(n.id, recent[j].id, e.key === 'ArrowLeft' ? 'before' : 'after')
                      keepFocusOn(n.id)
                    }}
                  >
                    <span className="card-meta">
                      {nb && <span className="swatch-nb" style={{ background: nb.color }} />}
                      <span className="card-path">{path.map((p) => p.title || 'Untitled').join(' / ')}</span>
                    </span>
                    <span className="card-title">{n.title || 'Untitled'}</span>
                    <span className="card-snip">{texts?.get(n.id) || 'Empty page'}</span>
                    <span className="card-meta card-foot">{edited(n.updatedAt)}</span>
                  </a>
                  <button
                    className="tb card-more"
                    aria-label={`More options for ${n.title || 'Untitled'}`}
                    title="More options"
                    aria-haspopup="menu"
                    aria-expanded={cardMenu?.node.id === n.id}
                    onClick={(e) => setCardMenu(cardMenu ? null : { anchor: e.currentTarget, node: n })}
                  >
                    <MoreVertical size={18} aria-hidden />
                  </button>
                </div>
              )
            })}
          </div>
        )}
        {notebooks.length > 0 && (
          <>
              <h2>Notebooks</h2>
              <div className="books">
                {notebooks.map((nb) => (
                <Book
                  key={nb.id}
                  nb={nb}
                  sub={counts(nb)}
                  cover={covers.get(nb.id)}
                  menuOpen={cardMenu?.node.id === nb.id}
                  onOpen={() => openNotebook(nb, tree)}
                  onMore={(anchor) => setCardMenu(cardMenu ? null : { anchor, node: nb })}
                />
                ))}
              </div>
          </>
        )}
      </div>
      {cardMenu && (
        <Menu
          anchor={cardMenu.anchor}
          onClose={() => setCardMenu(null)}
          items={[
            archiveItem(cardMenu.node, tree),
            { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => moveToTrash(cardMenu.node) },
          ]}
        />
      )}
    </div>
  )
}

/** Open a notebook from Home: its newest page if it has one, else expand it in the sidebar. */
function openNotebook(nb: TreeNode, tree: Tree) {
  const pages: TreeNode[] = []
  const walk = (id: string) =>
    tree.kids(id).forEach((k) => {
      if (k.kind === 'page') pages.push(k)
      walk(k.id)
    })
  walk(nb.id)
  const newest = pages.sort((a, b) => b.updatedAt - a.updatedAt)[0]
  if (newest) location.hash = `#/page/${newest.id}`
  else useUI.getState().toggle(nb.id, true)
}

export const kindIcon = (n: TreeNode) =>
  n.kind === 'notebook' ? <Notebook size={17} aria-hidden /> : n.kind === 'section' ? <Folder size={17} aria-hidden /> : <FileText size={17} aria-hidden />

export function TrashView({ tree }: { tree: Tree }) {
  const ask = useUI((s) => s.ask)
  const mobile = useIsMobile()
  const notes = useTrashedNotes() ?? []
  const total = tree.trashed.length + notes.length
  const showToast = useUI((s) => s.showToast)

  // Ticked items. Ids of items that have since left the trash are ignored.
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const pickedNotes = notes.filter((n) => ticked.has(n.id))
  const pickedNodes = tree.trashed.filter((n) => ticked.has(n.id))
  const picked = pickedNotes.length + pickedNodes.length
  const all = picked === total
  const tick = (id: string) =>
    setTicked((old) => {
      const next = new Set(old)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const count = plural(picked, 'item')

  const restorePicked = async () => {
    await db.transaction('rw', db.notes, async () => void (await Promise.all(pickedNotes.map((n) => restoreNote(n.id)))))
    await restoreNodes(pickedNodes.map((n) => n.id))
    setTicked(new Set())
    showToast({ text: `${count} restored` })
  }
  const deletePicked = () =>
    ask({
      title: `Delete ${count} forever?`,
      body: `The ${picked === 1 ? 'item you ticked' : `${picked} items you ticked`} and everything in ${picked === 1 ? 'it' : 'them'} will be deleted. This cannot be undone.`,
      confirm: 'Delete forever',
      onConfirm: async () => {
        await db.notes.bulkDelete(pickedNotes.map((n) => n.id))
        await purgeNodes(pickedNodes.map((n) => n.id))
        setTicked(new Set())
        showToast({ text: `${count} deleted` })
      },
    })
  return (
    <div className="sheet">
      <div className="view">
        <div className="view-head">
          <h1>Trash</h1>
          {total > 0 && (
            <button
              className="ghost"
              onClick={() =>
                ask({
                  title: 'Empty the trash?',
                  body: `${total} item${total === 1 ? '' : 's'} and everything in them will be deleted. This cannot be undone.`,
                  confirm: 'Empty trash',
                  onConfirm: emptyTrash,
                })
              }
            >
              <Trash2 size={16} aria-hidden />
              Empty trash
            </button>
          )}
        </div>
        {total === 0 ? (
          <p className="empty">The trash is empty.</p>
        ) : (
          <>
            <div className="pick-bar" role="toolbar" aria-label="Ticked items">
              <label className="pick-all">
                <input
                  type="checkbox"
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = picked > 0 && !all
                  }}
                  onChange={() => setTicked(all ? new Set() : new Set([...notes, ...tree.trashed].map((n) => n.id)))}
                />
                <span aria-live="polite">{picked ? `${picked} selected` : 'Select all'}</span>
              </label>
              {picked > 0 && (
                <>
                  <button className="tb" onClick={() => void restorePicked()}>
                    <RotateCcw size={16} aria-hidden />
                    Restore
                  </button>
                  <button className="tb warn" onClick={deletePicked}>
                    <Trash2 size={16} aria-hidden />
                    Delete forever
                  </button>
                </>
              )}
            </div>
            <div className="list">
              {notes.map((n) => {
                const name = n.title.trim() || (n.items ? n.items.map((i) => i.text) : n.body.split('\n')).find((l) => l.trim()) || 'Untitled note'
                return (
                  <div key={n.id} className={ticked.has(n.id) ? 'list-row ticked' : 'list-row'}>
                    <label className="lr-pick">
                      <input type="checkbox" checked={ticked.has(n.id)} onChange={() => tick(n.id)} />
                      <span className="lr-icon">
                        <StickyNote size={17} aria-hidden />
                      </span>
                      <span className="lr-text">
                        <span className="lr-title">{name}</span>
                        <span className="lr-sub">Quick note, deleted {dateFmt(n.trashedAt ?? 0)}</span>
                      </span>
                    </label>
                    <button className="tb" aria-label={`Restore ${name}`} title="Restore" onClick={() => void restoreNote(n.id)}>
                      <RotateCcw size={16} aria-hidden />
                      {!mobile && 'Restore'}
                    </button>
                    <button className="tb warn" aria-label={`Delete ${name} forever`} title="Delete forever" onClick={() => deleteNoteForever(n)}>
                      <X size={16} aria-hidden />
                      {!mobile && 'Delete forever'}
                    </button>
                  </div>
                )
              })}
              {tree.trashed.map((n) => {
                const where = pathOf(n, tree.byId).map((p) => p.title || 'Untitled').join(' / ')
                return (
                  <div key={n.id} className={ticked.has(n.id) ? 'list-row ticked' : 'list-row'}>
                    <label className="lr-pick">
                      <input type="checkbox" checked={ticked.has(n.id)} onChange={() => tick(n.id)} />
                      <span className="lr-icon">{kindIcon(n)}</span>
                      <span className="lr-text">
                        <span className="lr-title">{n.title || 'Untitled'}</span>
                        <span className="lr-sub">
                          {where ? `From ${where}, ` : ''}deleted {dateFmt(n.trashedAt ?? 0)}
                        </span>
                      </span>
                    </label>
                    <button className="tb" aria-label={`Restore ${n.title || 'Untitled'}`} title="Restore" onClick={() => void restoreNode(n.id)}>
                      <RotateCcw size={16} aria-hidden />
                      {!mobile && 'Restore'}
                    </button>
                    <button className="tb warn" aria-label={`Delete ${n.title || 'Untitled'} forever`} title="Delete forever" onClick={() => deleteForever(n)}>
                      <X size={16} aria-hidden />
                      {!mobile && 'Delete forever'}
                    </button>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function ThemeThumb({ theme }: { theme: Theme }) {
  if (theme.id === 'white' || theme.id === 'dark') {
    const isDark = theme.id === 'dark'
    return (
      <span className="thumb" style={{ background: isDark ? '#191919' : '#ffffff', boxShadow: `inset 0 0 0 1px ${isDark ? '#2f2f2f' : '#ebebea'}` }}>
        <span
          className="mini side-m"
          style={{
            top: 0,
            bottom: 0,
            left: 0,
            width: '24%',
            background: isDark ? '#202020' : '#f8f8f7',
            borderRight: `1px solid ${isDark ? '#2f2f2f' : '#ebebea'}`,
            borderRadius: 0,
          }}
        />
        <span className="mini sheet-m" style={{ background: isDark ? '#191919' : '#ffffff' }}>
          <i style={{ width: '58%', height: '7%', background: isDark ? '#ebebeb' : '#37352f' }} />
          <i style={{ width: '90%', background: isDark ? '#4a4a4a' : '#dcdcd9' }} />
          <i style={{ width: '78%', background: isDark ? '#4a4a4a' : '#dcdcd9' }} />
          <i style={{ width: '86%', background: isDark ? '#4a4a4a' : '#dcdcd9' }} />
        </span>
      </span>
    )
  }
  const b = theme.backdrops[0]
  const dark = isDarkTheme(theme.id)
  return (
    <span className="thumb">
      <img src={backdropThumb(b.id)} alt="" style={{ objectPosition: b.position }} />
      {(!dark || theme.id === 'brandnew') && <span className="mini side-m" style={{ background: dark ? '#81ab6e' : 'rgb(248 250 250 / 0.82)' }} />}
      <span className="mini sheet-m" style={{ background: theme.id === 'brandnew' ? '#073b1f' : dark ? 'rgb(8 9 12 / 0.78)' : 'rgb(251 252 252 / 0.9)', border: dark ? '1px solid rgb(255 255 255 / 0.16)' : 0 }}>
        <i style={{ width: '58%', height: '7%', background: dark ? '#ffffff' : '#1c2836' }} />
        <i style={{ width: '90%', background: dark ? '#8e8e8e' : '#a3adb6' }} />
        <i style={{ width: '78%', background: dark ? '#8e8e8e' : '#a3adb6' }} />
        <i style={{ width: '86%', background: dark ? '#8e8e8e' : '#a3adb6' }} />
      </span>
    </span>
  )
}

export function SettingsView() {
  const prefs = usePrefs()
  const theme = THEMES.find((t) => t.id === prefs.theme) ?? THEMES[0]
  const active = currentBackdrop(prefs)
  const customUrl = useCustomBackdropUrl()
  const fileRef = useRef<HTMLInputElement>(null)
  const backupRef = useRef<HTMLInputElement>(null)

  const upload = async (f: File) => {
    await db.files.put({ id: 'custom-backdrop', blob: f, name: f.name, type: f.type, createdAt: Date.now() })
    await setBackdrop(theme.id, 'custom', prefs.backdrop)
  }

  // The font tiles stay folded away until asked for; the heading names the font in use.
  const [fontsOpen, setFontsOpen] = useState(false)
  // The tiles show each Google font in itself: a tiny file with just the letters they need, fetched when the tiles open.
  useEffect(() => {
    if (fontsOpen) loadPreviews()
  }, [fontsOpen])

  const fonts: { id: PageFont; label: string; family: string }[] = [
    { id: 'sans', label: 'Sans', family: 'var(--font-ui)' },
    { id: 'serif', label: 'Serif', family: 'var(--font-serif)' },
    { id: 'mono', label: 'Mono', family: 'var(--font-mono)' },
  ]
  const fontName = fonts.find((f) => f.id === prefs.font)?.label ?? fontById(prefs.font.slice(2))?.name ?? ''

  return (
    <div className="sheet">
      <div className="view">
        <div className="view-head">
          <h1>Settings</h1>
          <a className="ghost" href="#/commands">
            <Keyboard size={16} aria-hidden />
            Commands
          </a>
        </div>
        <div className="settings">
          <div className="settings-body">
            <SyncSettings />

            <h2>Theme</h2>
            <div className="theme-grid" role="radiogroup" aria-label="Theme">
              {THEMES.map((t) => (
                <button key={t.id} className="pick" role="radio" aria-checked={t.id === prefs.theme} onClick={() => void setTheme(t.id)}>
                  <ThemeThumb theme={t} />
                  <span className="cap">
                    <span className="cap-text">
                      <span className="cap-name">{t.name}</span>
                      <span className="cap-note">{t.note}</span>
                    </span>
                    {t.id === prefs.theme && (
                      <span className="tick" aria-hidden>
                        <Check size={13} strokeWidth={3} />
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>

            {theme.backdrops.length > 0 && (
              <>
                <h2>Backdrop</h2>
                <div className="backdrop-grid" role="radiogroup" aria-label="Backdrop">
                  {theme.backdrops.map((b) => (
                    <button
                      key={b.id}
                      className="pick"
                      role="radio"
                      aria-checked={active?.id === b.id}
                      aria-label={b.title}
                      title={b.title}
                      onClick={() => void setBackdrop(theme.id, b.id, prefs.backdrop)}
                    >
                      <span className="thumb">
                        <img src={backdropThumb(b.id)} alt="" style={{ objectPosition: b.position }} />
                      </span>
                    </button>
                  ))}
                  {customUrl ? (
                    <button
                      className="pick"
                      role="radio"
                      aria-checked={active?.id === 'custom'}
                      aria-label="Your photo"
                      onClick={() => void setBackdrop(theme.id, 'custom', prefs.backdrop)}
                    >
                      <span className="thumb">
                        <img src={customUrl} alt="" />
                      </span>
                    </button>
                  ) : null}
                  <button className="pick" aria-label={customUrl ? 'Replace your photo' : 'Use your own photo'} title={customUrl ? 'Replace your photo' : 'Use your own photo'} onClick={() => fileRef.current?.click()}>
                    <span className="thumb">
                      <span className="upload-tile">
                        <Upload size={20} aria-hidden />
                      </span>
                    </span>
                  </button>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void upload(f)
                    e.target.value = ''
                  }}
                />
                <p className="note">
                  Your own photo stays on this device.
                  {customUrl && (
                    <>
                      {' '}
                      <button
                        className="text-btn"
                        onClick={async () => {
                          await db.files.delete('custom-backdrop')
                          if (active?.id === 'custom') await setBackdrop(theme.id, theme.backdrops[0].id, prefs.backdrop)
                        }}
                      >
                        <X size={12} aria-hidden />
                        Remove your photo
                      </button>
                    </>
                  )}
                </p>
              </>
            )}

            <h2 className="fold-h">
              <button className="fold" aria-expanded={fontsOpen} aria-controls="settings-fonts" onClick={() => setFontsOpen((o) => !o)}>
                <span>Page font</span>
                <span className="fold-cur">{fontName}</span>
                <ChevronDown size={16} aria-hidden />
              </button>
            </h2>
            {fontsOpen && (
              <div id="settings-fonts">
                <div role="radiogroup" aria-label="Page font">
                  <div className="font-row">
                    {fonts.map((f) => (
                      <button key={f.id} className="pick" role="radio" aria-checked={prefs.font === f.id} onClick={() => void setSetting('font', f.id)}>
                        <span className="ag" style={{ fontFamily: f.family }}>
                          Ag
                        </span>
                        <span className="font-name">{f.label}</span>
                      </button>
                    ))}
                  </div>
                  {FONT_GROUPS.map((g) => (
                    <div key={g} className="font-group">
                      <h3>{g}</h3>
                      <div className="font-row">
                        {GOOGLE_FONTS.filter((f) => f.group === g).map((f) => (
                          <button
                            key={f.id}
                            className="pick"
                            role="radio"
                            aria-checked={prefs.font === `g:${f.id}`}
                            onClick={() => void setSetting('font', `g:${f.id}`)}
                          >
                            <span className="ag" style={{ fontFamily: fontStack(f) }}>
                              Ag
                            </span>
                            <span className="font-name">{f.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="note">Fonts in the groups come from Google Fonts, fetched when you pick one. Your notes stay on this device.</p>
              </div>
            )}

            <h2>Backup</h2>
            <p className="muted">
              Each web address keeps its own notes. To move them, export here and import the file on the other one. Import replaces what is there.
            </p>
            <div className="backup-row">
              <button className="ghost" onClick={() => void exportBackup()}>
                <Download size={16} aria-hidden />
                Export backup
              </button>
              <button className="ghost" onClick={() => backupRef.current?.click()}>
                <Upload size={16} aria-hidden />
                Import backup
              </button>
              <input
                ref={backupRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void importBackup(f)
                  e.target.value = ''
                }}
              />
            </div>

            <h2>About</h2>
            <div className="backup-row">
              <a className="ghost" href="/about/">
                What NoteDown can do
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
