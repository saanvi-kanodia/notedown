import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useUI } from '../store'
import { sendSignInCode, signOut, SYNC_CONFIGURED, syncNow, useSync, verifySignInCode } from '../sync/engine'

const clock = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

/** Settings: sign in to keep notes on every device. Not shown in a copy of NoteDown without a sync server. */
export function SyncSettings() {
  const { ready, user, status, error, lastSync, waiting } = useSync()
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  if (!SYNC_CONFIGURED) return null

  const send = async () => {
    const to = email.trim()
    if (!to) return
    setBusy(true)
    setProblem(await sendSignInCode(to))
    setBusy(false)
    setSentTo(to)
    setCode('')
  }
  const verify = async () => {
    if (!sentTo || !code.trim()) return
    setBusy(true)
    const failed = await verifySignInCode(sentTo, code)
    setBusy(false)
    setProblem(failed ? 'That code did not work. Check it, or send a new one.' : null)
    if (!failed) setSentTo(null)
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
              onClick={() =>
                useUI.getState().ask({
                  title: 'Sign out of sync?',
                  body: 'Your notes stay in this browser, and stop syncing with your other devices until you sign in again.',
                  confirm: 'Sign out',
                  onConfirm: () => void signOut(),
                })
              }
            >
              Sign out
            </button>
          </div>
        </>
      ) : sentTo && !problem?.startsWith('Could not') ? (
        <>
          <p className="muted">We emailed a sign-in link to {sentTo}. Open it in this browser. If the email has a code, you can enter that here instead.</p>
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
          </form>
          {problem && <p className="note sync-problem" role="alert">{problem}</p>}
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
              void send()
            }}
          >
            <input
              className="sync-input"
              type="email"
              autoComplete="email"
              aria-label="Email address"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <button className="ghost" type="submit" disabled={busy || !email.trim()}>
              Email me a sign-in code
            </button>
          </form>
          {problem && <p className="note sync-problem" role="alert">{problem}</p>}
        </>
      )}
    </>
  )
}
