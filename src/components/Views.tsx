import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowDown, ArrowLeft, Check, Download, FileCode2, FileText, Folder, FolderPlus, LayoutGrid, List, MoreVertical, Notebook, Palette, Pencil, Plus, RotateCcw, StickyNote, Trash2, Upload, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { exportBackup, importBackup } from '../backup'
import { useEffect, useRef, useState } from 'react'
import { FONT_GROUPS, fontStack, GOOGLE_FONTS, loadPreviews } from '../fonts'
import { deleteForever, moveToTrash, newChild, newNotebook, newPage } from '../actions'
import { db, emptyTrash, pathOf, renameNode, restoreNode, setSetting, type TreeNode } from '../db'
import { currentBackdrop, setBackdrop, setTheme, useCustomBackdropUrl, usePrefs, type Tree } from '../data'
import { go, useIsMobile, useUI } from '../store'
import { backdropThumb, THEMES, type PageFont, type Theme } from '../themes'
import { deleteNoteForever, restoreNote, useTrashedNotes } from '../notes'
import { exportPage } from '../export'
import { Menu, NotebookColorDialog } from './Popups'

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

/** Desaturates (~25%) and deepens a hex colour into muted book cloth so white 92%/70% cover text always reads cleanly. */
function toBookCloth(hex?: string) {
  const fallback = '#636568'
  if (!hex || !hex.startsWith('#')) return fallback
  const raw = hex.slice(1)
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  if (full.length !== 6) return fallback
  const r = parseInt(full.slice(0, 2), 16) / 255
  const g = parseInt(full.slice(2, 4), 16) / 255
  const b = parseInt(full.slice(4, 6), 16) / 255
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return fallback
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2
  let h = 0
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h = Math.round(h * 60)
    if (h < 0) h += 360
  }
  const sCloth = Math.round(s * 0.74 * 100)
  const lCloth = Math.round(Math.max(0.24, Math.min(0.44, l * 0.76)) * 100)
  return `hsl(${h} ${sCloth}% ${lCloth}%)`
}

type HomeSort = 'updated' | 'title' | 'created'
const SORT_LABELS: Record<HomeSort, string> = {
  updated: 'Last edited',
  title: 'Name',
  created: 'Last created',
}

export function HomeView({ tree }: { tree: Tree }) {
  const mobile = useIsMobile()
  const homeFolder = useUI((s) => s.homeFolder)
  const setHomeFolder = useUI((s) => s.setHomeFolder)

  // Custom drag order on desktop; shared sort + grid/list layout across both desktop and mobile.
  const order = useLiveQuery(() => db.settings.get('homeOrder').then((r) => (r?.value as string[] | undefined) ?? null), [])
  const [sort, setSort] = useState<HomeSort>(() => (localStorage.getItem('nd-home-sort') as HomeSort) || 'updated')
  const [layout, setLayout] = useState<'grid' | 'list'>(() => (localStorage.getItem('nd-home-layout') === 'list' ? 'list' : 'grid'))
  const [sortMenu, setSortMenu] = useState<HTMLElement | null>(null)
  const [cardMenu, setCardMenu] = useState<{ anchor: HTMLElement; node: TreeNode } | null>(null)
  const [renamingNode, setRenamingNode] = useState<TreeNode | null>(null)
  const [colorNode, setColorNode] = useState<TreeNode | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<{ id: string; side: 'before' | 'after' } | null>(null)

  const pickSort = (next: HomeSort) => {
    setSort(next)
    localStorage.setItem('nd-home-sort', next)
    if (order) void db.settings.delete('homeOrder')
  }
  const toggleLayout = () => {
    const next = layout === 'grid' ? 'list' : 'grid'
    setLayout(next)
    localStorage.setItem('nd-home-layout', next)
  }

  // Folder drilldown (null = main Home, 'root' = mobile Notebooks list, or a notebook/section id).
  const folderNode = homeFolder && homeFolder !== 'root' ? tree.byId.get(homeFolder) : undefined
  const activeFolder = homeFolder === 'root' ? 'root' : folderNode && tree.visible(folderNode) ? folderNode : null

  const allPages = tree.all.filter((n) => n.kind === 'page' && tree.visible(n))
  const sortedList = (list: TreeNode[]) =>
    [...list].sort((a, b) => {
      if (sort === 'title') return (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { sensitivity: 'base' })
      if (sort === 'created') return b.createdAt - a.createdAt
      return b.updatedAt - a.updatedAt
    })

  const basePages =
    activeFolder === null
      ? sortedList(allPages)
      : activeFolder === 'root' || activeFolder.kind === 'notebook'
        ? []
        : sortedList(tree.kids(activeFolder.id).filter((k) => k.kind === 'page'))

  const placed = !activeFolder && order ? order.map((id) => basePages.find((p) => p.id === id)).filter((p): p is TreeNode => !!p) : []
  const visiblePages = placed.length ? [...placed, ...basePages.filter((p) => !placed.includes(p))] : basePages

  const arrange = (id: string, target: string, side: 'before' | 'after') => {
    if (id === target) return
    const ids = visiblePages.map((n) => n.id).filter((x) => x !== id)
    const i = ids.indexOf(target)
    ids.splice(side === 'before' ? i : i + 1, 0, id)
    void setSetting('homeOrder', ids)
  }

  // Also fetch snippets for the top 3 peeking pages of each section when browsing inside a notebook.
  const peekIds =
    activeFolder && activeFolder !== 'root' && activeFolder.kind === 'notebook'
      ? tree
          .kids(activeFolder.id)
          .filter((k) => k.kind === 'section')
          .flatMap((sec) =>
            tree
              .kids(sec.id)
              .filter((k) => k.kind === 'page')
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .slice(0, 3)
              .map((p) => p.id),
          )
      : []

  const ids = [...new Set([...visiblePages.map((n) => n.id), ...peekIds])].join(',')
  const texts = useLiveQuery(
    async () => {
      const docs = await db.docs.bulkGet(ids ? ids.split(',') : [])
      return new Map(docs.filter((d) => !!d).map((d) => [d!.id, d!.text.slice(0, 220)]))
    },
    [ids],
  )

  const notebooks = tree.kids(null)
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
    else setHomeFolder(null)
  }

  const createInActive = () => {
    if (!activeFolder || activeFolder === 'root') return
    void newChild(activeFolder).then((child) => {
      if (child.kind === 'section') {
        useUI.getState().setRenaming(null)
        setRenamingNode(child)
      }
    })
  }

  return (
    <div className="sheet home">
      <div className="view home-view">
        {activeFolder ? (
          <div className="m-folder-head">
            <button className="tb" aria-label="Back" onClick={goUp}>
              <ArrowLeft size={19} aria-hidden />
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
            ) : mobile ? (
              <button
                className="tb"
                aria-label={activeFolder.kind === 'notebook' ? 'New section' : 'New page'}
                onClick={createInActive}
              >
                <Plus size={20} aria-hidden />
              </button>
            ) : (
              <button className="ghost" onClick={createInActive}>
                <Plus size={15} aria-hidden />
                {activeFolder.kind === 'notebook' ? 'New section' : 'New page'}
              </button>
            )}
          </div>
        ) : mobile ? (
          <h1 className="sr-only">Home</h1>
        ) : (
          <div className="view-head">
            <h1>Home</h1>
          </div>
        )}

        {activeFolder === 'root' && (
          notebooks.length === 0 ? (
            <p className="empty">No notebooks yet.</p>
          ) : (
            <div className="cards cards-nb">
              {notebooks.map((nb) => {
                const cloth = toBookCloth(nb.color)
                return (
                  <div key={nb.id} className="card card-nb" style={{ '--nb-bg': cloth } as React.CSSProperties}>
                    <button
                      className="card-hit"
                      aria-label={`Open notebook ${nb.title || 'Untitled'}`}
                      onClick={() => setHomeFolder(nb.id)}
                    />
                    <span className="nb-spine" aria-hidden />
                    <span className="nb-cover-body">
                      <span className="nb-cover-top">
                        <button
                          className="card-more"
                          aria-label={`More options for ${nb.title || 'Untitled'}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            setCardMenu({ anchor: e.currentTarget, node: nb })
                          }}
                        >
                          <MoreVertical size={15} aria-hidden />
                        </button>
                      </span>
                      <span className="nb-title">{nb.title || 'Untitled'}</span>
                      <span className="nb-counts">{counts(nb)}</span>
                    </span>
                  </div>
                )
              })}
            </div>
          )
        )}

        {activeFolder && activeFolder !== 'root' && activeFolder.kind === 'notebook' && (
          (() => {
            const sections = tree.kids(activeFolder.id).filter((k) => k.kind === 'section')
            if (sections.length === 0) {
              return <p className="empty">No sections yet. {mobile ? 'Tap + to add one.' : 'Make one with New section.'}</p>
            }
            return (
              <div className="cards folder-cards">
                {sections.map((sec) => {
                  const secPages = tree
                    .kids(sec.id)
                    .filter((k) => k.kind === 'page')
                    .sort((a, b) => b.updatedAt - a.updatedAt)
                  const peeks = secPages.slice(0, 3)
                  const cloth = toBookCloth(sec.color ?? activeFolder.color)
                  return (
                    <div
                      key={sec.id}
                      className="folder-card"
                      style={{ '--nb-bg': cloth } as React.CSSProperties}
                    >
                      <button
                        className="card-hit"
                        aria-label={`Open folder ${sec.title || 'Untitled'}`}
                        onClick={() => setHomeFolder(sec.id)}
                      />
                      <span className="folder-back" aria-hidden>
                        <span className="folder-tab" />
                      </span>
                      <span className={`folder-peek count-${peeks.length}`} aria-hidden>
                        {peeks.length > 0 ? (
                          peeks.map((p, i) => (
                            <span key={p.id} className={`folder-sheet sheet-${i}`}>
                              <span className="fs-title">{p.title || 'Untitled'}</span>
                              <span className="fs-body">{texts?.get(p.id) || 'Empty page'}</span>
                            </span>
                          ))
                        ) : (
                          <span className="folder-sheet empty-sheet" />
                        )}
                      </span>
                      <span className="folder-front">
                        <span className="folder-front-top">
                          <button
                            className="card-more"
                            aria-label={`More options for ${sec.title || 'Untitled'}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setCardMenu({ anchor: e.currentTarget, node: sec })
                            }}
                          >
                            <MoreVertical size={15} aria-hidden />
                          </button>
                        </span>
                        <span className="folder-name">{sec.title || 'Untitled'}</span>
                        <span className="folder-count">{plural(secPages.length, 'page')}</span>
                      </span>
                    </div>
                  )
                })}
              </div>
            )
          })()
        )}

        {(activeFolder === null || (activeFolder !== 'root' && activeFolder.kind === 'section')) && (
          <>
            <div className="h2-row">
              <div className="h2-left">
                <h2>{activeFolder ? 'Pages' : order ? 'Pages' : 'Recent pages'}</h2>
                <button
                  className="tb h2-ctl"
                  aria-haspopup="menu"
                  aria-expanded={!!sortMenu}
                  onClick={(e) => setSortMenu(sortMenu ? null : e.currentTarget)}
                >
                  <span>{order ? 'Custom' : SORT_LABELS[sort]}</span>
                  <ArrowDown size={13} aria-hidden />
                </button>
                {sortMenu && (
                  <Menu
                    anchor={sortMenu}
                    onClose={() => setSortMenu(null)}
                    items={(['updated', 'title', 'created'] as HomeSort[]).map((k) => ({
                      label: SORT_LABELS[k],
                      checked: !order && sort === k,
                      run: () => pickSort(k),
                    }))}
                  />
                )}
                <button
                  className="tb h2-ctl"
                  aria-label={layout === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
                  title={layout === 'grid' ? 'List view' : 'Grid view'}
                  onClick={toggleLayout}
                >
                  {layout === 'grid' ? <List size={15} aria-hidden /> : <LayoutGrid size={15} aria-hidden />}
                </button>
              </div>
              {!mobile && activeFolder === null && (
                <button className="ghost" onClick={() => void newPage()}>
                  <Plus size={15} aria-hidden />
                  New page
                </button>
              )}
            </div>

            {visiblePages.length === 0 ? (
              <p className="empty">No pages yet. {mobile ? 'Tap + to start writing.' : 'Make one with New page.'}</p>
            ) : layout === 'grid' ? (
              <div className="cards doc-cards">
                {visiblePages.map((n) => {
                  const path = pathOf(n, tree.byId)
                  const nb = path[0]
                  const snippet = texts?.get(n.id) ?? ''
                  return (
                    <div
                      key={n.id}
                      className={`card doc-card${drag === n.id ? ' dragging' : ''}${dropAt?.id === n.id ? ` drop-${dropAt.side}` : ''}`}
                      draggable={!mobile}
                      onDragStart={(e) => {
                        if (mobile) return
                        setDrag(n.id)
                        e.dataTransfer.effectAllowed = 'move'
                      }}
                      onDragEnd={() => {
                        setDrag(null)
                        setDropAt(null)
                      }}
                      onDragOver={(e) => {
                        if (mobile || !drag || drag === n.id) return
                        e.preventDefault()
                        const r = e.currentTarget.getBoundingClientRect()
                        const side = e.clientX < r.left + r.width / 2 ? 'before' : 'after'
                        if (dropAt?.id !== n.id || dropAt.side !== side) setDropAt({ id: n.id, side })
                      }}
                      onDragLeave={() => setDropAt(null)}
                      onDrop={(e) => {
                        if (mobile) return
                        e.preventDefault()
                        if (drag && dropAt) arrange(drag, dropAt.id, dropAt.side)
                        setDrag(null)
                        setDropAt(null)
                      }}
                      onKeyDown={(e) => {
                        if (mobile || !e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                        e.preventDefault()
                        const i = visiblePages.indexOf(n)
                        const j = e.key === 'ArrowLeft' ? i - 1 : i + 1
                        if (j < 0 || j >= visiblePages.length) return
                        arrange(n.id, visiblePages[j].id, e.key === 'ArrowLeft' ? 'before' : 'after')
                      }}
                    >
                      <a className="card-hit" href={`#/page/${n.id}`} aria-label={`Open ${n.title || 'Untitled'}`} />
                      <div className="doc-thumb" aria-hidden>
                        <div className="doc-paper">
                          <span className="doc-p-title">{n.title || 'Untitled'}</span>
                          <span className="doc-p-body">{snippet || 'Empty page'}</span>
                        </div>
                      </div>
                      <div className="doc-card-foot">
                        <span className="doc-ico" style={{ color: nb?.color }} aria-hidden>
                          <FileText size={16} />
                        </span>
                        <span className="doc-card-meta">
                          <span className="card-title">{n.title || 'Untitled'}</span>
                          <span className="card-meta">{edited(n.updatedAt)}</span>
                        </span>
                        <button
                          className="card-more"
                          aria-label={`More options for ${n.title || 'Untitled'}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            setCardMenu({ anchor: e.currentTarget, node: n })
                          }}
                        >
                          <MoreVertical size={15} aria-hidden />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="page-list">
                {visiblePages.map((n) => {
                  const path = pathOf(n, tree.byId)
                  return (
                    <div key={n.id} className="page-list-row">
                      <a className="page-list-main" href={`#/page/${n.id}`}>
                        <FileText size={16} className="muted" aria-hidden />
                        <span className="page-list-text">
                          <span className="page-list-title">{n.title || 'Untitled'}</span>
                          <span className="page-list-sub">
                            {path.map((p) => p.title || 'Untitled').join(' / ')} · {edited(n.updatedAt)}
                          </span>
                        </span>
                      </a>
                      <button
                        className="tb"
                        aria-label={`More options for ${n.title || 'Untitled'}`}
                        onClick={(e) => setCardMenu({ anchor: e.currentTarget, node: n })}
                      >
                        <MoreVertical size={16} aria-hidden />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

            {activeFolder === null && notebooks.length > 0 && (
              <>
                <h2>Notebooks</h2>
                <div className="cards cards-nb">
                  {notebooks.map((nb) => {
                    const cloth = toBookCloth(nb.color)
                    return (
                      <div
                        key={nb.id}
                        className="card card-nb"
                        style={{ '--nb-bg': cloth } as React.CSSProperties}
                      >
                        <button
                          className="card-hit"
                          aria-label={`Open notebook ${nb.title || 'Untitled'}`}
                          onClick={() => {
                            useUI.getState().toggle(nb.id, true)
                            setHomeFolder(nb.id)
                          }}
                        />
                        <span className="nb-spine" aria-hidden />
                        <span className="nb-cover-body">
                          <span className="nb-cover-top">
                            <button
                              className="card-more"
                              aria-label={`More options for ${nb.title || 'Untitled'}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                setCardMenu({ anchor: e.currentTarget, node: nb })
                              }}
                            >
                              <MoreVertical size={15} aria-hidden />
                            </button>
                          </span>
                          <span className="nb-title">{nb.title || 'Untitled'}</span>
                          <span className="nb-counts">{counts(nb)}</span>
                        </span>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </>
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
            ...(cardMenu.node.kind === 'notebook'
              ? [{ label: 'Change colour', icon: <Palette size={15} aria-hidden />, run: () => setColorNode(cardMenu.node) }]
              : []),
            { label: 'Rename', icon: <Pencil size={15} aria-hidden />, run: () => setRenamingNode(cardMenu.node) },
            ...(cardMenu.node.kind === 'page'
              ? [
                  'sep' as const,
                  { heading: 'Download' },
                  { label: 'Download as PDF', icon: <Download size={15} aria-hidden />, run: () => void exportPage(cardMenu.node, 'pdf', undefined, tree.byId) },
                  { label: 'Download as Markdown', icon: <FileText size={15} aria-hidden />, run: () => void exportPage(cardMenu.node, 'markdown', undefined, tree.byId) },
                  { label: 'Download as HTML', icon: <FileCode2 size={15} aria-hidden />, run: () => void exportPage(cardMenu.node, 'html', undefined, tree.byId) },
                ]
              : []),
            'sep',
            { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => moveToTrash(cardMenu.node) },
          ]}
        />
      )}
      {renamingNode && <RenameDialog node={renamingNode} onClose={() => setRenamingNode(null)} />}
      {colorNode && <NotebookColorDialog node={colorNode} onClose={() => setColorNode(null)} />}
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

const kindIcon = (n: TreeNode) =>
  n.kind === 'notebook' ? <Notebook size={17} aria-hidden /> : n.kind === 'section' ? <Folder size={17} aria-hidden /> : <FileText size={17} aria-hidden />

export function TrashView({ tree }: { tree: Tree }) {
  const ask = useUI((s) => s.ask)
  const mobile = useIsMobile()
  const notes = useTrashedNotes() ?? []
  const total = tree.trashed.length + notes.length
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
          <div className="list">
            {notes.map((n) => {
              const name = n.title.trim() || (n.items ? n.items.map((i) => i.text) : n.body.split('\n')).find((l) => l.trim()) || 'Untitled note'
              return (
                <div key={n.id} className="list-row">
                  <span className="lr-icon">
                    <StickyNote size={17} aria-hidden />
                  </span>
                  <span className="lr-text">
                    <span className="lr-title">{name}</span>
                    <span className="lr-sub">Quick note, deleted {dateFmt(n.trashedAt ?? 0)}</span>
                  </span>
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
                <div key={n.id} className="list-row">
                  <span className="lr-icon">{kindIcon(n)}</span>
                  <span className="lr-text">
                    <span className="lr-title">{n.title || 'Untitled'}</span>
                    <span className="lr-sub">
                      {where ? `From ${where}, ` : ''}deleted {dateFmt(n.trashedAt ?? 0)}
                    </span>
                  </span>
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
        )}
      </div>
    </div>
  )
}

function ThemeThumb({ theme }: { theme: Theme }) {
  const dark = theme.id === 'dark' || theme.id === 'space' || theme.id === 'ocean'
  const b = theme.backdrops[0]
  const bg = dark ? '#151618' : theme.id === 'forest' ? '#f3f5f2' : theme.id === 'mountain' ? '#f3f5f8' : '#ffffff'
  const sideBg = dark ? '#181a1d' : theme.id === 'forest' ? '#18231c' : theme.id === 'mountain' ? '#19222c' : '#f8f8f7'
  const border = dark ? '#2a2c30' : '#ebebea'
  return (
    <span className="thumb" style={{ background: bg, boxShadow: `inset 0 0 0 1px ${border}` }}>
      <span
        className="mini side-m"
        style={{
          top: 0,
          bottom: 0,
          left: 0,
          width: '26%',
          background: sideBg,
          borderRight: `1px solid ${border}`,
          borderRadius: 0,
          overflow: 'hidden',
        }}
      >
        {b && <img src={backdropThumb(b.id)} alt="" style={{ objectPosition: b.position, opacity: 0.35 }} />}
      </span>
      <span className="mini sheet-m" style={{ left: '26%', right: 0, top: 0, bottom: 0, background: bg, borderRadius: 0 }}>
        <i style={{ width: '54%', height: '8%', background: dark ? '#e8e8ea' : '#1a1a1a' }} />
        <i style={{ width: '88%', background: dark ? '#383b42' : '#dcdce0' }} />
        <i style={{ width: '76%', background: dark ? '#383b42' : '#dcdce0' }} />
        <i style={{ width: '82%', background: dark ? '#383b42' : '#dcdce0' }} />
      </span>
    </span>
  )
}

export function SettingsView() {
  const prefs = usePrefs()
  const glass = useUI((s) => s.glass)
  const frost = useUI((s) => s.frost)
  const theme = THEMES.find((t) => t.id === prefs.theme) ?? THEMES[0]
  const active = currentBackdrop(prefs)
  const customUrl = useCustomBackdropUrl()
  const fileRef = useRef<HTMLInputElement>(null)
  const backupRef = useRef<HTMLInputElement>(null)
  const pageCount = useLiveQuery(() => db.nodes.where('kind').equals('page').count(), [])
  const noteCount = useLiveQuery(() => db.notes.count(), [])

  const upload = async (f: File) => {
    await db.files.put({ id: 'custom-backdrop', blob: f, name: f.name, type: f.type, createdAt: Date.now() })
    await setBackdrop(theme.id, 'custom', prefs.backdrop)
  }

  // The tiles show each Google font in itself: a tiny file with just the letters they need.
  useEffect(loadPreviews, [])

  const fonts: { id: PageFont; label: string; family: string }[] = [
    { id: 'sans', label: 'Sans', family: 'var(--font-ui)' },
    { id: 'serif', label: 'Serif', family: 'var(--font-serif)' },
    { id: 'mono', label: 'Mono', family: 'var(--font-mono)' },
  ]

  return (
    <div className="sheet">
      <div className="view">
        <div className="view-head">
          <h1>Settings</h1>
        </div>
        <div className="settings">
          <div className="settings-body">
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

                <div className="frost-ctl">
                  <div className="frost-head">
                    <div className="frost-copy">
                      <span className="frost-title">Frosted glass</span>
                      <span className="frost-sub">Let the backdrop softly show through the workspace</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={glass}
                      aria-label="Frosted glass"
                      className={`frost-switch${glass ? ' on' : ''}`}
                      onClick={() => useUI.getState().setGlass(!glass)}
                    >
                      <span className="frost-knob" aria-hidden />
                    </button>
                  </div>
                  <label className={`frost-slider-row${glass ? '' : ' off'}`}>
                    <span className="frost-label">Frostiness</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={frost}
                      aria-label="Frostiness"
                      onChange={(e) => useUI.getState().setFrost(Number(e.target.value))}
                    />
                    <span className="frost-val num">{frost}%</span>
                  </label>
                </div>
              </>
            )}

            <h2>Page font</h2>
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

            <h2>Storage</h2>
            <p className="muted">
              Everything is saved in this browser on this device: {plural(pageCount ?? 0, 'page')} and {plural(noteCount ?? 0, 'quick note')} so far.
            </p>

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
          </div>
        </div>
      </div>
    </div>
  )
}
