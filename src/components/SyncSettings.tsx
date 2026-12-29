import { KeyRound, LogOut, RefreshCw, Settings, UserRound, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { go, useUI } from '../store'
import { Menu } from './Popups'
import { createAccount, googleOffered, hadAccount, sendSignInCode, setAccountPassword, signInWithGoogle, signInWithPassword, signOut, SYNC_CONFIGURED, syncNow, useSync, verifySignInCode } from '../sync/engine'

const clock = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

function askSignOut() {
  useUI.getState().ask({
    title: 'Sign out of sync?',
    body: 'Your notes stay in this browser, and stop syncing with your other devices until you sign in again.',
    confirm: 'Sign out',
    onConfirm: () => void signOut(),
  })
}

const HINT_KEY = 'nd-signin-hint'

/** Whether the sign-in pop-up is open. */
export const useSignIn = create<{ open: boolean; mode: 'signup' | 'signin'; setMode: (m: 'signup' | 'signin') => void; show: () => void; hide: () => void }>((set) => ({
  open: false,
  // A browser that has never been signed in is offered Sign up; one that has, Sign in.
  mode: hadAccount() ? 'signin' : 'signup',
  setMode: (mode) => set({ mode }),
  show: () => {
    localStorage.setItem(HINT_KEY, 'seen')
    set({ open: true })
  },
  hide: () => set({ open: false }),
}))

// Once someone has signed in here, signing out leaves them at Sign in, not Sign up.
useSync.subscribe((s) => {
  if (s.user && useSignIn.getState().mode !== 'signin') useSignIn.setState({ mode: 'signin' })
})

/** Signed out: the Sign in button at the top right, and on a first visit a note under it saying what signing in is for. */
function SignInButton({ compact }: { compact: boolean }) {
  const ref = useRef<HTMLButtonElement>(null)
  const open = useSignIn((s) => s.open)
  const word = useSignIn((s) => (s.mode === 'signup' ? 'Sign up' : 'Sign in'))
  const [hint, setHint] = useState(() => localStorage.getItem(HINT_KEY) === null)
  const [at, setAt] = useState<{ top: number; right: number } | null>(null)

  useLayoutEffect(() => {
    if (!hint) return
    const place = () => {
      const r = ref.current?.getBoundingClientRect()
      if (r) setAt({ top: r.bottom + 10, right: Math.max(8, window.innerWidth - r.right - 4) })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [hint])

  const dismiss = () => {
    localStorage.setItem(HINT_KEY, 'seen')
    setHint(false)
  }
  const signIn = () => {
    setHint(false)
    useSignIn.getState().show()
  }

  return (
    <>
      <button ref={ref} className={compact ? 'profile-btn out' : 'ghost signin-btn'} aria-label={compact ? word : undefined} title={`${word} to save your notes across devices`} aria-haspopup="dialog" onClick={signIn}>
        {compact ? <UserRound size={17} aria-hidden /> : word}
      </button>
      {hint && !open && at &&
        createPortal(
          <div className="signin-hint" role="status" style={{ top: at.top, right: at.right }}>
            <p>{word} to save your notes across devices.</p>
            <div className="signin-hint-row">
              <button className="ink" onClick={signIn}>
                {word}
              </button>
              <button className="text-btn" onClick={dismiss}>
                Not now
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

/** The sign-in pop-up. It closes by itself once the person is signed in. */
export function SignInDialogHost() {
  const open = useSignIn((s) => s.open)
  const signingUp = useSignIn((s) => s.mode === 'signup')
  const user = useSync((s) => s.user)
  useEffect(() => {
    if (user && open) useSignIn.getState().hide()
  }, [user, open])
  if (!SYNC_CONFIGURED || !open || user) return null
  const close = () => useSignIn.getState().hide()
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="dialog signin-dialog" role="dialog" aria-modal="true" aria-labelledby="signin-title">
        <button className="tb signin-close" aria-label="Close" onClick={close}>
          <X size={18} aria-hidden />
        </button>
        <h2 id="signin-title">{signingUp ? 'Create your NoteDown account' : 'Sign in to NoteDown'}</h2>
        <p className="muted">Save your notes across devices. Without signing in, they stay in this browser only.</p>
        <SignInForm focus />
      </div>
    </div>,
    document.body,
  )
}

const usePasswordDialog = create<{ open: boolean }>(() => ({ open: false }))

/** Sets a password for the signed-in account, or replaces the one it has. */
export function PasswordDialogHost() {
  const open = usePasswordDialog((s) => s.open)
  const user = useSync((s) => s.user)
  // Mounted afresh each time it opens, so nothing typed before is kept.
  return open && user ? <PasswordDialog email={user.email} /> : null
}

function PasswordDialog({ email }: { email: string }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const close = () => usePasswordDialog.setState({ open: false })
  const save = async () => {
    if (password.length < 8) return setProblem('Choose a password of at least 8 characters.')
    if (password !== again) return setProblem('The two passwords do not match.')
    setBusy(true)
    let failed: string | null
    try {
      failed = await setAccountPassword(password)
    } catch (e) {
      failed = (e as Error).message
    }
    setBusy(false)
    if (failed) return setProblem(plain(failed))
    close()
    useUI.getState().showToast({ text: 'Password saved. Use it with your email to sign in on other devices.' })
  }
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="dialog signin-dialog" role="dialog" aria-modal="true" aria-labelledby="password-title">
        <button className="tb signin-close" aria-label="Close" onClick={close}>
          <X size={18} aria-hidden />
        </button>
        <h2 id="password-title">Set a password</h2>
        <p className="muted">For {email}. If the account already has a password, this replaces it. Your notes are not affected.</p>
        <form
          className="sync-form"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <input type="email" autoComplete="username" value={email} readOnly hidden />
          <input className="sync-input" type="password" autoComplete="new-password" aria-label="New password" placeholder="New password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus required />
          <input className="sync-input" type="password" autoComplete="new-password" aria-label="Repeat new password" placeholder="Repeat it" value={again} onChange={(e) => setAgain(e.target.value)} required />
          <button className="ink" type="submit" disabled={busy || !password || !again}>
            Save password
          </button>
        </form>
        {problem && <p className="note sync-problem" role="alert">{problem}</p>}
      </div>
    </div>,
    document.body,
  )
}

/** The signed-in person's circle at the top right: who is signed in, how sync stands, and the way out. */
export function ProfileButton({ className = '', compact = false }: { className?: string; compact?: boolean }) {
  const { user, status, lastSync } = useSync()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const ready = useSync((s) => s.ready)
  if (!SYNC_CONFIGURED || !ready) return null
  if (!user) return <SignInButton compact={compact} />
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
            { label: 'Set a password', icon: <KeyRound size={15} aria-hidden />, run: () => usePasswordDialog.setState({ open: true }) },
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
function plain(message: string, creating = false): string {
  if (/rate limit|too many|security purposes/i.test(message)) {
    return creating
      ? 'The account could not be created: new accounts are confirmed by email, and too many emails were sent in the last hour. Try again later.'
      : 'Too many sign-in emails were sent in the last hour. Try again later, or use a password instead.'
  }
  if (/invalid login credentials/i.test(message)) return 'That email and password do not match. If you first signed in with an emailed link, your account has no password yet: press “Email me a sign-in link instead”, then set one from your profile circle.'
  if (/already registered|already been registered|user already exists/i.test(message)) return 'There is already an account for that email. Choose Sign in. If you never set a password, use the emailed link there.'
  if (/email not confirmed/i.test(message)) return 'This account is waiting for its confirmation email. Open the link in that email, then sign in.'
  if (/different from the old/i.test(message)) return 'That is already your password. Choose a different one.'
  if (/reauthenticat|session.*(missing|expired)/i.test(message)) return 'For safety, sign out and sign in again, then set the password.'
  if (/password/i.test(message) && /least|short|weak|characters/i.test(message)) return 'Choose a longer password: at least 8 characters.'
  if (/invalid.*email|email.*invalid/i.test(message)) return 'That email address does not look right.'
  if (/failed to fetch|networkerror|load failed/i.test(message)) return 'Could not reach the sync server. Check your connection and try again.'
  return message
}

/** The sign-in form: email and password, or an emailed link. Used in Settings and in the sign-in pop-up. */
export function SignInForm({ focus = false }: { focus?: boolean }) {
  const linkProblem = useSync((s) => s.linkProblem)
  const mode = useSignIn((s) => s.mode)
  const setMode = useSignIn((s) => s.setMode)
  const signingUp = mode === 'signup'
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [google, setGoogle] = useState(false)
  const [useCode, setUseCode] = useState(false)
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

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

  useEffect(() => {
    let alive = true
    void googleOffered().then((on) => alive && setGoogle(on))
    return () => {
      alive = false
    }
  }, [])
  const withGoogle = async () => {
    setBusy(true)
    setNotice(null)
    const failed = await signInWithGoogle()
    // When it works the browser is already on its way to Google.
    if (failed) {
      setBusy(false)
      setProblem(plain(failed))
    }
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
    setProblem(result.error ? plain(result.error, create) : null)
    setNotice(result.error ? null : result.confirm ? `Account created. Open the confirmation link we emailed to ${to}, then sign in here.` : null)
    if (!result.error) setPassword('')
  }


  return sentTo ? (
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
          {google && (
            <div className="google-row">
              <button className="ghost google-btn" type="button" disabled={busy} onClick={() => void withGoogle()}>
                <img src="/google.svg" alt="" width={18} height={18} />
                Continue with Google
              </button>
              <p className="muted">or use your email</p>
            </div>
          )}
          <form
            className="sync-form"
            onSubmit={(e) => {
              e.preventDefault()
              void withPassword(signingUp)
            }}
          >
            <input
              className="sync-input"
              type="email"
              autoComplete="username"
              aria-label="Email address"
              autoFocus={focus}
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              className="sync-input"
              type="password"
              autoComplete={signingUp ? 'new-password' : 'current-password'}
              aria-label="Password"
              placeholder={signingUp ? 'Choose a password' : 'Password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button className="ink" type="submit" disabled={busy || !email.trim() || !password}>
              {signingUp ? 'Sign up' : 'Sign in'}
            </button>
          </form>
          <p className="sync-links">
            <span className="muted">{signingUp ? 'Already have an account?' : 'New to NoteDown?'}</span>
            <button
              className="text-btn"
              type="button"
              onClick={() => {
                setMode(signingUp ? 'signin' : 'signup')
                setProblem(null)
                setNotice(null)
              }}
            >
              {signingUp ? 'Sign in' : 'Sign up'}
            </button>
            {!signingUp && (
              <button className="text-btn" type="button" disabled={busy || !email.trim()} onClick={() => void send()}>
                Email me a sign-in link instead
              </button>
            )}
          </p>
          {notice && <p className="note" role="status">{notice}</p>}
          {shown && <p className="note sync-problem" role="alert">{shown}</p>}
        </>
  )
}

/** Settings: sign in to keep notes on every device. Not shown in a copy of NoteDown without a sync server. */
export function SyncSettings() {
  const { ready, user, status, error, lastSync, waiting } = useSync()
  if (!SYNC_CONFIGURED) return null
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
            <button className="ghost" onClick={() => usePasswordDialog.setState({ open: true })}>
              Set a password
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">Sign in to keep your notes on all your devices. Signed out, they stay in this browser only.</p>
          <SignInForm />
        </>
      )}
    </>
  )
}
