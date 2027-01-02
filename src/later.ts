import { lazy, type ComponentType } from 'react'

// The page editor is most of the app's code. Home shows first; the editor follows a moment later, before anyone opens a page.
const loadPage = () => import('./components/PageView')
const loadShare = () => import('./share')

const RETRIED = 'nd-reloaded'

const fetched = <P,>(load: () => Promise<ComponentType<P>>) => async () => {
  try {
    const view = await load()
    sessionStorage.removeItem(RETRIED)
    return { default: view }
  } catch (e) {
    // After an update, a tab left open asks for a file that is gone. Loading the site again, once, gets the new one.
    if (!sessionStorage.getItem(RETRIED)) {
      sessionStorage.setItem(RETRIED, '1')
      location.reload()
      return new Promise<never>(() => {})
    }
    throw e
  }
}

export const PageView = lazy(fetched(() => loadPage().then((m) => m.PageView)))
export const CommandsView = lazy(fetched(() => import('./components/Commands').then((m) => m.CommandsView)))

export const pickWord = (currentPageId?: string) => void loadShare().then((m) => m.pickWord(currentPageId), () => location.reload())

const warm = () => void Promise.all([loadPage(), loadShare()]).catch(() => {})
if (location.hash.startsWith('#/page/')) warm()
else if (document.readyState === 'complete') setTimeout(warm, 1200)
else window.addEventListener('load', () => setTimeout(warm, 1200), { once: true })
