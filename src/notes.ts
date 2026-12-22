import { useLiveQuery } from 'dexie-react-hooks'
import { db, getSetting, setSetting, uid, type ListItem, type NoteColor, type QuickNote } from './db'
import { useUI } from './store'

export interface Draft {
  title: string
  body: string
  items: ListItem[] | null
  color: NoteColor | null
  labels: string[]
  pinned: boolean
}

export const emptyDraft = (checklist = false, labels: string[] = []): Draft => ({
  title: '',
  body: '',
  items: checklist ? [] : null,
  color: null,
  labels,
  pinned: false,
})

export function isEmpty(d: Pick<Draft, 'title' | 'body' | 'items'>) {
  return !d.title.trim() && !d.body.trim() && !(d.items ?? []).some((i) => i.text.trim())
}

export const newItem = (text = ''): ListItem => ({ id: uid(), text, done: false })

/** Every quick note that is not in the trash, newest first. */
export function useNotes() {
  return useLiveQuery(async () => {
    const rows = await db.notes.filter((n) => !n.trashedAt).toArray()
    return rows.sort((a, b) => rankOf(b) - rankOf(a))
  }, [])
}

export const rankOf = (n: QuickNote) => n.order ?? n.createdAt

/** Moves a note just before or after another on the board; landing among pinned notes pins it, and the other way round. */
export async function placeNote(id: string, target: QuickNote, side: 'before' | 'after', list: QuickNote[]) {
  if (id === target.id) return
  const rest = list.filter((n) => n.id !== id)
  const i = rest.findIndex((n) => n.id === target.id)
  const above = side === 'before' ? rest[i - 1] : target
  const below = side === 'before' ? target : rest[i + 1]
  const order = above && below ? (rankOf(above) + rankOf(below)) / 2 : above ? rankOf(above) - 1 : rankOf(below!) + 1
  await db.notes.update(id, { order, pinned: target.pinned })
}

export function useTrashedNotes() {
  return useLiveQuery(async () => {
    const rows = await db.notes.filter((n) => !!n.trashedAt).toArray()
    return rows.sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0))
  }, [])
}

export async function addNote(d: Draft) {
  const now = Date.now()
  const note: QuickNote = {
    ...d,
    items: d.items ? d.items.filter((i) => i.text.trim()) : null,
    id: uid(),
    archived: false,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
  }
  await db.notes.add(note)
  return note
}

export async function saveNote(id: string, patch: Partial<QuickNote>, touch = true) {
  await db.notes.update(id, touch ? { ...patch, updatedAt: Date.now() } : patch)
}

const short = (n: QuickNote) => {
  const t = n.title.trim() || n.body.trim().split('\n')[0] || n.items?.[0]?.text || 'Untitled'
  return t.length > 40 ? `${t.slice(0, 40)}…` : t
}

export async function trashNote(n: QuickNote) {
  await db.notes.update(n.id, { trashedAt: Date.now() })
  useUI.getState().showToast({
    text: `Moved “${short(n)}” to the trash`,
    action: { label: 'Undo', run: () => void db.notes.update(n.id, { trashedAt: null }) },
  })
}

export async function archiveNote(n: QuickNote, archived = !n.archived) {
  await db.notes.update(n.id, { archived, pinned: archived ? false : n.pinned })
  useUI.getState().showToast({
    text: archived ? 'Note archived' : 'Note moved back to your notes',
    action: { label: 'Undo', run: () => void db.notes.update(n.id, { archived: n.archived, pinned: n.pinned }) },
  })
}

export async function restoreNote(id: string) {
  await db.notes.update(id, { trashedAt: null })
}

export function deleteNoteForever(n: QuickNote) {
  useUI.getState().ask({
    title: 'Delete forever?',
    body: `“${short(n)}” will be deleted. This cannot be undone.`,
    confirm: 'Delete forever',
    onConfirm: () => db.notes.delete(n.id),
  })
}

export async function copyNote(n: QuickNote) {
  await addNote({
    title: n.title,
    body: n.body,
    items: n.items ? n.items.map((i) => ({ ...i, id: uid() })) : null,
    color: n.color,
    labels: [...n.labels],
    pinned: false,
  })
  useUI.getState().showToast({ text: 'Copy made' })
}

/** Switch between text and checklist: lines become items, items become lines. */
export function convert(d: Draft): Pick<Draft, 'body' | 'items'> {
  if (d.items) return { body: d.items.map((i) => i.text).join('\n'), items: null }
  const lines = d.body.split('\n').map((l) => l.trim()).filter(Boolean)
  return { body: '', items: lines.map((l) => newItem(l)) }
}

/* ---------- Labels: a list kept in settings, so a label with no notes still shows ---------- */

export function useLabels() {
  return useLiveQuery(() => getSetting<string[]>('labels', []), []) ?? []
}

const sortLabels = (l: string[]) => [...new Set(l)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))

export async function addLabel(name: string) {
  const t = name.trim()
  if (!t) return
  const labels = await getSetting<string[]>('labels', [])
  if (labels.some((l) => l.toLowerCase() === t.toLowerCase())) return
  await setSetting('labels', sortLabels([...labels, t]))
}

export async function renameLabel(from: string, to: string) {
  const t = to.trim()
  if (!t || t === from) return
  const labels = await getSetting<string[]>('labels', [])
  await db.transaction('rw', db.settings, db.notes, async () => {
    await setSetting('labels', sortLabels(labels.map((l) => (l === from ? t : l))))
    await db.notes
      .filter((n) => n.labels.includes(from))
      .modify((n) => {
        n.labels = [...new Set(n.labels.map((l) => (l === from ? t : l)))]
      })
  })
}

export async function removeLabel(name: string) {
  const labels = await getSetting<string[]>('labels', [])
  await db.transaction('rw', db.settings, db.notes, async () => {
    await setSetting('labels', labels.filter((l) => l !== name))
    await db.notes
      .filter((n) => n.labels.includes(name))
      .modify((n) => {
        n.labels = n.labels.filter((l) => l !== name)
      })
  })
}
