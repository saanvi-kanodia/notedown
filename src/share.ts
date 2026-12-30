import type { JSONContent } from '@tiptap/react'
import { newPage } from './actions'
import { db, type TreeNode } from './db'
import { strokesToSvg, type Stroke } from './editor/drawing'
import { imageToDataUrl } from './editor/nodes'
import { fontStack, GOOGLE_FONTS } from './fonts'
import { holdLayout, useUI } from './store'
import type { Picture } from './word/write'

/* A page out as a PDF or a Word document, and Word documents in as pages. Everything happens in this browser. */

const say = (text: string) => useUI.getState().showToast({ text })
const fileName = (title: string) => (title.trim() || 'Untitled').replace(/[\\/:*?"<>|\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled'

/* ---------- Pictures ---------- */

function loadImage(src: string, anonymous = false): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    if (anonymous) img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not read that image'))
    img.src = src
  })
}

const dataBytes = (url: string) => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0))

function asPng(img: HTMLImageElement, width: number, height: number): Picture {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(width))
  c.height = Math.max(1, Math.round(height))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return { data: dataBytes(c.toDataURL('image/png')), type: 'png', width: c.width, height: c.height }
}

async function picture(src: string): Promise<Picture | null> {
  try {
    const type = /^data:image\/(png|jpeg|gif);base64,/.exec(src)?.[1] as Picture['type'] | undefined
    const img = await loadImage(src, !src.startsWith('data:'))
    if (type) return { data: dataBytes(src), type, width: img.naturalWidth, height: img.naturalHeight }
    return asPng(img, img.naturalWidth, img.naturalHeight)
  } catch {
    // Another site's picture that it does not let others copy: the document gets a link to it instead.
    return null
  }
}

async function inkPicture(strokes: Stroke[], box: { x: number; y: number; w: number; h: number }): Promise<Picture | null> {
  try {
    const scale = Math.min(2, 4000 / Math.max(box.w, box.h))
    const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(strokesToSvg(strokes, box, scale))}`)
    return asPng(img, box.w * scale, box.h * scale)
  } catch {
    return null
  }
}

/* ---------- Out ---------- */

export async function saveWord(node: TreeNode, content: JSONContent | null) {
  try {
    const { writeDocx } = await import('./word/write')
    const [ink, stickies] = await Promise.all([db.inks.get(node.id), db.stickies.where('pageId').equals(node.id).sortBy('createdAt')])
    const strokes = (ink?.strokes ?? []) as Stroke[]
    let over: Picture | null = null
    if (strokes.length) {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
      for (const s of strokes)
        for (let i = 0; i < s.pts.length; i += 3) {
          x0 = Math.min(x0, s.pts[i] - s.size)
          x1 = Math.max(x1, s.pts[i] + s.size)
          y0 = Math.min(y0, s.pts[i + 1] - s.size)
          y1 = Math.max(y1, s.pts[i + 1] + s.size)
        }
      over = await inkPicture(strokes, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
    }
    const blob = await writeDocx(
      { title: node.title.trim() || 'Untitled', content, ink: over, stickies: stickies.map((s) => s.text.trim()).filter(Boolean) },
      {
        picture,
        drawing: (list, w, h) => inkPicture(list as Stroke[], { x: 0, y: 0, w, h }),
        pageTitle: async (id) => (await db.nodes.get(id))?.title || 'Untitled',
      },
    )
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${fileName(node.title)}.docx`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    say('Saved as a Word document')
  } catch {
    say('Could not make the Word document.')
  }
}

/** Opens the browser's print window, which saves as PDF. The page prints in the light theme, on white, without the app around it. */
export async function savePdf(node: TreeNode) {
  const sheet = document.querySelector<HTMLElement>(`.sheet[data-page="${node.id}"]`)
  if (!sheet) return
  const root = document.documentElement
  const theme = root.dataset.theme
  const title = document.title
  let done = false
  const restore = () => {
    if (done) return
    done = true
    window.removeEventListener('afterprint', restore)
    window.removeEventListener('pointerdown', restore, true)
    holdLayout(false)
    if (theme) root.dataset.theme = theme
    document.title = title
    delete root.dataset.printing
    delete sheet.dataset.printing
  }
  // Browsers offer the tab's title as the file's name.
  document.title = fileName(node.title)
  root.dataset.theme = 'white'
  root.dataset.printing = window.innerWidth > 860 ? 'wide' : 'phone'
  holdLayout(true)
  sheet.dataset.printing = 'on'
  // Sizes that differ between a wide and a narrow window stay as they are on screen.
  const doc = sheet.querySelector<HTMLElement>('.doc')
  const heading = sheet.querySelector<HTMLElement>('.title-input')
  if (doc) root.style.setProperty('--print-top', `-${getComputedStyle(doc).paddingTop}`)
  if (heading) root.style.setProperty('--print-title', getComputedStyle(heading).fontSize)
  await Promise.race([
    Promise.all([document.fonts.ready, ...[...sheet.querySelectorAll('img')].map((i) => {
      i.loading = 'eager'
      return i.decode().catch(() => {})
    })]),
    new Promise((r) => setTimeout(r, 2500)),
  ])
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  // iPhone and iPad go on straight away while their print window is still reading the page, so there the next tap ends it.
  const waits = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (waits) window.addEventListener('pointerdown', restore, true)
  else window.addEventListener('afterprint', restore)
  try {
    window.print()
  } catch {
    restore()
    say('This browser cannot save a PDF.')
  }
}

// Printing with ⌘P gets the light theme too.
let before: string | undefined
window.addEventListener('beforeprint', () => {
  const root = document.documentElement
  if (root.dataset.printing) return
  before = root.dataset.theme
  root.dataset.theme = 'white'
})
window.addEventListener('afterprint', () => {
  if (before) document.documentElement.dataset.theme = before
  before = undefined
})

/* ---------- In ---------- */

const plain = (n: JSONContent): string => (n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? '\n' : (n.content ?? []).map(plain).join(n.content?.some((c) => c.type === 'text') ? '' : '\n\n'))

const MAX_FILE = 100_000_000

async function importWord(file: File, currentPageId?: string): Promise<{ skipped: number }> {
  if (file.size > MAX_FILE) throw new Error('is too large')
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf.slice(0, 4))
  // The old .doc format, from before Word 2007, is a different kind of file. A .docx with a password is wrapped in it.
  if (head[0] === 0xd0 && head[1] === 0xcf && /\.docx$/i.test(file.name)) throw new Error('is locked with a password. Save a copy without the password, then import that')
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error('is in the old .doc format. Open it in Word or Google Docs, save it as .docx, then import that')
  if (head[0] !== 0x50 || head[1] !== 0x4b) throw new Error('is not a Word document')
  const { readDocx } = await import('./word/read')
  let read
  try {
    read = await readDocx(buf, file.name, {
      picture: (bytes, mime) => imageToDataUrl(new File([bytes], 'picture', { type: mime })),
      font: (name) => {
        const f = GOOGLE_FONTS.find((g) => g.name.toLowerCase() === name.toLowerCase())
        return f ? fontStack(f) : null
      },
    })
  } catch {
    throw new Error('could not be read. It may be damaged or locked with a password')
  }
  await newPage(currentPageId, { title: read.title, content: read.content, text: plain(read.content) })
  return read
}

/** Asks for Word documents and makes a page from each. */
export function pickWord(currentPageId?: string) {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = '.docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword'
  input.onchange = async () => {
    const files = [...(input.files ?? [])]
    let made = 0
    let skipped = 0
    let problem = ''
    for (const f of files) {
      try {
        skipped += (await importWord(f, currentPageId)).skipped
        made++
      } catch (e) {
        problem ||= `“${f.name}” ${(e as Error).message}.`
      }
    }
    if (problem) say(problem)
    else if (made) say(`${made === 1 ? 'Word document imported' : `${made} Word documents imported`}${skipped ? `, without ${skipped} picture${skipped === 1 ? '' : 's'} browsers cannot show` : ''}`)
  }
  input.click()
}
