import { useLiveQuery } from 'dexie-react-hooks'
import { Check, FilePlus2, FileText, Folder, Notebook, RotateCcw, Trash2, Upload, X } from 'lucide-react'
import { useRef } from 'react'
import { deleteForever, newPage } from '../actions'
import { db, emptyTrash, pathOf, restoreNode, type TreeNode } from '../db'
import { currentBackdrop, setBackdrop, setTheme, useCustomBackdropUrl, usePrefs, type Tree } from '../data'
import { useUI } from '../store'
import { backdropThumb, THEMES, type PageFont, type Theme } from '../themes'
import { setSetting } from '../db'

const dateFmt = (t: number) =>
  new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

export function HomeView({ tree }: { tree: Tree }) {
  const recent = tree.all
    .filter((n) => n.kind === 'page' && tree.visible(n))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 12)
  return (
    <div className="sheet">
      <div className="view">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <h1 style={{ margin: 0 }}>Recent pages</h1>
          <button className="ink" style={{ marginLeft: 'auto' }} onClick={() => void newPage()}>
            <FilePlus2 size={16} aria-hidden />
            New page
          </button>
        </div>
        {recent.length === 0 ? (
          <p className="empty">No pages yet. Make one with New page.</p>
        ) : (
          <div className="list">
            {recent.map((n) => (
              <a key={n.id} className="list-row" href={`#/page/${n.id}`}>
                <FileText size={17} aria-hidden className="muted" />
                <span className="lr-text">
                  <span className="lr-title">{n.title || 'Untitled'}</span>
                  <span className="lr-sub">{pathOf(n, tree.byId).map((p) => p.title || 'Untitled').join(' / ')}</span>
                </span>
                <span className="mono muted">{dateFmt(n.updatedAt)}</span>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

const kindIcon = (n: TreeNode) =>
  n.kind === 'notebook' ? <Notebook size={17} aria-hidden /> : n.kind === 'section' ? <Folder size={17} aria-hidden /> : <FileText size={17} aria-hidden />

export function TrashView({ tree }: { tree: Tree }) {
  const ask = useUI((s) => s.ask)
  return (
    <div className="sheet">
      <div className="view">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <h1 style={{ margin: 0 }}>Trash</h1>
          {tree.trashed.length > 0 && (
            <button
              className="ghost"
              style={{ marginLeft: 'auto' }}
              onClick={() =>
                ask({
                  title: 'Empty the trash?',
                  body: `${tree.trashed.length} item${tree.trashed.length === 1 ? '' : 's'} and everything in them will be deleted. This cannot be undone.`,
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
        {tree.trashed.length === 0 ? (
          <p className="empty">The trash is empty.</p>
        ) : (
          <div className="list">
            {tree.trashed.map((n) => {
              const where = pathOf(n, tree.byId).map((p) => p.title || 'Untitled').join(' / ')
              return (
                <div key={n.id} className="list-row">
                  <span className="muted">{kindIcon(n)}</span>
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
                  <button className="tb" style={{ color: 'var(--danger)' }} onClick={() => deleteForever(n)}>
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
  const dark = theme.id === 'space'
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
  const pageCount = useLiveQuery(() => db.nodes.where('kind').equals('page').count(), [])

  const upload = async (f: File) => {
    await db.files.put({ id: 'custom-backdrop', blob: f, name: f.name, type: f.type, createdAt: Date.now() })
    await setBackdrop(theme.id, 'custom', prefs.backdrop)
  }

  const fonts: { id: PageFont; label: string; family: string }[] = [
    { id: 'sans', label: 'Sans', family: 'var(--font-ui)' },
    { id: 'serif', label: 'Serif', family: 'var(--font-serif)' },
    { id: 'mono', label: 'Mono', family: 'var(--font-mono)' },
  ]

  return (
    <div className="sheet">
      <div className="view" style={{ maxWidth: 900 }}>
        <h1>Settings</h1>
        <div className="settings">
          <div className="settings-body">
            <h2 style={{ marginTop: 0 }}>Theme</h2>
            <div className="theme-grid" role="radiogroup" aria-label="Theme">
              {THEMES.map((t) => (
                <button key={t.id} className="pick" role="radio" aria-checked={t.id === prefs.theme} onClick={() => void setTheme(t.id)}>
                  <ThemeThumb theme={t} />
                  <span className="cap">
                    <span style={{ display: 'flex', flexDirection: 'column' }}>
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
                      onClick={() => void setBackdrop(theme.id, b.id, prefs.backdrop)}
                    >
                      <span className="thumb">
                        <img src={backdropThumb(b.id)} alt="" style={{ objectPosition: b.position }} />
                      </span>
                      {b.title}
                    </button>
                  ))}
                  {customUrl ? (
                    <button
                      className="pick"
                      role="radio"
                      aria-checked={active?.id === 'custom'}
                      onClick={() => void setBackdrop(theme.id, 'custom', prefs.backdrop)}
                    >
                      <span className="thumb">
                        <img src={customUrl} alt="" />
                      </span>
                      Your photo
                    </button>
                  ) : null}
                  <button className="pick" onClick={() => fileRef.current?.click()}>
                    <span className="thumb">
                      <span className="upload-tile">
                        <Upload size={20} aria-hidden />
                      </span>
                    </span>
                    {customUrl ? 'Replace your photo' : 'Your own photo'}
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
                  {theme.id === 'space' ? 'Photos: NASA, public domain.' : 'Credits show at the bottom right of the screen.'} Your own photo stays on this Mac.
                  {customUrl && (
                    <>
                      {' '}
                      <button
                        className="tb sm"
                        style={{ display: 'inline-flex', width: 'auto', padding: '0 6px', fontSize: 12 }}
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
            <div className="font-row" role="radiogroup" aria-label="Page font">
              {fonts.map((f) => (
                <button key={f.id} className="pick" role="radio" aria-checked={prefs.font === f.id} onClick={() => void setSetting('font', f.id)}>
                  <span className="ag" style={{ fontFamily: f.family }}>
                    Ag
                  </span>
                  <span style={{ fontSize: 13 }}>{f.label}</span>
                </button>
              ))}
            </div>

            <h2>Storage</h2>
            <p className="muted" style={{ margin: 0 }}>
              Everything is saved in this browser on this Mac. {pageCount ?? 0} pages so far.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
