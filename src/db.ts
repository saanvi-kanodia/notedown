import Dexie, { type Table } from 'dexie'
import type { JSONContent } from '@tiptap/react'
import { trackChanges } from './sync/track'

export type Kind = 'notebook' | 'section' | 'page'
export type Paper = 'plain' | 'lined' | 'grid' | 'dotted'

/** A notebook, a section or a page. Pages can nest under pages. */
export interface TreeNode {
  id: string
  kind: Kind
  parentId: string | null
  title: string
  color?: string
  /** Pages only: the paper behind the text. Plain when unset. */
  paper?: Paper
  order: number
  createdAt: number
  updatedAt: number
  /** Set on the item the user deleted. Its children are hidden with it. */
  trashedAt?: number | null
  /** Set on the item the user archived. Its children go to the archive with it. Unset on notes from before the archive. */
  archivedAt?: number | null
}

export interface Doc {
  id: string
  content: JSONContent | null
  text: string
  updatedAt: number
}

export interface FileRow {
  id: string
  blob: Blob
  name: string
  type: string
  createdAt: number
}

/** A Keep-style quick note: text or a checklist, on the Quick notes board. */
export interface ListItem {
  id: string
  text: string
  done: boolean
}

export interface QuickNote {
  id: string
  title: string
  body: string
  /** Set when the note is a checklist; body is then unused. */
  items: ListItem[] | null
  color: NoteColor | null
  labels: string[]
  pinned: boolean
  archived: boolean
  trashedAt: number | null
  createdAt: number
  updatedAt: number
  /** Place on the board, highest first. Unset means its createdAt, so new notes come first. */
  order?: number
}

export const NOTE_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'grey'] as const
export type NoteColor = (typeof NOTE_COLORS)[number]

/** Ink drawn straight on a page, kept apart from the page's text. Strokes are in page pixels. */
export const STICKY_COLORS = ['yellow', 'pink', 'green', 'blue', 'orange', 'purple'] as const
export type StickyColor = (typeof STICKY_COLORS)[number]

/** A sticky note on a page. x is from the page's centre line, y from the top of the writing, in page pixels. */
export interface Sticky {
  id: string
  pageId: string
  x: number
  y: number
  w: number
  h: number
  color: StickyColor
  text: string
  createdAt: number
}

export interface PageInk {
  id: string
  strokes: unknown[]
  updatedAt: number
}

export interface Setting {
  key: string
  value: unknown
}

class NoteDB extends Dexie {
  nodes!: Table<TreeNode, string>
  docs!: Table<Doc, string>
  files!: Table<FileRow, string>
  settings!: Table<Setting, string>
  notes!: Table<QuickNote, string>
  inks!: Table<PageInk, string>
  stickies!: Table<Sticky, string>

  constructor() {
    super('notedown')
    this.version(1).stores({
      nodes: 'id, parentId, kind',
      docs: 'id',
      files: 'id',
      settings: 'key',
    })
    this.version(2).stores({ notes: 'id, createdAt' })
    this.version(3).stores({ inks: 'id' })
    this.version(4).stores({ stickies: 'id, pageId' })
    // Sync, when someone signs in, needs to know which records changed.
    this.use(trackChanges)
  }
}

export const db = new NoteDB()
export const uid = () => crypto.randomUUID()

export const NOTEBOOK_COLORS = ['#E0795F', '#4F86C6', '#5B9A5B', '#7A6BC2', '#C25B8C', '#C99A2E', '#3FA3A3', '#8A8A8A']

const childKind: Record<Kind, Kind> = { notebook: 'section', section: 'page', page: 'page' }

export function defaultTitle(kind: Kind) {
  return kind === 'notebook' ? 'New notebook' : kind === 'section' ? 'New section' : ''
}

export async function createNode(kind: Kind, parentId: string | null, title = defaultTitle(kind), color?: string) {
  const siblings = await db.nodes.filter((n) => n.parentId === parentId).toArray()
  const order = siblings.reduce((m, n) => Math.max(m, n.order), 0) + 1
  const now = Date.now()
  let c = color
  if (!c && kind !== 'page') {
    const used = siblings.length
    c = NOTEBOOK_COLORS[used % NOTEBOOK_COLORS.length]
  }
  const node: TreeNode = { id: uid(), kind, parentId, title, color: c, order, createdAt: now, updatedAt: now, trashedAt: null }
  await db.transaction('rw', db.nodes, db.docs, async () => {
    await db.nodes.add(node)
    if (kind === 'page') await db.docs.add({ id: node.id, content: null, text: '', updatedAt: now })
  })
  return node
}

/** Where an item may go: pages into sections or pages, sections into notebooks, notebooks at the top. */
export function canHold(parent: TreeNode | null, kind: Kind) {
  if (kind === 'notebook') return parent === null
  if (kind === 'section') return parent?.kind === 'notebook'
  return parent?.kind === 'section' || parent?.kind === 'page'
}

/**
 * Puts an item under a parent, before the sibling given (or at the end), and numbers the siblings again.
 * Leaves updatedAt alone: moving a page is not editing it.
 */
export async function moveNode(id: string, parentId: string | null, beforeId: string | null) {
  await db.transaction('rw', db.nodes, async () => {
    const node = await db.nodes.get(id)
    if (!node) return
    const siblings = (await db.nodes.filter((n) => n.parentId === parentId && n.id !== id && !n.trashedAt).toArray()).sort((a, b) => a.order - b.order)
    const at = beforeId ? siblings.findIndex((n) => n.id === beforeId) : -1
    siblings.splice(at < 0 ? siblings.length : at, 0, { ...node, parentId })
    await Promise.all(siblings.map((n, i) => db.nodes.update(n.id, n.id === id ? { parentId, order: i + 1 } : { order: i + 1 })))
  })
}

export function childKindOf(kind: Kind) {
  return childKind[kind]
}

export async function renameNode(id: string, title: string) {
  await db.nodes.update(id, { title, updatedAt: Date.now() })
}

export async function trashNode(id: string) {
  await db.nodes.update(id, { trashedAt: Date.now() })
}

export async function restoreNode(id: string) {
  await db.nodes.update(id, { trashedAt: null })
}

export async function setArchived(id: string, archivedAt: number | null) {
  await db.nodes.update(id, { archivedAt })
}

export function descendantsOf(id: string, all: TreeNode[]) {
  const byParent = new Map<string, TreeNode[]>()
  for (const n of all) {
    if (!n.parentId) continue
    const list = byParent.get(n.parentId) ?? []
    list.push(n)
    byParent.set(n.parentId, list)
  }
  const out: TreeNode[] = []
  const stack = [id]
  const seen = new Set(stack)
  while (stack.length) {
    const cur = stack.pop()!
    for (const c of byParent.get(cur) ?? []) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      out.push(c)
      stack.push(c.id)
    }
  }
  return out
}

/** Brings several items back at once, so a long list does not redraw after each. */
export async function restoreNodes(ids: string[]) {
  await db.transaction('rw', db.nodes, async () => void (await Promise.all(ids.map(restoreNode))))
}

/** Deletes items and everything inside them, for good. */
export async function purgeNodes(roots: string[]) {
  const all = await db.nodes.toArray()
  const ids = [...new Set(roots.flatMap((id) => [id, ...descendantsOf(id, all).map((n) => n.id)]))]
  await db.transaction('rw', [db.nodes, db.docs, db.inks, db.stickies], async () => {
    await db.nodes.bulkDelete(ids)
    await db.docs.bulkDelete(ids)
    await db.inks.bulkDelete(ids)
    await db.stickies.where('pageId').anyOf(ids).delete()
  })
}

export const purgeNode = (id: string) => purgeNodes([id])

export async function emptyTrash() {
  await purgeNodes((await db.nodes.filter((n) => !!n.trashedAt).toArray()).map((n) => n.id))
  await db.notes.filter((n) => !!n.trashedAt).delete()
}

/**
 * Two devices can each move a page into the other's, and together that makes a ring that never reaches a notebook.
 * Finds each ring and says where to put one of its items to open it: always the same one, so every device agrees.
 */
export function ringsIn(all: TreeNode[]) {
  const byId = new Map(all.map((n) => [n.id, n]))
  const clear = new Set<string>()
  const moves: { id: string; parentId: string | null }[] = []
  const ringed = new Set<string>()
  for (const n of all) {
    const trail: string[] = []
    const on = new Set<string>()
    let cur: TreeNode | undefined = n
    while (cur && !clear.has(cur.id) && !on.has(cur.id)) {
      on.add(cur.id)
      trail.push(cur.id)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    if (cur && on.has(cur.id)) {
      const ring = trail.slice(trail.indexOf(cur.id))
      ring.forEach((id) => ringed.add(id))
      moves.push({ id: ring.sort()[0], parentId: null })
    }
    trail.forEach((id) => clear.add(id))
  }
  if (!moves.length) return moves
  const first = (kind: Kind) =>
    all.filter((n) => n.kind === kind && !n.trashedAt && !n.archivedAt && !ringed.has(n.id)).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))[0]?.id ?? null
  return moves.map((m) => {
    const kind = byId.get(m.id)!.kind
    return { ...m, parentId: kind === 'page' ? first('section') : kind === 'section' ? first('notebook') : null }
  })
}

/** True when the node or one of its ancestors is in the trash. */
export function isHidden(n: TreeNode, byId: Map<string, TreeNode>) {
  let cur: TreeNode | undefined = n
  while (cur) {
    if (cur.trashedAt) return true
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return false
}

/** The outermost archived item at or above this one: what to take out of the archive to bring it back. */
export function archivedRoot(n: TreeNode, byId: Map<string, TreeNode>) {
  let root: TreeNode | undefined
  for (let cur: TreeNode | undefined = n; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) if (cur.archivedAt) root = cur
  return root
}

export function pathOf(n: TreeNode, byId: Map<string, TreeNode>) {
  const out: TreeNode[] = []
  let cur = n.parentId ? byId.get(n.parentId) : undefined
  while (cur) {
    out.unshift(cur)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return out
}

export function sectionOf(n: TreeNode, byId: Map<string, TreeNode>) {
  let cur: TreeNode | undefined = n
  while (cur && cur.kind !== 'section') cur = cur.parentId ? byId.get(cur.parentId) : undefined
  return cur
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key)
  return (row?.value as T) ?? fallback
}

export async function setSetting(key: string, value: unknown) {
  await db.settings.put({ key, value })
}

/** First run: one notebook with a short page to start from. */
export async function seedIfEmpty() {
  const seeded = await getSetting('seeded', false)
  if (seeded) return
  const count = await db.nodes.count()
  if (count === 0) {
    const nb = await createNode('notebook', null, 'Personal', '#E0795F')
    const sec = await createNode('section', nb.id, 'Notes', '#E0795F')
    const page = await createNode('page', sec.id, 'Start here')
    const content: JSONContent = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Type / on a new line for headings, checklists, toggles, tables, callouts and code.' }] },
        {
          type: 'taskList',
          content: [
            ['Press ⌘K to search and jump between pages', false],
            ['Pick a theme in Settings', false],
            ['Move this page to the trash when you are done', false],
          ].map(([text, checked]) => ({
            type: 'taskItem',
            attrs: { checked },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: text as string }] }],
          })),
        },
      ],
    }
    await db.docs.put({ id: page.id, content, text: 'Type / on a new line for headings, checklists, toggles, tables, callouts and code.', updatedAt: Date.now() })
  }
  await setSetting('seeded', true)
}
