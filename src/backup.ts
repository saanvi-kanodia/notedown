import { db, type Doc, type FileRow, type PageInk, type QuickNote, type Sticky, type TreeNode } from './db'
import { go, useUI } from './store'

const APP = 'notedown'
const VERSION = 1

interface Backup {
  app: typeof APP
  version: number
  exportedAt: string
  nodes: TreeNode[]
  docs: Doc[]
  notes: QuickNote[]
  inks: PageInk[]
  stickies: Sticky[]
  settings: { key: string; value: unknown }[]
  /** Photos you added, as data URLs, so the file is plain text. */
  files: (Omit<FileRow, 'blob'> & { data: string })[]
}

const toDataUrl = (b: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader()
    r.onload = () => ok(r.result as string)
    r.onerror = () => fail(r.error)
    r.readAsDataURL(b)
  })

/** Saves everything (pages, ink, quick notes, settings, your photo) as one file in Downloads. */
export async function exportBackup() {
  const [nodes, docs, notes, inks, stickies, settings, files] = await Promise.all([
    db.nodes.toArray(),
    db.docs.toArray(),
    db.notes.toArray(),
    db.inks.toArray(),
    db.stickies.toArray(),
    db.settings.toArray(),
    db.files.toArray(),
  ])
  const backup: Backup = {
    app: APP,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    nodes,
    docs,
    notes,
    inks,
    stickies,
    settings,
    files: await Promise.all(files.map(async ({ blob, ...rest }) => ({ ...rest, data: await toDataUrl(blob) }))),
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }))
  const a = document.createElement('a')
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  a.href = url
  a.download = `notedown-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  const pages = nodes.filter((n) => n.kind === 'page').length
  useUI.getState().showToast({ text: `Backup saved: ${pages} page${pages === 1 ? '' : 's'}, ${notes.length} quick note${notes.length === 1 ? '' : 's'}` })
}

function readBackup(text: string): Backup {
  let b: Partial<Backup>
  try {
    b = JSON.parse(text)
  } catch {
    throw new Error('This file is not a NoteDown backup.')
  }
  if (b?.app !== APP || !Array.isArray(b.nodes) || !Array.isArray(b.docs)) throw new Error('This file is not a NoteDown backup.')
  if ((b.version ?? 0) > VERSION) throw new Error('This backup is from a newer NoteDown. Update this copy first.')
  return { notes: [], inks: [], stickies: [], settings: [], files: [], ...b } as Backup
}

/** Reads a backup file, asks first, then replaces everything in this browser with it. */
export async function importBackup(file: File) {
  let b: Backup
  try {
    b = readBackup(await file.text())
  } catch (e) {
    useUI.getState().showToast({ text: (e as Error).message })
    return
  }
  const pages = b.nodes.filter((n) => n.kind === 'page').length
  const when = new Date(b.exportedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
  useUI.getState().ask({
    title: 'Replace everything with this backup?',
    body: `The backup from ${when} has ${pages} page${pages === 1 ? '' : 's'} and ${b.notes.length} quick note${b.notes.length === 1 ? '' : 's'}. What is in this browser now is replaced, including the trash.`,
    confirm: 'Replace',
    onConfirm: async () => {
      // A backup carries its files inside it; an address pointing elsewhere is not fetched.
      const files: FileRow[] = await Promise.all(b.files.filter((f) => typeof f.data === 'string' && f.data.startsWith('data:')).map(async ({ data, ...rest }) => ({ ...rest, blob: await (await fetch(data)).blob() })))
      await db.transaction('rw', [db.nodes, db.docs, db.notes, db.inks, db.stickies, db.settings, db.files], async () => {
        await Promise.all([db.nodes.clear(), db.docs.clear(), db.notes.clear(), db.inks.clear(), db.stickies.clear(), db.settings.clear(), db.files.clear()])
        await Promise.all([
          db.nodes.bulkAdd(b.nodes),
          db.docs.bulkAdd(b.docs),
          db.notes.bulkAdd(b.notes),
          db.inks.bulkAdd(b.inks),
          db.stickies.bulkAdd(b.stickies),
          db.settings.bulkAdd(b.settings),
          db.files.bulkAdd(files),
        ])
      })
      go('/')
      useUI.getState().showToast({ text: `Backup loaded: ${pages} page${pages === 1 ? '' : 's'}, ${b.notes.length} quick note${b.notes.length === 1 ? '' : 's'}` })
    },
  })
}
