import { Analytics } from '@vercel/analytics/react'
import { useRoute } from '../store'

// Counts visits with Vercel Web Analytics, on copies built by Vercel only. It is told which kind of screen is open
// ("/page", "/notes"), never which page: ids, titles and sign-in codes in the address are taken off before sending.

/** The address without its ?query and #hash, which can hold a page's id or a one-time sign-in code. */
function bare(url: string) {
  const u = new URL(url)
  return u.origin + u.pathname
}

export function VisitCount() {
  const { name } = useRoute()
  if (!import.meta.env.VITE_ON_VERCEL) return null
  const path = name === 'home' ? '/' : `/${name}`
  return <Analytics route={path} path={path} beforeSend={(e) => ({ ...e, url: bare(e.url) })} />
}
