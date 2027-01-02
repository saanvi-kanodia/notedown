import type { SupabaseClient } from '@supabase/supabase-js'
import Dexie, { type Table } from 'dexie'
import { create } from 'zustand'
import { db } from '../db'
import {
  asRemoteWrite, clearAllDirty, clearDirty, dirtyAt, dirtyCount, dirtyList, flushDirty, keyOf, markDirty, setTracking, splitKey, SYNCED, syncs, type SyncedTable,
} from './track'

// Sync keeps a copy of a signed-in person's notes online, and brings other devices' changes here.
// The notes still live in this browser first; nothing here runs unless the site was built with a Supabase project.

const SB_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
/** False when this copy of NoteDown has no sync server: the app is then exactly as it was, on this device only. */
export const SYNC_CONFIGURED = Boolean(SB_URL && SB_KEY)

const USER_KEY = 'nd-sync-user'
const CURSOR_KEY = 'nd-sync-cursor'
const LAST_KEY = 'nd-sync-last'
const HAD_KEY = 'nd-had-account'

/** True when someone has signed in from this browser before. */
export const hadAccount = () => localStorage.getItem(HAD_KEY) !== null
/** Look a little further back than the last visit: records stored at the same moment must not slip through. */
const OVERLAP_MS = 10_000
const PAGE = 200
const BATCH_BYTES = 900_000
const BATCH_ROWS = 100

export interface SyncUser {
  id: string
  email: string
}

interface SyncState {
  /** False until the saved sign-in, if any, has been read. */
  ready: boolean
  user: SyncUser | null
  status: 'idle' | 'syncing' | 'offline' | 'error'
  error: string | null
  lastSync: number | null
  /** Changes on this device not yet sent. */
  waiting: number
  /** Why an emailed link or a trip to Google did not sign the person in, when they have just come back. */
  linkProblem: string | null
}

export const useSync = create<SyncState>(() => ({
  ready: !SYNC_CONFIGURED,
  user: null,
  status: 'idle',
  error: null,
  lastSync: Number(localStorage.getItem(LAST_KEY)) || null,
  waiting: 0,
  linkProblem: null,
}))

interface RemoteRow {
  tbl: string
  id: string
  data: Record<string, unknown> | null
  deleted: boolean
  client_at: number
  updated_at: string
}

let clientPromise: Promise<SupabaseClient> | null = null
function client(): Promise<SupabaseClient> {
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SB_URL!, SB_KEY!, {
      // The sign-in link comes back as ?code=…, which leaves the app's #/ addresses alone.
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'nd-auth' },
    }),
  )
  return clientPromise
}

const tableOf = (name: SyncedTable) => db[name] as unknown as Table<Record<string, unknown>, string>
const syncedTables = () => SYNCED.map((t) => db[t])

/** JSON with its keys in order, so two copies of a record can be compared however they were stored. */
export function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
    .join(',')}}`
}

// ---------- Telling open pages that another device changed them ----------

type RemoteListener = (table: SyncedTable, ids: string[]) => void
const listeners = new Set<RemoteListener>()
export function onRemoteChange(fn: RemoteListener) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// ---------- Pull ----------

async function applyRows(rows: RemoteRow[]) {
  const mine = rows.filter((r) => {
    if (!syncs(r.tbl, r.id)) return false
    // A change made here after the server's copy was written is the newer one; it goes up on the push.
    const local = dirtyAt(keyOf(r.tbl, r.id))
    return local === undefined || local < r.client_at
  })
  if (!mine.length) return
  const changed = new Map<SyncedTable, string[]>()
  await db.transaction('rw', syncedTables(), async () => {
    asRemoteWrite(Dexie.currentTransaction!.idbtrans)
    for (const r of mine) {
      const name = r.tbl as SyncedTable
      const table = tableOf(name)
      const local = await table.get(r.id)
      if (r.deleted || !r.data) {
        if (local === undefined) continue
        await table.delete(r.id)
      } else {
        if (local !== undefined && stable(local) === stable(r.data)) continue
        await table.put(r.data)
      }
      changed.set(name, [...(changed.get(name) ?? []), r.id])
    }
  })
  for (const r of mine) clearDirty(keyOf(r.tbl, r.id))
  flushDirty()
  for (const [table, ids] of changed) for (const fn of listeners) fn(table, ids)
}

async function pull(sb: SupabaseClient) {
  const cursor = localStorage.getItem(CURSOR_KEY)
  const since = cursor ? new Date(Date.parse(cursor) - OVERLAP_MS).toISOString() : '1970-01-01T00:00:00Z'
  let newest = cursor
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from('records')
      .select('tbl,id,data,deleted,client_at,updated_at')
      .gt('updated_at', since)
      .order('updated_at')
      .order('tbl')
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as RemoteRow[]
    await applyRows(rows)
    for (const r of rows) if (!newest || Date.parse(r.updated_at) > Date.parse(newest)) newest = r.updated_at
    if (rows.length < PAGE) break
  }
  if (newest) localStorage.setItem(CURSOR_KEY, newest)
}

// ---------- Push ----------

async function push(sb: SupabaseClient, userId: string) {
  const waiting = Object.entries(dirtyList())
  let batch: { row: Record<string, unknown>; key: string; at: number }[] = []
  let bytes = 0
  const send = async () => {
    if (!batch.length) return
    const { error } = await sb.from('records').upsert(batch.map((b) => b.row), { onConflict: 'user_id,tbl,id' })
    if (error) throw new Error(error.message)
    for (const b of batch) clearDirty(b.key, b.at)
    flushDirty()
    batch = []
    bytes = 0
  }
  for (const [key, at] of waiting) {
    const [tbl, id] = splitKey(key)
    if (!syncs(tbl, id)) {
      clearDirty(key)
      continue
    }
    const local = await tableOf(tbl).get(id)
    // A record that is no longer here was deleted: the other devices are told so.
    const row = { user_id: userId, tbl, id, data: local ?? null, deleted: local === undefined, client_at: at }
    const size = JSON.stringify(row).length
    if (batch.length && (bytes + size > BATCH_BYTES || batch.length >= BATCH_ROWS)) await send()
    batch.push({ row, key, at })
    bytes += size
  }
  await send()
}

// ---------- Running it ----------

let running = false
let again = false
let soon: number | undefined

export async function syncNow() {
  const user = useSync.getState().user
  if (!SYNC_CONFIGURED || !user) return
  if (running) {
    again = true
    return
  }
  running = true
  useSync.setState({ status: 'syncing', error: null })
  try {
    const sb = await client()
    do {
      again = false
      await pull(sb)
      await push(sb, user.id)
    } while (again)
    const now = Date.now()
    localStorage.setItem(LAST_KEY, String(now))
    useSync.setState({ status: 'idle', lastSync: now, waiting: dirtyCount() })
  } catch (e) {
    const offline = !navigator.onLine || /failed to fetch|networkerror|load failed/i.test((e as Error).message)
    useSync.setState({ status: offline ? 'offline' : 'error', error: offline ? null : (e as Error).message, waiting: dirtyCount() })
  } finally {
    running = false
  }
}

/** A change was made here: send it once the typing settles. */
function schedule() {
  useSync.setState({ waiting: dirtyCount() })
  window.clearTimeout(soon)
  soon = window.setTimeout(() => void syncNow(), 2500)
}

const SEED_TITLES = ['Notes', 'Personal', 'Start here']

/** True when this browser holds only the starter notebook, untouched. */
async function onlyTheStarter() {
  const [nodes, docs, notes] = await Promise.all([db.nodes.toArray(), db.docs.toArray(), db.notes.count()])
  if (notes || nodes.length !== 3 || docs.length !== 1) return false
  if (stable(nodes.map((n) => n.title).sort()) !== stable(SEED_TITLES)) return false
  return docs[0].text.startsWith('Type / on a new line for headings')
}

/** The first sync of an account in this browser: what is already here joins what the account already has. */
async function adopt(sb: SupabaseClient, user: SyncUser) {
  localStorage.removeItem(CURSOR_KEY)
  clearAllDirty()
  const { data, error } = await sb.from('records').select('id').limit(1)
  if (error) throw new Error(error.message)
  if (data?.length && (await onlyTheStarter())) {
    // The account has notes and this browser has only the untouched starter page: no need for a second copy of it.
    await db.transaction('rw', [db.nodes, db.docs], async () => {
      asRemoteWrite(Dexie.currentTransaction!.idbtrans)
      await Promise.all([db.nodes.clear(), db.docs.clear()])
    })
  } else {
    for (const name of SYNCED) {
      for (const row of await tableOf(name).toArray()) {
        const id = (name === 'settings' ? row.key : row.id) as string
        if (!syncs(name, id)) continue
        const times = [row.updatedAt, row.trashedAt, row.archivedAt, row.createdAt].filter((t): t is number => typeof t === 'number')
        markDirty(name, id, times.length ? Math.max(...times) : 1)
      }
    }
    flushDirty()
  }
  localStorage.setItem(USER_KEY, user.id)
}

let startedFor: string | null = null

async function onSession(sb: SupabaseClient, user: SyncUser | null) {
  if (!user) {
    startedFor = null
    setTracking(false)
    useSync.setState({ ready: true, user: null, status: 'idle', error: null, waiting: 0 })
    return
  }
  if (startedFor === user.id) return
  startedFor = user.id
  localStorage.setItem(HAD_KEY, '1')
  try {
    if (localStorage.getItem(USER_KEY) !== user.id) await adopt(sb, user)
  } catch (e) {
    startedFor = null
    useSync.setState({ ready: true, user, status: navigator.onLine ? 'error' : 'offline', error: (e as Error).message })
    return
  }
  setTracking(true, schedule)
  useSync.setState({ ready: true, user, waiting: dirtyCount(), linkProblem: null })
  void syncNow()
}

/** Called once when the app starts. Does nothing in a copy of NoteDown without a sync server. */
export async function initSync() {
  if (!SYNC_CONFIGURED) return
  // An emailed link or a trip to Google that could not sign in comes back with the reason in the address.
  const back = new URLSearchParams(location.search)
  const hashBack = new URLSearchParams(location.hash.startsWith('#error') ? location.hash.slice(1) : '')
  if (back.get('error') || back.get('error_code') || hashBack.get('error')) {
    const expired = /otp_|email link/i.test(`${back.get('error_code')} ${back.get('error_description')} ${hashBack.get('error_code')} ${hashBack.get('error_description')}`)
    useSync.setState({
      linkProblem: expired
        ? 'That sign-in link has expired or was already used. Send a new one and open the newest email.'
        : 'Sign-in did not finish. Please try again.',
    })
    history.replaceState(null, '', location.pathname + '#/settings')
  }
  // Changes made while signed in are noted from the first moment, before the saved sign-in has been checked.
  if (localStorage.getItem(USER_KEY)) setTracking(true, schedule)
  const sb = await client()
  sb.auth.onAuthStateChange((_event, session) => {
    const u = session?.user
    // Supabase asks that nothing be awaited inside this callback.
    window.setTimeout(() => void onSession(sb, u ? { id: u.id, email: u.email ?? '' } : null), 0)
  })
  const wake = () => {
    if (document.visibilityState === 'visible') void syncNow()
  }
  window.addEventListener('online', wake)
  window.addEventListener('focus', wake)
  document.addEventListener('visibilitychange', wake)
  window.setInterval(wake, 60_000)
}

/** Emails a sign-in code and link. */
export async function sendSignInCode(email: string): Promise<string | null> {
  const sb = await client()
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } })
  return error ? error.message : null
}

export async function verifySignInCode(email: string, code: string): Promise<string | null> {
  const sb = await client()
  const { error } = await sb.auth.verifyOtp({ email, token: code.trim(), type: 'email' })
  return error ? error.message : null
}

let googleAsked: Promise<boolean> | null = null
/** Whether this project has Google sign-in switched on; the button is offered only then. */
export function googleOffered(): Promise<boolean> {
  if (!SYNC_CONFIGURED) return Promise.resolve(false)
  googleAsked ??= fetch(`${SB_URL}/auth/v1/settings`, { headers: { apikey: SB_KEY! } })
    .then(async (r) => {
      if (!r.ok) throw new Error(String(r.status))
      return ((await r.json()) as { external?: { google?: boolean } }).external?.google === true
    })
    .catch(() => {
      // Offline, say: ask again the next time the form opens.
      googleAsked = null
      return false
    })
  return googleAsked
}

/** Leaves for Google's sign-in page, which comes back here signed in. */
export async function signInWithGoogle(): Promise<string | null> {
  const sb = await client()
  const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } })
  return error ? error.message : null
}

/** Signs in with an email and password. */
export async function signInWithPassword(email: string, password: string): Promise<{ error?: string; confirm?: boolean }> {
  const sb = await client()
  const { error } = await sb.auth.signInWithPassword({ email, password })
  return error ? { error: error.message } : {}
}

/** Makes an account. `confirm` is true when the project wants the email address confirmed before the first sign-in. */
export async function createAccount(email: string, password: string): Promise<{ error?: string; confirm?: boolean }> {
  const sb = await client()
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } })
  if (error) return { error: error.message }
  // With confirmation on, Supabase answers an existing address with a user that has no identities, and sends nothing.
  if (!data.session && data.user && data.user.identities?.length === 0) return { error: 'User already registered' }
  return { confirm: !data.session }
}

/** Sets or changes the signed-in person's password. The account and its notes stay the same. */
export async function setAccountPassword(password: string): Promise<string | null> {
  const sb = await client()
  const { error } = await sb.auth.updateUser({ password })
  return error ? error.message : null
}

/** Stops syncing in this browser. The notes stay here. */
export async function signOut() {
  const sb = await client()
  // Send what is still waiting, if the network allows, so nothing is stranded on this device.
  await syncNow()
  window.clearTimeout(soon)
  setTracking(false)
  clearAllDirty()
  localStorage.removeItem(USER_KEY)
  localStorage.removeItem(CURSOR_KEY)
  localStorage.removeItem(LAST_KEY)
  await sb.auth.signOut()
  useSync.setState({ lastSync: null })
}
