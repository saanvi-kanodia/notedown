import { FileText, Maximize2, Minimize2, Palette as PaletteIcon, Plus, Search, Settings, SquareCheck, StickyNote } from 'lucide-react'
import { useEffect, useState } from 'react'
import { newPage } from './actions'
import { BoardView, composeNote, NoteDialogHost } from './components/Board'
import { ConfirmHost, Menu, ToastHost } from './components/Popups'
import { Palette } from './components/Palette'
import { PageView } from './components/PageView'
import { Rail, Sidebar } from './components/Sidebar'
import { HomeView, SettingsView, TrashView } from './components/Views'
import { currentBackdrop, setTheme, useApplyPrefs, useCustomBackdropUrl, usePrefs, useTree } from './data'
import { go, useRoute, useUI } from './store'
import { backdropThumb, backdropUrl, THEMES } from './themes'

export default function App() {
  const tree = useTree()
  const prefs = usePrefs()
  const route = useRoute()
  const setPalette = useUI((s) => s.setPalette)
  const sideOpen = useUI((s) => s.sideOpen)
  const full = useUI((s) => s.full)

  // Leaving the browser's full screen (Esc, or the system's own controls) leaves ours too.
  useEffect(() => {
    const sync = () => {
      if (!document.fullscreenElement) useUI.getState().setFull(false)
    }
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  const [themeMenu, setThemeMenu] = useState<HTMLElement | null>(null)
  const [newMenu, setNewMenu] = useState<HTMLElement | null>(null)
  useApplyPrefs(prefs)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'k' && !e.shiftKey) {
        // Inside the editor ⌘K with text selected adds a link; elsewhere it opens search.
        const inEditor = (e.target as HTMLElement)?.closest?.('.ProseMirror')
        if (inEditor && !window.getSelection()?.isCollapsed) return
        e.preventDefault()
        setPalette(!useUI.getState().paletteOpen)
      } else if (mod && e.key === '\\') {
        e.preventDefault()
        useUI.getState().setSide(!useUI.getState().sideOpen)
      } else if (mod && e.altKey && e.code === 'KeyN') {
        e.preventDefault()
        void newPage(route.name === 'page' ? route.id : undefined)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setPalette, route])

  const title =
    route.name === 'page' ? tree?.byId.get(route.id)?.title || 'Untitled' : route.name === 'notes' ? (route.archive ? 'Archive' : 'Quick notes') : null
  useEffect(() => {
    document.title = title ? `${title} – NoteDown` : 'NoteDown'
  }, [title])

  return (
    <div className={`app${full ? ' full' : ''}`}>
      <Backdrop />
      {!full && (sideOpen ? <Sidebar tree={tree} /> : <Rail tree={tree} />)}
      <div className="col">
      {!full && <header className="bar">
        <button className="search-field" onClick={() => setPalette(true)}>
          <Search size={16} aria-hidden />
          Search notes
          <kbd>⌘K</kbd>
        </button>
        <div className="bar-actions">
          <button
            className="tb"
            aria-label="Theme"
            title="Theme"
            aria-haspopup="menu"
            aria-expanded={!!themeMenu}
            onClick={(e) => setThemeMenu(themeMenu ? null : e.currentTarget)}
          >
            <PaletteIcon size={17} aria-hidden />
          </button>
          {themeMenu && (
            <Menu
              anchor={themeMenu}
              onClose={() => setThemeMenu(null)}
              items={[
                ...THEMES.map((t) => ({
                  label: t.name,
                  checked: t.id === prefs.theme,
                  icon: (
                    <span
                      className="theme-dot"
                      aria-hidden
                      style={t.backdrops[0] ? { backgroundImage: `url(${backdropThumb(t.backdrops[0].id)})` } : undefined}
                    />
                  ),
                  run: () => void setTheme(t.id),
                })),
                'sep' as const,
                { label: 'More in Settings', icon: <Settings size={15} aria-hidden />, run: () => go('/settings') },
              ]}
            />
          )}
          <button className="ink" aria-haspopup="menu" aria-expanded={!!newMenu} onClick={(e) => setNewMenu(newMenu ? null : e.currentTarget)}>
            <Plus size={16} aria-hidden />
            New
          </button>
          {newMenu && (
            <Menu
              anchor={newMenu}
              onClose={() => setNewMenu(null)}
              items={[
                { label: 'Page', icon: <FileText size={15} aria-hidden />, run: () => void newPage(route.name === 'page' ? route.id : undefined) },
                { label: 'Quick note', icon: <StickyNote size={15} aria-hidden />, run: () => composeNote('text') },
                { label: 'Checklist', icon: <SquareCheck size={15} aria-hidden />, run: () => composeNote('checklist') },
              ]}
            />
          )}
        </div>
      </header>}
        <main className="main">
          <button
            className="tb full-btn"
            aria-label={full ? 'Exit full screen' : 'Full screen'}
            title={full ? 'Exit full screen  Esc' : 'Full screen'}
            aria-pressed={full}
            onClick={() => toggleFull(!full)}
          >
            {full ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
          </button>
          {!tree ? null : route.name === 'page' ? (
            <PageView id={route.id} tree={tree} />
          ) : route.name === 'notes' ? (
            <BoardView key={String(route.archive)} archive={route.archive} />
          ) : route.name === 'trash' ? (
            <TrashView tree={tree} />
          ) : route.name === 'settings' ? (
            <SettingsView />
          ) : (
            <HomeView tree={tree} />
          )}
        </main>
      </div>
      <Palette tree={tree} />
      <NoteDialogHost />
      <ConfirmHost />
      <ToastHost />
    </div>
  )
}

/** The panel fills the window, and the browser goes full screen where it can. */
function toggleFull(on: boolean) {
  useUI.getState().setFull(on)
  if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {})
  if (!on && document.fullscreenElement) void document.exitFullscreen().catch(() => {})
}

function Backdrop() {
  const prefs = usePrefs()
  const b = currentBackdrop(prefs)
  const custom = useCustomBackdropUrl()
  if (!b) return null
  const src = b.id === 'custom' ? custom : backdropUrl(b.id)
  if (!src) return null
  return (
    <div className="backdrop" aria-hidden>
      <img src={src} alt="" style={{ objectPosition: 'position' in b ? b.position : undefined }} />
    </div>
  )
}
