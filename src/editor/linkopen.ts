import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { db } from '../db'
import { go } from '../store'

/* A click on a link in a page follows it. A NoteDown address (this site, or a page address copied from
   the live site or a local copy) opens here in the app; anything else opens in a new tab.
   Dragging across a link still selects it, so its words can be edited. */

const ROUTE = /^#(\/(?:page\/[\w-]+(?:\/[\w-]+)?|notes(?:\/archive)?|trash|settings)?)$/

export function follow(href: string) {
  let url: URL
  try {
    url = new URL(href, window.location.href)
  } catch {
    return
  }
  // Only ordinary addresses are followed; a link that would run script is ignored wherever it came from.
  if (!/^(https?|mailto|tel):$/.test(url.protocol)) return
  const route = url.hash.match(ROUTE)?.[1]
  if (route !== undefined && url.origin === window.location.origin) return go(route || '/')
  const page = url.hash.match(/^#\/page\/([\w-]+)/)?.[1]
  if (page) {
    // A page address from another copy of NoteDown: open it here if this browser has that page.
    void db.nodes.get(page).then((n) => (n && !n.trashedAt ? go(`/page/${page}`) : open(url.href)))
    return
  }
  open(url.href)
}

const open = (href: string) => window.open(href, '_blank', 'noopener,noreferrer')

export const LinkOpen = Extension.create({
  name: 'linkOpen',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('linkOpen'),
        props: {
          handleClick(view, _pos, event) {
            if (event.button !== 0) return false
            const a = (event.target as HTMLElement).closest?.('a[href]')
            // Page links (from /Subpage) and link previews handle their own clicks.
            if (!a || !view.dom.contains(a) || a.matches('.page-link, .link-card')) return false
            event.preventDefault()
            follow(a.getAttribute('href') ?? '')
            return true
          },
        },
      }),
    ]
  },
})
