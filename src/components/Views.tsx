import { useLiveQuery } from 'dexie-react-hooks'
import { Check, Download, FileText, Folder, Notebook, Plus, RotateCcw, StickyNote, Trash2, Upload, X } from 'lucide-react'
import { exportBackup, importBackup } from '../backup'
import { useEffect, useRef, useState } from 'react'
import { FONT_GROUPS, fontStack, GOOGLE_FONTS, loadPreviews } from '../fonts'
import { deleteForever, newPage } from '../actions'
import { db, emptyTrash, pathOf, restoreNode, type TreeNode } from '../db'
import { currentBackdrop, setBackdrop, setTheme, useCustomBackdropUrl, usePrefs, type Tree } from '../data'
import { useUI } from '../store'
import { backdropThumb, THEMES, type PageFont, type Theme } from '../themes'
import { setSetting } from '../db'
import { deleteNoteForever, restoreNote, useTrashedNotes } from '../notes'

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

export function HomeView({ tree }: { tree: Tree }) {
  // Pages show newest first, unless you have arranged them: then yours come first, in your order.
  const order = useLiveQuery(() => db.settings.get('homeOrder').then((r) => (r?.value as string[] | undefined) ?? null), [])
  const pages = tree.all.filter((n) => n.kind === 'page' && tree.visible(n)).sort((a, b) => b.updatedAt - a.updatedAt)
  const placed = (order ?? []).map((id) => pages.find((p) => p.id === id)).filter((p): p is TreeNode => !!p)
  const recent = [...placed, ...pages.filter((p) => !placed.includes(p))].slice(0, 9)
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

  return (
    <div className="sheet home">
      <div className="view">
        <div className="view-head">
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
                <a
                  key={n.id}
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
                    const el = e.currentTarget
                    requestAnimationFrame(() => el.focus())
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
              )
            })}
          </div>
        )}
        {notebooks.length > 0 && (
          <>
            <h2>Notebooks</h2>
            <div className="cards">
              {notebooks.map((nb) => (
                <button key={nb.id} className="card card-nb" onClick={() => openNotebook(nb, tree)}>
                  <span className="nb-bar" style={{ background: nb.color }} />
                  <span className="card-text">
                    <span className="card-title">{nb.title || 'Untitled'}</span>
                    <span className="card-meta">{counts(nb)}</span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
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

const kindIcon = (n: TreeNode) =>
  n.kind === 'notebook' ? <Notebook size={17} aria-hidden /> : n.kind === 'section' ? <Folder size={17} aria-hidden /> : <FileText size={17} aria-hidden />

export function TrashView({ tree }: { tree: Tree }) {
  const ask = useUI((s) => s.ask)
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
                  <button className="tb" onClick={() => void restoreNote(n.id)}>
                    <RotateCcw size={15} aria-hidden />
                    Restore
                  </button>
                  <button className="tb warn" onClick={() => deleteNoteForever(n)}>
                    <X size={15} aria-hidden />
                    Delete forever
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
                  <button className="tb" onClick={() => void restoreNode(n.id)}>
                    <RotateCcw size={15} aria-hidden />
                    Restore
                  </button>
                  <button className="tb warn" onClick={() => deleteForever(n)}>
                    <X size={15} aria-hidden />
                    Delete forever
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
  if (theme.id === 'white')
    return (
      <span className="thumb" style={{ background: '#ffffff', boxShadow: 'inset 0 0 0 1px #e5e5e5' }}>
        <span className="mini side-m" style={{ top: 0, bottom: 0, left: 0, width: '24%', borderRight: '1px solid #ececec', borderRadius: 0 }} />
        <span className="mini sheet-m" style={{ background: '#ffffff' }}>
          <i style={{ width: '58%', height: '7%', background: '#1a1a1a' }} />
          <i style={{ width: '90%', background: '#dcdcdc' }} />
          <i style={{ width: '78%', background: '#dcdcdc' }} />
          <i style={{ width: '86%', background: '#dcdcdc' }} />
        </span>
      </span>
    )
  const b = theme.backdrops[0]
  const dark = theme.id === 'space' || theme.id === 'ocean'
  return (
    <span className="thumb">
      <img src={backdropThumb(b.id)} alt="" style={{ objectPosition: b.position }} />
      {!dark && <span className="mini side-m" style={{ background: 'rgb(248 250 250 / 0.82)' }} />}
      <span className="mini sheet-m" style={{ background: dark ? 'rgb(8 9 12 / 0.78)' : 'rgb(251 252 252 / 0.9)', border: dark ? '1px solid rgb(255 255 255 / 0.16)' : 0 }}>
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
                  Your own photo stays on this Mac.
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
              Everything is saved in this browser on this Mac: {plural(pageCount ?? 0, 'page')} and {plural(noteCount ?? 0, 'quick note')} so far.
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
