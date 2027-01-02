import { Archive, ArchiveRestore, ChevronRight, FileText, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { archive, moveToTrash, unarchive } from '../actions'
import type { Tree } from '../data'
import { archivedRoot, descendantsOf, isHidden, pathOf, type TreeNode } from '../db'
import { useIsMobile } from '../store'
import { kindIcon } from './Views'

/** The menu entry that archives an item, or takes it (or the notebook it was archived with) back out. */
export function archiveItem(node: TreeNode, tree: Tree) {
  const root = archivedRoot(node, tree.byId)
  if (!root) return { label: 'Archive', icon: <Archive size={15} aria-hidden />, run: () => void archive(node) }
  return {
    label: root.id === node.id ? 'Unarchive' : `Unarchive ${root.kind}`,
    icon: <ArchiveRestore size={15} aria-hidden />,
    run: () => void unarchive(root),
  }
}

/** Archived notebooks, sections and pages, at the top of the Archive. */
export function ArchivedNodes({ tree }: { tree: Tree }) {
  return (
    <section aria-label="Archived notebooks and pages">
      <h2 className="board-h">Notebooks and pages</h2>
      <div className="list">
        {tree.archived.map((n) => (
          <ArchivedRow key={n.id} node={n} tree={tree} />
        ))}
      </div>
    </section>
  )
}

/** A page opens; a notebook or section unfolds to show the pages in it. */
function ArchivedRow({ node, tree }: { node: TreeNode; tree: Tree }) {
  const mobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const name = node.title || 'Untitled'
  const where = (n: TreeNode) => pathOf(n, tree.byId).map((p) => p.title || 'Untitled').join(' / ')
  const pages = node.kind === 'page' ? [] : descendantsOf(node.id, tree.all).filter((n) => n.kind === 'page' && !isHidden(n, tree.byId))
  const from = where(node)
  const sub = [
    from && `From ${from}`,
    node.kind !== 'page' && `${pages.length} page${pages.length === 1 ? '' : 's'}`,
    `archived ${new Date(node.archivedAt ?? 0).toLocaleDateString([], { day: 'numeric', month: 'short' })}`,
  ]
    .filter(Boolean)
    .join(', ')
  const text = (
    <>
      <span className="lr-icon">{kindIcon(node)}</span>
      <span className="lr-text">
        <span className="lr-title">{name}</span>
        <span className="lr-sub">{sub}</span>
      </span>
    </>
  )
  return (
    <>
      <div className="list-row">
        {node.kind === 'page' ? (
          <a className="lr-open" href={`#/page/${node.id}`}>
            {text}
          </a>
        ) : (
          <button className="lr-open" aria-expanded={open} onClick={() => setOpen(!open)}>
            {text}
            <ChevronRight className="lr-fold" size={15} aria-hidden />
          </button>
        )}
        <button className="tb" aria-label={`Unarchive ${name}`} title="Unarchive" onClick={() => void unarchive(node)}>
          <ArchiveRestore size={16} aria-hidden />
          {!mobile && 'Unarchive'}
        </button>
        <button className="tb warn" aria-label={`Move ${name} to trash`} title="Move to trash" onClick={() => moveToTrash(node)}>
          <Trash2 size={16} aria-hidden />
        </button>
      </div>
      {open && pages.length === 0 && <p className="empty lr-inside">No pages.</p>}
      {open &&
        pages.map((p) => (
          <a key={p.id} className="list-row lr-inside" href={`#/page/${p.id}`}>
            <span className="lr-icon">
              <FileText size={17} aria-hidden />
            </span>
            <span className="lr-text">
              <span className="lr-title">{p.title || 'Untitled'}</span>
              <span className="lr-sub">{where(p)}</span>
            </span>
          </a>
        ))}
    </>
  )
}
