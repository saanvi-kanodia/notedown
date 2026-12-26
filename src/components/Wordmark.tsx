import { useLayoutEffect, useRef, useState } from 'react'
import { Logo } from './Logo'

/* The NoteDown wordmark in halftone: the letters are drawn once out of sight, then rebuilt from dots on a
   slanted screen. Dots are full on the left and shrink across the word, so "Note" reads solid and "Down"
   opens into a dot screen. The ink is the wordmark's own colour, so it follows the theme. Until the
   dots are drawn (or if they can't be), the plain text shows. */

const CELL = 1.6 // dot spacing, in CSS pixels
const ANGLE = (-22 * Math.PI) / 180 // the screen's slant
const FADE = 0.5 // how small the dots get at the right end (1 = no fade)

export function Wordmark() {
  const link = useRef<HTMLAnchorElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState(false)

  useLayoutEffect(() => {
    const a = link.current
    const c = canvas.current
    if (!a || !c) return
    let alive = true

    const draw = () => {
      if (!alive) return
      const parts = [...a.querySelectorAll<HTMLSpanElement>('.wm-a, .wm-b')]
      const css = getComputedStyle(a)
      const ink = css.color
      const fonts = parts.map((s) => {
        const st = getComputedStyle(s)
        return `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`
      })

      // 1. The letters, large and out of sight, to read their shape from.
      const K = 4
      const m = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      if (!m) return
      let x = 0
      let ascent = 0
      let descent = 0
      const runs = parts.map((s, i) => {
        m.font = fonts[i]
        const t = m.measureText(s.textContent ?? '')
        const run = { text: s.textContent ?? '', font: fonts[i], x }
        x += t.width
        ascent = Math.max(ascent, t.actualBoundingBoxAscent)
        descent = Math.max(descent, t.actualBoundingBoxDescent)
        return run
      })
      const pad = 2
      const w = Math.ceil(x + pad * 2)
      const h = Math.ceil(ascent + descent + pad * 2)
      m.canvas.width = w * K
      m.canvas.height = h * K
      m.scale(K, K)
      m.fillStyle = '#000'
      for (const r of runs) {
        m.font = r.font
        m.fillText(r.text, pad + r.x, pad + ascent)
      }
      const alpha = m.getImageData(0, 0, w * K, h * K).data
      const cover = (cx: number, cy: number, r: number) => {
        // Share of the cell around (cx, cy) the letters fill.
        let sum = 0
        let n = 0
        const x0 = Math.max(0, Math.floor((cx - r) * K)), x1 = Math.min(w * K - 1, Math.ceil((cx + r) * K))
        const y0 = Math.max(0, Math.floor((cy - r) * K)), y1 = Math.min(h * K - 1, Math.ceil((cy + r) * K))
        for (let yy = y0; yy <= y1; yy += 2) for (let xx = x0; xx <= x1; xx += 2) {
          sum += alpha[(yy * w * K + xx) * 4 + 3]
          n++
        }
        return n ? sum / n / 255 : 0
      }

      // 2. Dots on a slanted screen, sized by how much letter is under them and by the fade.
      const dpr = window.devicePixelRatio || 1
      c.width = w * dpr
      c.height = h * dpr
      c.style.width = `${w}px`
      c.style.height = `${h}px`
      const g = c.getContext('2d')
      if (!g) return
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      g.fillStyle = ink
      const cos = Math.cos(ANGLE), sin = Math.sin(ANGLE)
      const reach = Math.hypot(w, h)
      for (let v = -reach; v < reach; v += CELL) {
        for (let u = -reach; u < reach; u += CELL) {
          const px = w / 2 + u * cos - v * sin
          const py = h / 2 + u * sin + v * cos
          if (px < 0 || py < 0 || px > w || py > h) continue
          const k = cover(px, py, CELL / 2)
          if (k < 0.04) continue
          const fade = 1 - (1 - FADE) * Math.min(1, Math.max(0, (px - pad) / (w - pad * 2)))
          const r = (CELL / 2) * 1.32 * Math.sqrt(k * fade)
          if (r < 0.18) continue
          g.beginPath()
          g.arc(px, py, r, 0, Math.PI * 2)
          g.fill()
        }
      }
      setDrawn(true)
    }

    // Draw once the serif face is in, and again when the theme changes the ink or the screen its density.
    void document.fonts.ready.then(draw)
    const mo = new MutationObserver(() => requestAnimationFrame(draw))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    mq.addEventListener('change', draw)
    return () => {
      alive = false
      mo.disconnect()
      mq.removeEventListener('change', draw)
    }
  }, [])

  return (
    <a ref={link} className={`wordmark${drawn ? ' halftone' : ''}`} href="#/" aria-label="NoteDown, home">
      <Logo size={24} />
      <span className="wm-a">Note</span>
      <span className="wm-b">Down</span>
      <canvas ref={canvas} className="wm-dots" aria-hidden />
    </a>
  )
}
