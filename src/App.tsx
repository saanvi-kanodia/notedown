import { Columns2, FileText, FileUp, Folder, FolderPlus, Maximize2, Menu as MenuIcon, Minimize2, PanelBottomClose, PanelBottomOpen, Palette as PaletteIcon, Plus, Search, Settings, SquareCheck, StickyNote, ZoomIn, ZoomOut } from 'lucide-react'
import { Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { newNotebook, newPage } from './actions'
import { BoardView, composeNote, NoteDialogHost } from './components/Board'
import { ConfirmHost, Menu, ToastHost } from './components/Popups'
import { Palette } from './components/Palette'
import { PasswordDialogHost, ProfileButton, SignInDialogHost } from './components/SyncSettings'
import { MobileDrawer, Rail, Sidebar } from './components/Sidebar'
import { HomeView, SettingsView, TrashView } from './components/Views'
import { currentBackdrop, setTheme, useApplyPrefs, useCustomBackdropUrl, usePrefs, useTree } from './data'
import { useMoveKeys } from './movekeys'
import { CommandsView, PageView, pickWord } from './later'
import { go, goExact, useIsMobile, usePageZoom, useRoute, useUI } from './store'
import { backdropThumb, backdropUrl, THEMES } from './themes'

export default function App() {
  const tree = useTree()
  useMoveKeys()
  const prefs = usePrefs()
  const route = useRoute()
  const setPalette = useUI((s) => s.setPalette)
  const sideOpen = useUI((s) => s.sideOpen)
  const full = useUI((s) => s.full)
  const mini = useUI((s) => s.mini)
  const mobile = useIsMobile()
  const homeFolder = useUI((s) => s.homeFolder)

  // Leaving the browser's full screen (Esc, or the system's own controls) leaves ours too.
  useEffect(() => {
    const sync = () => {
      if (!document.fullscreenElement) useUI.getState().setFull(false)
    }
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  // Going somewhere new brings a minimised panel back and closes the mobile drawer.
  const where = JSON.stringify(route)
  useEffect(() => {
    useUI.getState().setMini(false)
    useUI.getState().setDrawer(false)
  }, [where])
  // On a phone the whole page scrolls, so each screen has to start at its own top.
  useLayoutEffect(() => {
    if (!mobile) return
    history.scrollRestoration = 'manual'
    window.scrollTo(0, 0)
  }, [mobile, where, homeFolder])
  // iPhone slides the whole page up when the keyboard opens; the bar with Done and Format moves down by as much, so it stays in view.
  useEffect(() => {
    const vv = window.visualViewport
    if (!mobile || !vv) return
    const root = document.documentElement
    const follow = () => root.style.setProperty('--kb-shift', vv.scale > 1.01 ? '0px' : `${Math.max(0, Math.round(vv.offsetTop))}px`)
    follow()
    vv.addEventListener('resize', follow)
    vv.addEventListener('scroll', follow)
    return () => {
      vv.removeEventListener('resize', follow)
      vv.removeEventListener('scroll', follow)
      root.style.removeProperty('--kb-shift')
    }
  }, [mobile])
  const [themeMenu, setThemeMenu] = useState<HTMLElement | null>(null)
  const [newMenu, setNewMenu] = useState<HTMLElement | null>(null)
  const [fabMenu, setFabMenu] = useState<HTMLElement | null>(null)
  useApplyPrefs(prefs)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (e.defaultPrevented) return
      if (mod && e.key.toLowerCase() === 'k' && !e.shiftKey) {
        // Inside the editor ⌘K with text selected adds a link; elsewhere it opens search.
        const inEditor = (e.target as HTMLElement)?.closest?.('.ProseMirror')
        if (inEditor && !window.getSelection()?.isCollapsed) return
        e.preventDefault()
        setPalette(!useUI.getState().paletteOpen)
      } else if (mod && !e.altKey && e.key === '\\') {
        e.preventDefault()
        useUI.getState().setSide(!useUI.getState().sideOpen)
      } else if (mod && e.altKey && e.code === 'Backslash' && route.name === 'page') {
        e.preventDefault()
        closeOrSplit(route.id, route.split)
      } else if (mod && !e.altKey && e.key === '/') {
        e.preventDefault()
        go('/commands')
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

  const currentThemeObj = THEMES.find((t) => t.id === prefs.theme) ?? THEMES[0]
  const themeMenuItems = [
    ...THEMES.map((t) => ({
      label: t.name,
      checked: t.id === prefs.theme,
      shine: t.id === 'brandnew',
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
    'sep' as const,
    { label: 'More in Settings', icon: <Settings size={15} aria-hidden />, run: () => go('/settings') },
  ]

  const isMobilePage = mobile && route.name === 'page'

  return (
    <div className={`app${full ? ' full' : ''}${mini ? ' minimised' : ''}${isMobilePage ? ' m-page-mode' : ''}`}>
      <Backdrop />
      {!full && !mobile && (sideOpen ? <Sidebar tree={tree} /> : <Rail tree={tree} />)}
      {mobile && <MobileDrawer tree={tree} />}
      <div className="col">
      {!full && !mobile && <header className="bar">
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
          {themeMenu && <Menu anchor={themeMenu} onClose={() => setThemeMenu(null)} items={themeMenuItems} />}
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
                'sep',
                { label: 'Import Word file', icon: <FileUp size={15} aria-hidden />, run: () => pickWord(route.name === 'page' ? route.id : undefined) },
              ]}
            />
          )}
          <ProfileButton />
        </div>
      </header>}
      {mobile && !isMobilePage && (
        <header className="m-bar">
          <div className="m-pill">
            <button className="m-pill-btn" aria-label="Open menu" onClick={() => useUI.getState().setDrawer(true)}>
              <MenuIcon size={20} aria-hidden />
            </button>
            <button className="m-pill-search" onClick={() => setPalette(true)}>
              Search notes
            </button>
            <button
              className={`m-pill-btn${route.name === 'home' && homeFolder !== null ? ' on' : ''}`}
              aria-label="Notebooks"
              title="Notebooks"
              aria-pressed={route.name === 'home' && homeFolder !== null}
              onClick={() => {
                if (route.name !== 'home') {
                  useUI.getState().setHomeFolder('root')
                  go('/')
                } else {
                  useUI.getState().setHomeFolder(homeFolder === null ? 'root' : null)
                }
              }}
            >
              <Folder size={20} aria-hidden />
            </button>
            <button
              className="m-pill-theme"
              aria-label="Theme"
              title="Theme"
              aria-haspopup="menu"
              aria-expanded={!!themeMenu}
              onClick={(e) => setThemeMenu(themeMenu ? null : e.currentTarget)}
            >
              {currentThemeObj.backdrops[0] ? (
                <span
                  className="theme-dot lg"
                  aria-hidden
                  style={{ backgroundImage: `url(${backdropThumb(currentThemeObj.backdrops[0].id)})` }}
                />
              ) : (
                <PaletteIcon size={19} aria-hidden />
              )}
            </button>
            {themeMenu && <Menu anchor={themeMenu} onClose={() => setThemeMenu(null)} items={themeMenuItems} />}
            <ProfileButton compact />
          </div>
        </header>
      )}
        <main className={`main${route.name === 'page' && route.split && !mobile ? ' two-up' : ''}`}>
          {!mobile && (
            <ViewControls page={route.name === 'page'} split={route.name === 'page' ? route.split : undefined} id={route.name === 'page' ? route.id : undefined} />
          )}
          <Suspense fallback={<div className="sheet" aria-busy="true" />}>
          {!tree ? null : route.name === 'page' && route.split && !mobile ? (
            <>
              <PageView key="left" id={route.id} tree={tree} other={route.split} />
              <PageView key="right" id={route.split} tree={tree} other={route.id} />
            </>
          ) : route.name === 'page' ? (
            <PageView key="left" id={route.id} tree={tree} />
          ) : route.name === 'notes' ? (
            <BoardView key={String(route.archive)} archive={route.archive} tree={tree} />
          ) : route.name === 'trash' ? (
            <TrashView tree={tree} />
          ) : route.name === 'settings' ? (
            <SettingsView />
          ) : route.name === 'commands' ? (
            <CommandsView />
          ) : (
            <HomeView tree={tree} />
          )}
          </Suspense>
        </main>
      </div>
      {mobile && route.name === 'home' && (
        <>
          <button
            className="m-fab"
            aria-label="Create new"
            aria-haspopup="menu"
            aria-expanded={!!fabMenu}
            onClick={(e) => setFabMenu(fabMenu ? null : e.currentTarget)}
          >
            <Plus size={24} aria-hidden />
          </button>
          {fabMenu && (
            <Menu
              anchor={fabMenu}
              onClose={() => setFabMenu(null)}
              items={[
                { label: 'New page', icon: <FileText size={16} aria-hidden />, run: () => void newPage() },
                { label: 'New quick note', icon: <StickyNote size={16} aria-hidden />, run: () => composeNote('text') },
                { label: 'New checklist', icon: <SquareCheck size={16} aria-hidden />, run: () => composeNote('checklist') },
                'sep',
                {
                  label: 'New notebook',
                  icon: <FolderPlus size={16} aria-hidden />,
                  run: () => {
                    void newNotebook().then(({ nb }) => {
                      useUI.getState().setHomeFolder(nb.id)
                      useUI.getState().setRenaming(null)
                    })
                  },
                },
                { label: 'Import Word file', icon: <FileUp size={16} aria-hidden />, run: () => pickWord() },
              ]}
            />
          )}
        </>
      )}
      <Palette tree={tree} />
      <NoteDialogHost />
      <SignInDialogHost />
      <PasswordDialogHost />
      <ConfirmHost />
      <ToastHost />
    </div>
  )
}

const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]
/** Steps the zoom of the page you are working in. */
const stepZoom = (dir: 1 | -1) => {
  const { zooms, activePage, setZoom } = useUI.getState()
  const zoom = (activePage && zooms[activePage]) || useUI.getState().zoom
  const next = dir > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001)
  if (next) setZoom(next)
}

/** Bottom right of the panel: zoom (on pages), minimise and full screen. */
function ViewControls({ page, split, id }: { page: boolean; split?: string; id?: string }) {
  const full = useUI((s) => s.full)
  const mini = useUI((s) => s.mini)
  // The controls show and change the page you are working in.
  const zoom = usePageZoom(useUI((s) => s.activePage))
  const setMini = useUI((s) => s.setMini)

  // The page's zoom is a CSS variable, so the text and its ink scale together.
  useEffect(() => {
    document.documentElement.style.setProperty('--zoom', String(useUI.getState().zoom))
  }, [zoom])

  // ⌥⌘= and ⌥⌘− zoom, ⌥⌘0 resets; a trackpad pinch over a page zooms it too. Esc brings a minimised panel back.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useUI.getState().mini) {
        e.preventDefault()
        useUI.getState().setMini(false)
        return
      }
      if (!page || !e.altKey || !(e.metaKey || e.ctrlKey)) return
      if (e.code === 'Equal') stepZoom(1)
      else if (e.code === 'Minus') stepZoom(-1)
      else if (e.code === 'Digit0') useUI.getState().setZoom(1)
      else return
      e.preventDefault()
    }
    let acc = 0
    const wheel = (e: WheelEvent) => {
      if (!page || !e.ctrlKey || !(e.target as HTMLElement).closest?.('.sheet')) return
      e.preventDefault()
      acc += e.deltaY
      if (Math.abs(acc) < 12) return
      // A pinch zooms the page under the pointer.
      const id = (e.target as HTMLElement).closest?.('.sheet[data-page]')?.getAttribute('data-page') ?? null
      const { zoom, zooms, setZoom } = useUI.getState()
      setZoom(((id && zooms[id]) || zoom) * (acc < 0 ? 1.06 : 1 / 1.06), id)
      acc = 0
    }
    window.addEventListener('keydown', key)
    window.addEventListener('wheel', wheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('wheel', wheel)
    }
  }, [page])

  return (
    <>
      <div className="view-ctl" role="toolbar" aria-label="View">
        {page && !mini && (
          <>
            <button className="tb" aria-label="Zoom out" title="Zoom out  ⌥⌘−" disabled={zoom <= 0.5} onClick={() => stepZoom(-1)}>
              <ZoomOut size={15} aria-hidden />
            </button>
            <button className="tb zoom-pct" aria-label={`Zoom ${Math.round(zoom * 100)} percent, reset to 100`} title="Back to 100%  ⌥⌘0" onClick={() => useUI.getState().setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button className="tb" aria-label="Zoom in" title="Zoom in  ⌥⌘=" disabled={zoom >= 2} onClick={() => stepZoom(1)}>
              <ZoomIn size={15} aria-hidden />
            </button>
          </>
        )}
        {page && !mini && (
          <button
            className="tb"
            aria-label={split ? 'Close split view' : 'Split view'}
            title={split ? 'Close split view, keeping the page you are in' : 'Open a page beside this one  ⌥⌘\\'}
            aria-pressed={!!split}
            onClick={() => closeOrSplit(id, split)}
          >
            <Columns2 size={15} aria-hidden />
          </button>
        )}
        <button className="tb" aria-label={mini ? 'Show panel' : 'Minimise'} title={mini ? 'Show panel  Esc' : 'Minimise'} aria-pressed={mini} onClick={() => setMini(!mini)}>
          {mini ? <PanelBottomOpen size={15} aria-hidden /> : <PanelBottomClose size={15} aria-hidden />}
        </button>
        <button className="tb" aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen  Esc' : 'Full screen'} aria-pressed={full} onClick={() => toggleFull(!full)}>
          {full ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
        </button>
      </div>
      {mini && (
        <button className="mini-pill" onClick={() => setMini(false)}>
          <PanelBottomOpen size={15} aria-hidden />
          Show panel
        </button>
      )}
    </>
  )
}

/** Split view on: pick a page to show beside. Off: keep the side you were working in. */
function closeOrSplit(id?: string, split?: string) {
  if (!id) return
  if (!split) return useUI.getState().setBeside(true)
  const keep = useUI.getState().activePage === split ? split : id
  goExact(`/page/${keep}`)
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
