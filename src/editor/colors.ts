import type { JSONContent } from '@tiptap/react'

const NAMED_HEX: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  red: '#ff0000',
  maroon: '#800000',
  orange: '#ffa500',
  yellow: '#ffff00',
  olive: '#808000',
  green: '#008000',
  lime: '#00ff00',
  teal: '#008080',
  cyan: '#00ffff',
  aqua: '#00ffff',
  blue: '#0000ff',
  navy: '#000080',
  purple: '#800080',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  pink: '#ffc0cb',
  brown: '#a52a2a',
}

interface RGBA {
  r: number
  g: number
  b: number
  a: number
}

function parseColor(raw: string): RGBA | null {
  const s = raw.trim().toLowerCase()
  if (!s || s === 'transparent' || s === 'none' || s === 'inherit' || s === 'initial' || s === 'unset' || s === 'currentcolor' || s === 'windowtext' || s === 'canvastext') {
    return null
  }
  const hex = NAMED_HEX[s] ?? (s.startsWith('#') ? s : null)
  if (hex) {
    const body = hex.slice(1)
    if (body.length === 3 || body.length === 4) {
      const r = parseInt(body[0] + body[0], 16)
      const g = parseInt(body[1] + body[1], 16)
      const b = parseInt(body[2] + body[2], 16)
      const a = body.length === 4 ? parseInt(body[3] + body[3], 16) / 255 : 1
      return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : { r, g, b, a }
    }
    if (body.length === 6 || body.length === 8) {
      const r = parseInt(body.slice(0, 2), 16)
      const g = parseInt(body.slice(2, 4), 16)
      const b = parseInt(body.slice(4, 6), 16)
      const a = body.length === 8 ? parseInt(body.slice(6, 8), 16) / 255 : 1
      return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : { r, g, b, a }
    }
    return null
  }
  const m = s.match(/^rgba?\(\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/)
  if (!m) return null
  const ch = (v: string) => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v))
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
  return { r: ch(m[1]), g: ch(m[2]), b: ch(m[3]), a: Number.isNaN(alpha) ? 1 : alpha }
}

function rgbToHsl(r: number, g: number, b: number) {
  const rn = Math.max(0, Math.min(255, r)) / 255
  const gn = Math.max(0, Math.min(255, g)) / 255
  const bn = Math.max(0, Math.min(255, b)) / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = 0
  if (max === rn) h = ((gn - bn) / d) % 6
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  h = Math.round(h * 60)
  if (h < 0) h += 360
  return { h, s, l }
}

/**
 * Normalizes any text colour into a theme-aware CSS token (or null for default theme ink).
 * Strips hardcoded black/white ink from pasted documents so switching light/dark themes stays readable.
 */
export function normalizeTextColor(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (/^var\(--tc-[a-z]+\)$/.test(trimmed)) return trimmed
  const rgba = parseColor(trimmed)
  if (!rgba || rgba.a < 0.05) return null
  const { h, s, l } = rgbToHsl(rgba.r, rgba.g, rgba.b)
  // Near-black or near-white hardcoded inks (e.g. pasted docs) should follow the active theme's default ink.
  if ((l < 0.24 && s < 0.22) || (l > 0.84 && s < 0.22)) return null
  if (s < 0.16) return 'var(--tc-grey)'
  if (h < 15 || h >= 340) return 'var(--tc-red)'
  if (h < 42) return l < 0.42 && s < 0.65 ? 'var(--tc-brown)' : 'var(--tc-orange)'
  if (h < 68) return 'var(--tc-yellow)'
  if (h < 155) return 'var(--tc-green)'
  if (h < 195) return 'var(--tc-teal)'
  if (h < 252) return 'var(--tc-blue)'
  if (h < 305) return 'var(--tc-purple)'
  return 'var(--tc-pink)'
}

/**
 * Normalizes any highlight background colour into a theme-aware token (or null to drop spurious white/black boxes).
 */
export function normalizeHighlightColor(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (/^var\(--hl-[a-z]+\)$/.test(trimmed)) return trimmed
  const rgba = parseColor(trimmed)
  if (!rgba || rgba.a < 0.05) return null
  const { h, s, l } = rgbToHsl(rgba.r, rgba.g, rgba.b)
  if ((l > 0.93 && s < 0.16) || (l < 0.12 && s < 0.16)) return null
  if (s < 0.14) return 'var(--hl-grey)'
  if (h < 15 || h >= 340) return 'var(--hl-red)'
  if (h < 42) return l < 0.48 && s < 0.55 ? 'var(--hl-brown)' : 'var(--hl-orange)'
  if (h < 70) return 'var(--hl-yellow)'
  if (h < 155) return 'var(--hl-green)'
  if (h < 195) return 'var(--hl-teal)'
  if (h < 252) return 'var(--hl-blue)'
  if (h < 305) return 'var(--hl-purple)'
  return 'var(--hl-pink)'
}

/** Normalizes hardcoded text and highlight colours in stored document JSON on load. */
export function upgradeDocColors(doc: JSONContent | null): JSONContent | null {
  if (!doc) return doc
  const walk = (node: JSONContent): JSONContent => {
    let marks = node.marks
    if (marks) {
      marks = marks.flatMap((m) => {
        if (m.type === 'textStyle' && typeof m.attrs?.color === 'string') {
          const next = normalizeTextColor(m.attrs.color)
          const attrs = { ...m.attrs }
          if (next) attrs.color = next
          else delete attrs.color
          const hasAny = Object.values(attrs).some((v) => v !== null && v !== undefined && v !== '')
          return hasAny ? [{ ...m, attrs }] : []
        }
        if (m.type === 'highlight' && typeof m.attrs?.color === 'string') {
          const next = normalizeHighlightColor(m.attrs.color)
          return next ? [{ ...m, attrs: { ...m.attrs, color: next } }] : []
        }
        return [m]
      })
    }
    return {
      ...node,
      ...(marks ? { marks } : {}),
      ...(node.content ? { content: node.content.map(walk) } : {}),
    }
  }
  return walk(doc)
}

/** Sanitizes inline colours in pasted HTML so pasted documents adapt cleanly across all themes. */
export function sanitizePastedHtml(html: string): string {
  if (!html || typeof DOMParser === 'undefined') return html
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  for (const el of parsed.body.querySelectorAll<HTMLElement>('[style], font, mark')) {
    if (el.tagName === 'FONT') {
      const fc = el.getAttribute('color')
      if (fc) {
        const norm = normalizeTextColor(fc)
        el.removeAttribute('color')
        if (norm) el.style.color = norm
      }
    }
    if (el.style.color) {
      const norm = normalizeTextColor(el.style.color)
      if (norm) el.style.color = norm
      else el.style.removeProperty('color')
    }
    const bg = el.getAttribute('data-color') || el.style.backgroundColor
    if (bg) {
      const norm = normalizeHighlightColor(bg)
      if (norm) {
        if (el.hasAttribute('data-color')) el.setAttribute('data-color', norm)
        if (el.style.backgroundColor) el.style.backgroundColor = norm
      } else {
        el.removeAttribute('data-color')
        el.style.removeProperty('background-color')
        if (el.tagName === 'MARK' && !el.getAttribute('style')) {
          el.replaceWith(...el.childNodes)
        }
      }
    }
  }
  return parsed.body.innerHTML
}

export const isDarkTheme = (theme: string) => theme === 'dark' || theme === 'space' || theme === 'ocean'
