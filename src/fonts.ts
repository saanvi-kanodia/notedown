/** Page fonts from Google Fonts, fetched only when picked; the three built-in fonts need nothing. */

export type FontGroup = 'Sans' | 'Serif' | 'Handwriting' | 'Mono'

export interface GoogleFont {
  id: string
  name: string
  group: FontGroup
  /** The axes asked for, as the Google Fonts css2 API spells them; empty for single-weight fonts. */
  axes: string
  fallback: string
  /** Some hands are drawn small; this brings them up to the size of the rest. */
  scale?: number
}

const ITAL = 'ital,wght@0,400;0,700;1,400;1,700'
const SANS = 'system-ui, sans-serif'
const SERIF = 'Georgia, serif'
const HAND = 'cursive'
const MONO = 'ui-monospace, monospace'

export const GOOGLE_FONTS: GoogleFont[] = [
  { id: 'inter', name: 'Inter', group: 'Sans', axes: ITAL, fallback: SANS },
  { id: 'dm-sans', name: 'DM Sans', group: 'Sans', axes: ITAL, fallback: SANS },
  { id: 'figtree', name: 'Figtree', group: 'Sans', axes: ITAL, fallback: SANS },
  { id: 'nunito', name: 'Nunito', group: 'Sans', axes: ITAL, fallback: SANS },
  { id: 'work-sans', name: 'Work Sans', group: 'Sans', axes: ITAL, fallback: SANS },
  { id: 'manrope', name: 'Manrope', group: 'Sans', axes: 'wght@400;700', fallback: SANS },
  { id: 'lexend', name: 'Lexend', group: 'Sans', axes: 'wght@400;700', fallback: SANS },
  { id: 'lora', name: 'Lora', group: 'Serif', axes: ITAL, fallback: SERIF },
  { id: 'merriweather', name: 'Merriweather', group: 'Serif', axes: ITAL, fallback: SERIF },
  { id: 'literata', name: 'Literata', group: 'Serif', axes: ITAL, fallback: SERIF },
  { id: 'eb-garamond', name: 'EB Garamond', group: 'Serif', axes: ITAL, fallback: SERIF },
  { id: 'crimson-pro', name: 'Crimson Pro', group: 'Serif', axes: ITAL, fallback: SERIF },
  { id: 'fraunces', name: 'Fraunces', group: 'Serif', axes: ITAL, fallback: SERIF },
  { id: 'caveat', name: 'Caveat', group: 'Handwriting', axes: 'wght@400;700', fallback: HAND, scale: 1.3 },
  { id: 'kalam', name: 'Kalam', group: 'Handwriting', axes: 'wght@400;700', fallback: HAND, scale: 1.05 },
  { id: 'patrick-hand', name: 'Patrick Hand', group: 'Handwriting', axes: '', fallback: HAND, scale: 1.15 },
  { id: 'architects-daughter', name: 'Architects Daughter', group: 'Handwriting', axes: '', fallback: HAND },
  { id: 'indie-flower', name: 'Indie Flower', group: 'Handwriting', axes: '', fallback: HAND, scale: 1.1 },
  { id: 'jetbrains-mono', name: 'JetBrains Mono', group: 'Mono', axes: ITAL, fallback: MONO },
  { id: 'ibm-plex-mono', name: 'IBM Plex Mono', group: 'Mono', axes: ITAL, fallback: MONO },
  { id: 'space-mono', name: 'Space Mono', group: 'Mono', axes: ITAL, fallback: MONO },
]

export const FONT_GROUPS: FontGroup[] = ['Sans', 'Serif', 'Handwriting', 'Mono']

const param = (f: GoogleFont, withAxes = true) => `family=${f.name.replace(/ /g, '+')}${withAxes && f.axes ? `:${f.axes}` : ''}`

export const fontById = (id: string) => GOOGLE_FONTS.find((f) => f.id === id)
export const fontStack = (f: GoogleFont) => `'${f.name}', ${f.fallback}`
export const fontHref = (f: GoogleFont) => `https://fonts.googleapis.com/css2?${param(f)}&display=swap`

/** Every Google font, cut down to the two letters the Settings tiles show: a few kilobytes in all. */
export const previewHref = () => `https://fonts.googleapis.com/css2?${GOOGLE_FONTS.map((f) => param(f, false)).join('&')}&text=Ag&display=swap`

function link(id: string, href: string) {
  let el = document.getElementById(id) as HTMLLinkElement | null
  if (!el) {
    el = document.createElement('link')
    el.id = id
    el.rel = 'stylesheet'
    document.head.appendChild(el)
  }
  if (el.href !== href) el.href = href
}

/**
 * Puts the page font in place. A Google font is fetched and set as the page and heading font;
 * a built-in one (sans, serif, mono) goes back to the theme's own. The choice is kept in localStorage
 * too, so index.html can put it in place before the first paint.
 */
export function applyPageFont(font: string) {
  const root = document.documentElement
  const g = font.startsWith('g:') ? fontById(font.slice(2)) : undefined
  if (g) {
    link('nd-page-font', fontHref(g))
    root.dataset.font = 'google'
    root.style.setProperty('--page-font', fontStack(g))
    root.style.setProperty('--head-font', fontStack(g))
    root.style.setProperty('--page-scale', String(g.scale ?? 1))
    localStorage.setItem('nd-font', JSON.stringify({ href: fontHref(g), stack: fontStack(g), scale: g.scale ?? 1 }))
  } else {
    document.getElementById('nd-page-font')?.remove()
    root.dataset.font = font
    root.style.removeProperty('--page-font')
    root.style.removeProperty('--head-font')
    root.style.removeProperty('--page-scale')
    localStorage.removeItem('nd-font')
  }
}

export const loadPreviews = () => link('nd-font-previews', previewHref())
