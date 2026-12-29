import { LogOut, RefreshCw, Settings } from 'lucide-react'
import { useState } from 'react'
import { go, useUI } from '../store'
import { Menu } from './Popups'
import { createAccount, sendSignInCode, signInWithPassword, signOut, SYNC_CONFIGURED, syncNow, useSync, verifySignInCode } from '../sync/engine'

const clock = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

function askSignOut() {
  useUI.getState().ask({
    title: 'Sign out of sync?',
    body: 'Your notes stay in this browser, and stop syncing with your other devices until you sign in again.',
    confirm: 'Sign out',
    onConfirm: () => void signOut(),
  })
}

/** The signed-in person's circle at the top right: who is signed in, how sync stands, and the way out. */
export function ProfileButton({ className = '' }: { className?: string }) {
  const { user, status, lastSync } = useSync()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  if (!SYNC_CONFIGURED || !user) return null
  const state = status === 'syncing' ? 'Syncing now' : status === 'offline' ? 'Offline' : status === 'error' ? 'The last sync did not finish' : lastSync ? `Synced ${clock(lastSync)}` : 'Not synced yet'
  return (
    <>
      <button
        className={`profile-btn ${className}`}
        aria-label={`Account: ${user.email}`}
        title={user.email}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        {(user.email.trim()[0] ?? '?').toLocaleUpperCase()}
      </button>
      {anchor && (
        <Menu
          anchor={anchor}
          onClose={() => setAnchor(null)}
          items={[
            { heading: user.email },
            { heading: state },
            { label: 'Sync now', icon: <RefreshCw size={15} aria-hidden />, run: () => void syncNow() },
            { label: 'Sync settings', icon: <Settings size={15} aria-hidden />, run: () => go('/settings') },
            'sep',
            { label: 'Sign out', icon: <LogOut size={15} aria-hidden />, run: askSignOut },
          ]}
        />
      )}
    </>
  )
}

/** Supabase's sign-in errors, in plain words. */
function plain(message: string): string {
  if (/rate limit|too many|security purposes/i.test(message)) return 'Too many sign-in emails were sent in the last hour. Try again later, or use a password instead.'
  if (/invalid login credentials/i.test(message)) return 'That email and password do not match. If you are new here, press Create account.'
  if (/already registered|already been registered|user already exists/i.test(message)) return 'There is already an account for that email. Press Sign in instead.'
  if (/email not confirmed/i.test(message)) return 'This account is waiting for its confirmation email. Open the link in that email, then sign in.'
  if (/password/i.test(message) && /least|short|weak|characters/i.test(message)) return 'Choose a longer password: at least 8 characters.'
  if (/invalid.*email|email.*invalid/i.test(message)) return 'That email address does not look right.'
  if (/failed to fetch|networkerror|load failed/i.test(message)) return 'Could not reach the sync server. Check your connection and try again.'
  return message
}

/** Settings: sign in to keep notes on every device. Not shown in a copy of NoteDown without a sync server. */
export function SyncSettings() {
  const { ready, user, status, error, lastSync, waiting, linkProblem } = useSync()
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [useCode, setUseCode] = useState(false)
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  if (!SYNC_CONFIGURED) return null
  const shown = problem ?? linkProblem

  const send = async () => {
    const to = email.trim()
    if (!to) return
    setBusy(true)
    const failed = await sendSignInCode(to)
    setBusy(false)
    setNotice(null)
    setProblem(failed ? plain(failed) : null)
    if (failed) return
    setSentTo(to)
    setCode('')
    setUseCode(false)
  }
  const verify = async () => {
    if (!sentTo || !code.trim()) return
    setBusy(true)
    const failed = await verifySignInCode(sentTo, code)
    setBusy(false)
    setProblem(failed ? 'That code did not work. Check it, or send a new one.' : null)
    if (!failed) setSentTo(null)
  }

  const withPassword = async (create: boolean) => {
    const to = email.trim()
    if (!to || !password) return
    if (create && password.length < 8) {
      setNotice(null)
      setProblem('Choose a password of at least 8 characters.')
      return
    }
    setBusy(true)
    const result = create ? await createAccount(to, password) : await signInWithPassword(to, password)
    setBusy(false)
    setProblem(result.error ? plain(result.error) : null)
    setNotice(result.error ? null : result.confirm ? `Account created. Open the confirmation link we emailed to ${to}, then sign in here.` : null)
    if (!result.error) setPassword('')
  }

  return (
    <>
      <h2>Sync</h2>
      {!ready ? (
        <p className="muted">Checking your sign-in.</p>
      ) : user ? (
        <>
          <p className="muted" role="status">
            Signed in as {user.email}.{' '}
            {status === 'syncing'
              ? 'Syncing now.'
              : status === 'offline'
                ? `You are offline. ${waiting ? `${waiting} change${waiting === 1 ? '' : 's'} will sync when you are back.` : 'Changes will sync when you are back.'}`
                : status === 'error'
                  ? 'The last sync did not finish.'
                  : lastSync
                    ? `Synced ${clock(lastSync)}.`
                    : 'Not synced yet.'}
          </p>
          {status === 'error' && error && <p className="note sync-problem">{error}</p>}
          <div className="backup-row">
            <button className="ghost" disabled={status === 'syncing'} onClick={() => void syncNow()}>
              <RefreshCw size={16} aria-hidden />
              Sync now
            </button>
            <button
              className="ghost"
              onClick={askSignOut}
            >
              Sign out
            </button>
          </div>
        </>
      ) : sentTo ? (
        <>
          <p className="muted" role="status">
            We emailed a sign-in link to {sentTo}. Open the link in this browser and you are signed in; this page updates by itself.
          </p>
          {useCode ? (
            <form
              className="sync-form"
              onSubmit={(e) => {
                e.preventDefault()
                void verify()
              }}
            >
              <input
                className="sync-input code"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-label="Sign-in code"
                placeholder="Code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 10))}
                autoFocus
              />
              <button className="ghost" type="submit" disabled={busy || code.length < 6}>
                Sign in
              </button>
            </form>
          ) : null}
          <p className="sync-links">
            <button className="text-btn" type="button" disabled={busy} onClick={() => void send()}>
              Send it again
            </button>
            <button
              className="text-btn"
              type="button"
              onClick={() => {
                setSentTo(null)
                setProblem(null)
              }}
            >
              Use a different email
            </button>
            {!useCode && (
              <button className="text-btn" type="button" onClick={() => setUseCode(true)}>
                The email has a code
              </button>
            )}
          </p>
          {shown && <p className="note sync-problem" role="alert">{shown}</p>}
        </>
      ) : (
        <>
          <p className="muted">
            Sign in to keep your notes on all your devices. Signed out, they stay in this browser only.
          </p>
          <form
            className="sync-form"
            onSubmit={(e) => {
              e.preventDefault()
              void withPassword(false)
            }}
          >
            <input
              className="sync-input"
              type="email"
              autoComplete="username"
              aria-label="Email address"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              className="sync-input"
              type="password"
              autoComplete="current-password"
              aria-label="Password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button className="ghost" type="submit" disabled={busy || !email.trim() || !password}>
              Sign in
            </button>
            <button className="ghost" type="button" disabled={busy || !email.trim() || !password} onClick={() => void withPassword(true)}>
              Create account
            </button>
          </form>
          <p className="sync-links">
            <button className="text-btn" type="button" disabled={busy || !email.trim()} onClick={() => void send()}>
              Email me a sign-in link instead
            </button>
          </p>
          {notice && <p className="note" role="status">{notice}</p>}
          {shown && <p className="note sync-problem" role="alert">{shown}</p>}
        </>
      )}
    </>
  )
}
