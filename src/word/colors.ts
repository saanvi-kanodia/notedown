/* The page's colours are named after the theme's; Word needs plain values. These are the light theme's, which suit white paper. */
export const TEXT_HEX: Record<string, string> = {
  white: 'FFFFFF', black: '37352F', grey: '787774', brown: '9F6B53', red: 'D44C47', orange: 'D9730D', yellow: 'CB912F', green: '448361', teal: '2B7A78', blue: '337EA9', purple: '9065B0', pink: 'C14C8A',
}
export const MARK_HEX: Record<string, string> = {
  yellow: 'FBF3DB', orange: 'FAEBDD', red: 'FDEBEC', pink: 'F9EEF3', purple: 'F6F3F9', blue: 'E7F3F8', teal: 'E6F4F1', green: 'EDF3EC', brown: 'F4EEEE', grey: 'F1F1EF',
}
/** Word's own highlighter names. */
export const WORD_MARKS: Record<string, string> = {
  yellow: 'yellow', green: 'green', cyan: 'blue', magenta: 'pink', blue: 'blue', red: 'red', darkBlue: 'blue', darkCyan: 'teal', darkGreen: 'green', darkMagenta: 'purple', darkRed: 'red', darkYellow: 'orange', darkGray: 'grey', lightGray: 'grey',
}

const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
function hue(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = rgb(hex).map((v) => v / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: h * 60, s: d ? d / (1 - Math.abs(2 * l - 1)) : 0, l }
}

/** The page colour nearest in hue, so imported colours follow the theme; null for black, white and greys, which are plain text. */
export function nearest(hex: string, table: Record<string, string>): string | null {
  if (!/^[\da-f]{6}$/i.test(hex)) return null
  const c = hue(hex)
  if (c.s < 0.15 || c.l < 0.08 || c.l > 0.985) return null
  let best: string | null = null
  let score = Infinity
  for (const [name, value] of Object.entries(table)) {
    if (name === 'white' || name === 'black' || name === 'grey' || name === 'brown') continue
    const d = Math.abs(hue(value).h - c.h)
    const gap = Math.min(d, 360 - d)
    if (gap < score) [best, score] = [name, gap]
  }
  return best
}

export function toHex(color: string, table: Record<string, string>): string | null {
  const name = /--(?:tc|hl)-(\w+)/.exec(color)?.[1]
  if (name) return table[name] ?? null
  const hex = /^#([\da-f]{6}|[\da-f]{3})$/i.exec(color.trim())?.[1]
  if (hex) return (hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex).toUpperCase()
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(color)
  return m ? m.slice(1, 4).map((v) => Math.min(255, Number(v)).toString(16).padStart(2, '0')).join('').toUpperCase() : null
}
