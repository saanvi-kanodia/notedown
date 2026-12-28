import type { Editor, JSONContent } from '@tiptap/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AlignJustify, ArrowLeft, Blend, Check, Columns2, Download, FileCode2, FilePlus2, FileText, Grid3x3, Grip, Info, MoreHorizontal, MoreVertical, PenLine, Pencil, Search, Square, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { moveToTrash, newChild } from '../actions'
import { db, pathOf, renameNode, type Paper, type TreeNode } from '../db'
import type { Tree } from '../data'
import { PageEditor, type SaveState } from '../editor/Editor'
import { useFind } from '../editor/find'
import { useInkMode } from '../editor/pageink'
import { usePen } from '../editor/drawing'
import { go, goExact, useIsMobile, usePageZoom, useScrollHide, useUI } from '../store'
import { exportPage, type ExportFormat } from '../export'
import { Menu } from './Popups'

const PAPERS: { id: Paper; label: string; icon: React.ReactNode }[] = [
  { id: 'plain', label: 'Plain', icon: <Square size={15} aria-hidden /> },
  { id: 'lined', label: 'Lined', icon: <AlignJustify size={15} aria-hidden /> },
  { id: 'grid', label: 'Grid', icon: <Grid3x3 size={15} aria-hidden /> },
  { id: 'dotted', label: 'Dotted', icon: <Grip size={15} aria-hidden /> },
]

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
/** Today: just the time. Earlier: the date and the time. */
const when = (t: number) =>
  new Date(t).toDateString() === new Date().toDateString()
    ? time(t)
    : new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

/** In split view, the page left open when this side closes. */
type Props = { id: string; tree: Tree; other?: string }

export function PageView({ id, tree, other }: Props) {
  const node = tree.byId.get(id)
  // Read the stored document once per page; the editor owns it after that.
  // Tag the result with its id: while switching pages the hook briefly returns the old page.
  const loaded = useLiveQuery(async () => ({ id, doc: await db.docs.get(id) }), [id], null)
  const doc = loaded && loaded.id === id ? loaded.doc : null

  if (!node || node.kind !== 'page' || !tree.visible(node)) {
    return (
      <div className="sheet" data-page={id}>
        {other && <CloseSide other={other} />}
        <div className="view">
          <h1>This page is not here</h1>
          <p className="muted">It may be in the trash, or it was deleted.</p>
          <p>
            <a href="#/trash">Open the trash</a>
          </p>
        </div>
      </div>
    )
  }
  if (!loaded || loaded.id !== id) return <div className="sheet" aria-busy="true" />
  return <LoadedPage key={id} node={node} tree={tree} content={doc?.content ?? null} other={other} />
}

/** Glass on: the background shows through the page. Off: the page is solid, for reading and writing without it. */
function GlassToggle() {
  const glass = useUI((s) => s.glass)
  return (
    <button
      className="tb paper-btn glass-btn"
      aria-pressed={glass}
      aria-label={glass ? 'Pages are glass. Make them solid' : 'Pages are solid. Make them glass'}
      title={glass ? 'Make pages solid' : 'Use frosted glass background'}
      onClick={() => useUI.getState().setGlass(!glass)}
    >
      {glass ? <Blend size={15} aria-hidden /> : <Square size={15} aria-hidden />}
      {glass ? 'Glass' : 'Solid'}
    </button>
  )
}

/** Closes this side of a split, leaving the other page on its own. */
function CloseSide({ other }: { other: string }) {
  return (
    <button className="tb split-x" aria-label="Close this side" title="Close this side" onClick={() => goExact(`/page/${other}`)}>
      <X size={16} aria-hidden />
    </button>
  )
}

function LoadedPage({ node, tree, content, other }: { node: TreeNode; tree: Tree; content: JSONContent | null; other?: string }) {
  const mobile = useIsMobile()
  const active = useUI((s) => s.activePage === node.id)
  const glass = useUI((s) => s.glass)
  const inking = useInkMode((s) => s.page === node.id)
  // On mobile, pages open in clean reading mode by default; only a brand-new blank page starts in edit mode.
  const [editing, setEditing] = useState(() => !node.title && Date.now() - node.createdAt < 5000)
  const fabHidden = useScrollHide(mobile && !editing && !inking)
  const [showInfo, setShowInfo] = useState(false)
  // The page that opens last is the one you are working in, until you click the other.
  useEffect(() => {
    useUI.getState().setActivePage(node.id)
    return () => {
      if (useUI.getState().activePage === node.id) useUI.getState().setActivePage(null)
    }
  }, [node.id])
  const touch = () => useUI.getState().setActivePage(node.id)
  const zoom = usePageZoom(node.id)
  const [save, setSave] = useState<SaveState>({ status: 'saved', at: null, words: 0 })
  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null)
  const [paperAt, setPaperAt] = useState<HTMLElement | null>(null)
  const paper = node.paper ?? 'plain'
  const editorRef = useRef<Editor | null>(null)
  const path = pathOf(node, tree.byId)

  const onSave = async (json: JSONContent, text: string) => {
    const now = Date.now()
    await db.transaction('rw', db.docs, db.nodes, async () => {
      await db.docs.put({ id: node.id, content: json, text, updatedAt: now })
      await db.nodes.update(node.id, { updatedAt: now })
    })
  }

  const startMobileEdit = () => {
    setEditing(true)
    requestAnimationFrame(() => {
      const ed = editorRef.current
      if (ed && !ed.isDestroyed) {
        ed.setEditable(true)
        ed.commands.focus('end')
      }
    })
  }

  const startInkMode = () => {
    const pen = usePen.getState()
    if (pen.tool === 'select') pen.set({ tool: 'pen' })
    useInkMode.getState().set(node.id)
  }

  const minutes = Math.max(1, Math.round(save.words / 220))
  const currentTheme = document.documentElement.dataset.theme ?? 'forest'
  const isPlainTheme = currentTheme === 'white' || currentTheme === 'dark'

  const download = (format: ExportFormat) => {
    const live = editorRef.current && !editorRef.current.isDestroyed ? editorRef.current.getJSON() : content
    void exportPage(node, format, live, tree.byId)
  }

  const exportItems = [
    { heading: 'Download' },
    { label: 'Download as PDF', icon: <Download size={15} aria-hidden />, run: () => download('pdf') },
    { label: 'Download as Markdown', icon: <FileText size={15} aria-hidden />, run: () => download('markdown') },
    { label: 'Download as HTML', icon: <FileCode2 size={15} aria-hidden />, run: () => download('html') },
  ]

  const mobileMenuItems = [
    { label: 'Find in page', icon: <Search size={15} aria-hidden />, run: () => useFind.getState().show(node.id, false, '') },
    { label: 'Draw on page', icon: <PenLine size={15} aria-hidden />, run: startInkMode },
    { label: 'New subpage', icon: <FilePlus2 size={15} aria-hidden />, run: () => void newChild(node) },
    'sep' as const,
    ...exportItems,
    'sep' as const,
    { heading: 'Paper' },
    ...PAPERS.map((p) => ({
      label: p.label,
      icon: p.icon,
      checked: p.id === paper,
      run: () => void db.nodes.update(node.id, { paper: p.id }),
    })),
    ...(!isPlainTheme
      ? [
          'sep' as const,
          {
            label: glass ? 'Make page solid' : 'Use glass background',
            icon: glass ? <Square size={15} aria-hidden /> : <Blend size={15} aria-hidden />,
            run: () => useUI.getState().setGlass(!glass),
          },
        ]
      : []),
    'sep' as const,
    { label: 'Page details', icon: <Info size={15} aria-hidden />, run: () => setShowInfo(true) },
    { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => moveToTrash(node, node.id) },
  ]

  const goBack = () => {
    go('/')
  }

  return (
    <article
      className={`sheet${other && active ? ' active' : ''}${mobile ? ' m-page-sheet' : ''}`}
      data-page={node.id}
      data-paper={paper === 'plain' ? undefined : paper}
      aria-label={node.title || 'Untitled'}
      style={{ '--zoom': mobile ? 1 : zoom } as React.CSSProperties}
      onPointerDownCapture={touch}
      onFocusCapture={touch}
    >
      <PageEditor
        mobile={mobile}
        editing={editing}
        onDoneEditing={() => setEditing(false)}
        onMobileMore={(anchor) => setMenuAt(menuAt ? null : anchor)}
        header={
          mobile ? (
            <div className="m-page-bar">
              <button className="m-bar-btn" aria-label="Back to home" onClick={goBack}>
                <ArrowLeft size={21} aria-hidden />
              </button>
              <span className="m-page-title">{node.title || 'Untitled'}</span>
              <button
                className="m-bar-btn"
                aria-label="Find in page"
                onClick={() => useFind.getState().show(node.id, false, '')}
              >
                <Search size={19} aria-hidden />
              </button>
              <button
                className="m-bar-btn"
                aria-label="More options"
                aria-haspopup="menu"
                onClick={(e) => setMenuAt(menuAt ? null : e.currentTarget)}
              >
                <MoreVertical size={20} aria-hidden />
              </button>
            </div>
          ) : (
            <div className="page-top">
              <nav className="crumbs" aria-label="Breadcrumb">
                {path.map((p) => (
                  <span key={p.id} style={{ display: 'contents' }}>
                    {p.kind === 'page' ? <a href={`#/page/${p.id}`}>{p.title || 'Untitled'}</a> : <span>{p.title}</span>}
                    <span aria-hidden>/</span>
                  </span>
                ))}
                <span className="here" aria-current="page">
                  {node.title || 'Untitled'}
                </span>
              </nav>
              <span className="edited">
                Edited {when(save.at ?? node.updatedAt)}
              </span>
              <button
                className="tb paper-btn"
                title="Change the paper behind this page"
                aria-haspopup="menu"
                aria-expanded={!!paperAt}
                onClick={(e) => setPaperAt(paperAt ? null : e.currentTarget)}
              >
                {PAPERS.find((p) => p.id === paper)!.icon}
                {PAPERS.find((p) => p.id === paper)!.label} paper
              </button>
              {paperAt && (
                <Menu
                  anchor={paperAt}
                  onClose={() => setPaperAt(null)}
                  items={PAPERS.map((p) => ({
                    label: p.label,
                    icon: p.icon,
                    checked: p.id === paper,
                    run: () => void db.nodes.update(node.id, { paper: p.id }),
                  }))}
                />
              )}
              <GlassToggle />
              <button className="tb" aria-label="More" aria-haspopup="menu" onClick={(e) => setMenuAt(menuAt ? null : e.currentTarget)}>
                <MoreHorizontal size={16} aria-hidden />
              </button>
              {other && <CloseSide other={other} />}
            </div>
          )
        }
        pageId={node.id}
        content={content}
        onSave={onSave}
        onState={setSave}
        editorRef={editorRef}
        title={
          <TitleInput
            node={node}
            readOnly={mobile && !editing}
            onEnter={() => {
              const ed = editorRef.current
              if (!ed) return
              ed.commands.setTextSelection(1)
              ed.view.focus()
            }}
          />
        }
      />
      {menuAt && (
        <Menu
          anchor={menuAt}
          onClose={() => setMenuAt(null)}
          items={
            mobile
              ? mobileMenuItems
              : [
                  { label: 'New subpage', icon: <FilePlus2 size={15} aria-hidden />, run: () => void newChild(node) },
                  ...(other ? [] : [{ label: 'Open a page beside this', icon: <Columns2 size={15} aria-hidden />, run: () => useUI.getState().setBeside(true) }]),
                  'sep',
                  ...exportItems,
                  'sep',
                  { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => moveToTrash(node, node.id) },
                ]
          }
        />
      )}
      {mobile && !editing && !inking && (
        <button
          className={`m-fab${fabHidden ? ' hidden' : ''}`}
          aria-label="Edit page"
          title="Edit page"
          aria-hidden={fabHidden || undefined}
          tabIndex={fabHidden ? -1 : undefined}
          onClick={startMobileEdit}
        >
          <Pencil size={22} aria-hidden />
        </button>
      )}
      {showInfo &&
        createPortal(
          <div
            className="overlay"
            onMouseDown={(e) => e.target === e.currentTarget && setShowInfo(false)}
            onKeyDown={(e) => e.key === 'Escape' && setShowInfo(false)}
          >
            <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="page-info-title">
              <h2 id="page-info-title">{node.title || 'Untitled'}</h2>
              <div className="m-info-list">
                {path.length > 0 && (
                  <div className="m-info-row">
                    <span className="muted">Location</span>
                    <span>{path.map((p) => p.title || 'Untitled').join(' / ')}</span>
                  </div>
                )}
                <div className="m-info-row">
                  <span className="muted">Status</span>
                  <span>{save.status === 'saving' ? 'Saving…' : save.status === 'error' ? 'Not saved' : 'Saved'}</span>
                </div>
                <div className="m-info-row">
                  <span className="muted">Last edited</span>
                  <span>{when(save.at ?? node.updatedAt)}</span>
                </div>
                <div className="m-info-row">
                  <span className="muted">Words</span>
                  <span>{save.words} ({minutes} min read)</span>
                </div>
              </div>
              <div className="actions">
                <button className="ghost" onClick={() => setShowInfo(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
      {!mobile && (
        <footer className="page-foot">
          <span className="saved" role="status">
            {save.status === 'saving' ? (
              'Saving'
            ) : save.status === 'error' ? (
              <span style={{ color: 'var(--danger)' }}>Not saved. Check browser storage.</span>
            ) : (
              <>
                <Check size={14} aria-hidden />
                Saved
              </>
            )}
          </span>
          <span>{save.words} words</span>
          <span>{minutes} min read</span>
        </footer>
      )}
    </article>
  )
}

function TitleInput({ node, readOnly = false, onEnter }: { node: TreeNode; readOnly?: boolean; onEnter: () => void }) {
  const [value, setValue] = useState(node.title)
  const ref = useRef<HTMLTextAreaElement>(null)
  const timer = useRef<number | undefined>(undefined)

  // A brand new page starts with the cursor in its title.
  useEffect(() => {
    if (!readOnly && !node.title && Date.now() - node.createdAt < 5000) ref.current?.focus()
  }, [node.title, node.createdAt, readOnly])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = el.scrollHeight + 'px'
  }, [value, node.paper, readOnly])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  if (readOnly) {
    return <h1 className="title-input title-read">{value || 'Untitled'}</h1>
  }

  return (
    <textarea
      ref={ref}
      className="title-input"
      rows={1}
      value={value}
      placeholder="Untitled"
      aria-label="Page title"
      onChange={(e) => {
        const v = e.target.value.replace(/\n/g, '')
        setValue(v)
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => void renameNode(node.id, v.trim()), 300)
      }}
      onBlur={() => {
        window.clearTimeout(timer.current)
        if (value.trim() !== node.title) void renameNode(node.id, value.trim())
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault()
          onEnter()
        }
      }}
    />
  )
}
