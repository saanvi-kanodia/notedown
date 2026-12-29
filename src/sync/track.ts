import type { DBCore, DBCoreMutateRequest, Middleware } from 'dexie'

// Remembers which records changed on this device since they were last sent, and when.
// The list lives in localStorage so it can be written from inside any database transaction.

/** The tables that sync, and the settings that travel with the notes (the rest belong to the device). */
export const SYNCED = ['nodes', 'docs', 'notes', 'inks', 'stickies', 'settings'] as const
export type SyncedTable = (typeof SYNCED)[number]
const SYNCED_SETTINGS = new Set(['labels', 'homeOrder'])

const DIRTY_KEY = 'nd-sync-dirty'

let tracking = false
let dirty: Record<string, number> = load()
let onDirty: (() => void) | null = null
/** Transactions that are writing what the server sent; those writes are not changes to send back. */
const remoteWrites = new WeakSet<object>()

function load(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(DIRTY_KEY) ?? '{}') as Record<string, number>
  } catch {
    return {}
  }
}

function save() {
  try {
    localStorage.setItem(DIRTY_KEY, JSON.stringify(dirty))
  } catch {
    // Storage full: the list still holds until the tab closes.
  }
}

export const keyOf = (table: string, id: string) => `${table}:${id}`
export function splitKey(key: string): [SyncedTable, string] {
  const at = key.indexOf(':')
  return [key.slice(0, at) as SyncedTable, key.slice(at + 1)]
}

export function syncs(table: string, id: unknown): id is string {
  if (typeof id !== 'string') return false
  if (table === 'settings') return SYNCED_SETTINGS.has(id)
  return (SYNCED as readonly string[]).includes(table)
}

export function setTracking(on: boolean, listener: (() => void) | null = null) {
  tracking = on
  onDirty = listener
}

export function markDirty(table: string, id: string, at = Date.now()) {
  dirty[keyOf(table, id)] = at
}

export function flushDirty() {
  save()
}

export function dirtyList(): Record<string, number> {
  return { ...dirty }
}

export function dirtyAt(key: string): number | undefined {
  return dirty[key]
}

export function dirtyCount() {
  return Object.keys(dirty).length
}

/** Forgets a change once it has been sent, unless the record changed again meanwhile. */
export function clearDirty(key: string, sentAt?: number) {
  if (sentAt !== undefined && dirty[key] !== sentAt) return
  delete dirty[key]
}

export function clearAllDirty() {
  dirty = {}
  save()
}

export function asRemoteWrite(idbTransaction: object) {
  remoteWrites.add(idbTransaction)
}

function noted(table: string, ids: unknown[]) {
  let any = false
  const now = Date.now()
  for (const id of ids) {
    if (!syncs(table, id)) continue
    dirty[keyOf(table, id)] = now
    any = true
  }
  if (any) {
    save()
    onDirty?.()
  }
}

/** Sits under every write to the database and notes which synced records it touched. */
export const trackChanges: Middleware<DBCore> = {
  stack: 'dbcore',
  name: 'notedown-sync',
  create(down) {
    return {
      ...down,
      table(name) {
        const table = down.table(name)
        if (!(SYNCED as readonly string[]).includes(name)) return table
        const keyPath = table.schema.primaryKey.keyPath as string
        return {
          ...table,
          async mutate(req: DBCoreMutateRequest) {
            if (!tracking || remoteWrites.has(req.trans as object)) return table.mutate(req)
            let ids: unknown[] = []
            if (req.type === 'add' || req.type === 'put') {
              ids = req.keys ?? req.values.map((v) => (v as Record<string, unknown>)[keyPath])
            } else if (req.type === 'delete') {
              ids = req.keys
            } else if (req.type === 'deleteRange') {
              // Find out which records are about to go, so the other devices can be told.
              const found = await table.query({ trans: req.trans, values: false, query: { index: table.schema.primaryKey, range: req.range } })
              ids = found.result
            }
            const res = await table.mutate(req)
            noted(name, ids)
            return res
          },
        }
      },
    }
  },
}
