import type { Editor, JSONContent } from '@tiptap/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AlignJustify, Check, FilePlus2, Grid3x3, Grip, MoreHorizontal, Square, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { moveToTrash, newChild } from '../actions'
import { db, pathOf, renameNode, type Paper, type TreeNode } from '../db'
import type { Tree } from '../data'
import { PageEditor, type SaveState } from '../editor/Editor'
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

export function PageView({ id, tree }: { id: string; tree: Tree }) {
  const node = tree.byId.get(id)
  // Read the stored document once per page; the editor owns it after that.
  // Tag the result with its id: while switching pages the hook briefly returns the old page.
  const loaded = useLiveQuery(async () => ({ id, doc: await db.docs.get(id) }), [id], null)
  const doc = loaded && loaded.id === id ? loaded.doc : null

  if (!node || node.kind !== 'page' || !tree.visible(node)) {
    return (
      <div className="sheet">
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
  return <LoadedPage key={id} node={node} tree={tree} content={doc?.content ?? null} />
}

function LoadedPage({ node, tree, content }: { node: TreeNode; tree: Tree; content: JSONContent | null }) {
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

  const minutes = Math.max(1, Math.round(save.words / 220))
  return (
    <article className="sheet" data-paper={paper === 'plain' ? undefined : paper} aria-label={node.title || 'Untitled'}>
      <PageEditor
        header={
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
          <button className="tb" aria-label="More" aria-haspopup="menu" onClick={(e) => setMenuAt(menuAt ? null : e.currentTarget)}>
            <MoreHorizontal size={16} aria-hidden />
          </button>
          {menuAt && (
            <Menu
              anchor={menuAt}
              onClose={() => setMenuAt(null)}
              items={[
                { label: 'New subpage', icon: <FilePlus2 size={15} aria-hidden />, run: () => void newChild(node) },
                'sep',
                { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => moveToTrash(node, node.id) },
              ]}
            />
          )}
        </div>
        }
        pageId={node.id}
        content={content}
        onSave={onSave}
        onState={setSave}
        editorRef={editorRef}
        title={<TitleInput node={node} onEnter={() => {
              const ed = editorRef.current
              if (!ed) return
              ed.commands.setTextSelection(1)
              ed.view.focus()
            }} />}
      />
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
    </article>
  )
}

function TitleInput({ node, onEnter }: { node: TreeNode; onEnter: () => void }) {
  const [value, setValue] = useState(node.title)
  const ref = useRef<HTMLTextAreaElement>(null)
  const timer = useRef<number | undefined>(undefined)

  // A brand new page starts with the cursor in its title.
  useEffect(() => {
    if (!node.title && Date.now() - node.createdAt < 5000) ref.current?.focus()
  }, [node.title, node.createdAt])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = el.scrollHeight + 'px'
  }, [value, node.paper])

  useEffect(() => () => window.clearTimeout(timer.current), [])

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
