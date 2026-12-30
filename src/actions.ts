import type { JSONContent } from '@tiptap/react'
import { createNode, db, purgeNode, restoreNode, sectionOf, trashNode, type TreeNode } from './db'
import { go, goExact, openPages, useUI } from './store'

/** New page in the section you are in, else the first section; makes one if there is none. It can start with writing in it. */
export async function newPage(currentPageId?: string, start?: { title: string; content: JSONContent; text: string }) {
  const all = await db.nodes.toArray()
  const byId = new Map(all.map((n) => [n.id, n]))
  let section: TreeNode | undefined
  if (currentPageId) {
    const cur = byId.get(currentPageId)
    if (cur) section = sectionOf(cur, byId)
  }
  if (!section || section.trashedAt) {
    const live = all.filter((n) => !n.trashedAt)
    const notebooks = live.filter((n) => n.kind === 'notebook').sort((a, b) => a.order - b.order)
    for (const nb of notebooks) {
      section = live.filter((n) => n.kind === 'section' && n.parentId === nb.id).sort((a, b) => a.order - b.order)[0]
      if (section) break
    }
    if (!section) {
      const nb = notebooks[0] ?? (await createNode('notebook', null, 'Personal', '#E0795F'))
      section = await createNode('section', nb.id, 'Notes', nb.color)
    }
  }
  const page = await createNode('page', section.id, start?.title)
  if (start) await db.docs.put({ id: page.id, content: start.content, text: start.text, updatedAt: page.updatedAt })
  const ui = useUI.getState()
  ui.toggle(section.id, true)
  if (section.parentId) ui.toggle(section.parentId, true)
  go(`/page/${page.id}`)
  return page
}

export async function newChild(parent: TreeNode) {
  const kind = parent.kind === 'notebook' ? 'section' : 'page'
  const node = await createNode(kind, parent.id, kind === 'section' ? 'New section' : '')
  useUI.getState().toggle(parent.id, true)
  if (kind === 'page') go(`/page/${node.id}`)
  else useUI.getState().setRenaming(node.id)
  return node
}

export async function newNotebook() {
  const nb = await createNode('notebook', null)
  const sec = await createNode('section', nb.id, 'Notes', nb.color)
  useUI.getState().toggle(nb.id, true)
  useUI.getState().setRenaming(nb.id)
  return { nb, sec }
}

const kindName = { notebook: 'notebook', section: 'section', page: 'page' }

/** Pages go straight to the trash with an undo; notebooks and sections ask first. */
export function moveToTrash(node: TreeNode, currentPageId?: string) {
  const ui = useUI.getState()
  const label = node.title || 'Untitled'
  const run = async () => {
    await trashNode(node.id)
    // Pages you have open that went with it close; in split view the other page stays.
    const open = openPages()
    if (currentPageId && !open.includes(currentPageId)) open.push(currentPageId)
    if (open.length) {
      const all = await db.nodes.toArray()
      const byId = new Map(all.map((n) => [n.id, n]))
      const inside = (id: string) => {
        for (let cur = byId.get(id); cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) if (cur.id === node.id) return true
        return false
      }
      const left = open.filter((id) => !inside(id))
      if (left.length < open.length) {
        if (left.length) goExact(`/page/${left[0]}`)
        else go('/')
      }
    }
    ui.showToast({ text: `Moved “${label}” to the trash`, action: { label: 'Undo', run: () => void restoreNode(node.id) } })
  }
  if (node.kind === 'page') return void run()
  ui.ask({
    title: `Move this ${kindName[node.kind]} to the trash?`,
    body: `“${label}” and everything in it go to the trash. You can restore them from there.`,
    confirm: 'Move to trash',
    onConfirm: run,
  })
}

export function deleteForever(node: TreeNode) {
  useUI.getState().ask({
    title: 'Delete forever?',
    body: `“${node.title || 'Untitled'}” and everything in it will be deleted. This cannot be undone.`,
    confirm: 'Delete forever',
    onConfirm: () => purgeNode(node.id),
  })
}
