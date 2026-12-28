import type { JSONContent } from '@tiptap/react'
import { getStroke } from 'perfect-freehand'
import { db, type TreeNode } from './db'
import { upgradeDocColors } from './editor/colors'
import { SIZES, type Ink, type Stroke } from './editor/drawing'

export type ExportFormat = 'pdf' | 'markdown' | 'html'

function safeFilename(title: string, ext: string) {
  const base =
    (title || 'Untitled')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\p{Cc}/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'Untitled'
  return `${base}.${ext}`
}

function escHtml(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function safeUrl(raw: string | undefined | null) {
  if (!raw) return ''
  const s = raw.trim()
  if (/^(https?:|mailto:|data:image\/)/i.test(s)) return s
  return ''
}

function safeStyleColor(raw: unknown) {
  if (typeof raw !== 'string') return ''
  const s = raw.trim()
  if (/^var\(--(?:tc|hl)-[a-z]+\)$/.test(s)) return s
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return s
  if (/^rgba?\([\d.,\s/%]+\)$/i.test(s)) return s
  return ''
}

function safeFontFamily(raw: unknown) {
  if (typeof raw !== 'string') return ''
  const s = raw.trim()
  if (s === 'var(--font-ui)') return "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
  if (s === 'var(--font-serif)') return "Georgia, 'Times New Roman', serif"
  if (s === 'var(--font-mono)') return "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
  if (/^[a-zA-Z0-9\s,'"-]+$/.test(s)) return s
  return ''
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/* ---------- Drawing SVG renderer (white-theme inks) ---------- */
const WHITE_DRAW_INK: Record<Ink, string> = {
  ink: '#1f1f1f',
  red: '#c93b36',
  orange: '#c76208',
  green: '#2f7550',
  blue: '#256ea1',
  purple: '#7d4fa3',
}

function strokePathD(stroke: Stroke) {
  const pts: [number, number, number][] = []
  for (let i = 0; i + 2 < stroke.pts.length; i += 3) {
    pts.push([stroke.pts[i], stroke.pts[i + 1], stroke.pts[i + 2]])
  }
  if (!pts.length) return ''
  const size = SIZES[stroke.tool]?.[stroke.size] ?? stroke.size
  const outline = getStroke(pts, {
    size,
    thinning: stroke.tool === 'marker' ? 0.1 : 0.45,
    smoothing: 0.5,
    streamline: 0.45,
    simulatePressure: false,
  })
  if (!outline.length) return ''
  const d: string[] = [`M ${outline[0][0].toFixed(1)} ${outline[0][1].toFixed(1)}`]
  for (let i = 1; i < outline.length; i++) {
    const [x0, y0] = outline[i - 1]
    const [x1, y1] = outline[i]
    d.push(`Q ${x0.toFixed(1)} ${y0.toFixed(1)} ${((x0 + x1) / 2).toFixed(1)} ${((y0 + y1) / 2).toFixed(1)}`)
  }
  d.push('Z')
  return d.join(' ')
}

function renderDrawingSvg(node: JSONContent) {
  const strokes = (Array.isArray(node.attrs?.strokes) ? node.attrs.strokes : []) as Stroke[]
  const height = Number(node.attrs?.height) || 260
  const paths = strokes
    .map((st) => {
      const d = strokePathD(st)
      if (!d) return ''
      const fill = WHITE_DRAW_INK[st.color] ?? '#1f1f1f'
      const opacity = st.tool === 'marker' ? ' fill-opacity="0.34"' : ''
      return `<path d="${d}" fill="${fill}"${opacity} />`
    })
    .filter(Boolean)
    .join('')
  return `<div class="drawing"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 ${height}" width="100%" preserveAspectRatio="xMidYMid meet">${paths}</svg></div>`
}

/* ---------- JSONContent -> Well-formed White-theme XHTML ---------- */
function renderInlineHtml(node: JSONContent, byId?: Map<string, TreeNode>): string {
  if (node.type === 'hardBreak') return '<br />'
  if (node.type !== 'text') return renderNodeHtml(node, byId)
  let out = escHtml(node.text ?? '')
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') out = `<strong>${out}</strong>`
    else if (mark.type === 'italic') out = `<em>${out}</em>`
    else if (mark.type === 'underline') out = `<u>${out}</u>`
    else if (mark.type === 'strike') out = `<s>${out}</s>`
    else if (mark.type === 'code') out = `<code>${out}</code>`
    else if (mark.type === 'link') {
      const href = safeUrl(mark.attrs?.href as string | undefined)
      out = href ? `<a href="${escHtml(href)}" target="_blank" rel="noopener noreferrer">${out}</a>` : out
    } else if (mark.type === 'highlight') {
      const bg = safeStyleColor(mark.attrs?.color)
      out = bg ? `<mark style="background:${bg}">${out}</mark>` : `<mark>${out}</mark>`
    } else if (mark.type === 'textStyle') {
      const styles: string[] = []
      const col = safeStyleColor(mark.attrs?.color)
      if (col) styles.push(`color:${col}`)
      const fam = safeFontFamily(mark.attrs?.fontFamily)
      if (fam) styles.push(`font-family:${fam}`)
      if (typeof mark.attrs?.fontSize === 'string' && /^\d+(\.\d+)?px$/.test(mark.attrs.fontSize)) {
        styles.push(`font-size:${mark.attrs.fontSize}`)
      }
      if (styles.length) out = `<span style="${styles.join(';')}">${out}</span>`
    }
  }
  return out
}

function alignAttr(node: JSONContent) {
  const a = node.attrs?.textAlign
  return a === 'center' || a === 'right' || a === 'justify' ? ` style="text-align:${a}"` : ''
}

function renderChildrenHtml(node: JSONContent, byId?: Map<string, TreeNode>) {
  return (node.content ?? []).map((c) => renderNodeHtml(c, byId)).join('')
}

function renderNodeHtml(node: JSONContent, byId?: Map<string, TreeNode>): string {
  switch (node.type) {
    case 'doc':
      return renderChildrenHtml(node, byId)
    case 'text':
    case 'hardBreak':
      return renderInlineHtml(node, byId)
    case 'paragraph': {
      const inner = (node.content ?? []).map((c) => renderInlineHtml(c, byId)).join('')
      return `<p${alignAttr(node)}>${inner || '&#160;'}</p>`
    }
    case 'heading': {
      const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 1))
      const inner = (node.content ?? []).map((c) => renderInlineHtml(c, byId)).join('')
      return `<h${level}${alignAttr(node)}>${inner}</h${level}>`
    }
    case 'bulletList':
      return `<ul>${renderChildrenHtml(node, byId)}</ul>`
    case 'orderedList': {
      const start = Number(node.attrs?.start)
      const attr = start && start !== 1 ? ` start="${start}"` : ''
      return `<ol${attr}>${renderChildrenHtml(node, byId)}</ol>`
    }
    case 'listItem':
      return `<li>${renderChildrenHtml(node, byId)}</li>`
    case 'taskList':
      return `<ul class="task-list">${renderChildrenHtml(node, byId)}</ul>`
    case 'taskItem': {
      const checked = !!node.attrs?.checked
      return `<li class="task-item${checked ? ' done' : ''}"><span class="task-box">${checked ? '&#9745;' : '&#9744;'}</span><div class="task-body">${renderChildrenHtml(node, byId)}</div></li>`
    }
    case 'blockquote':
      return `<blockquote>${renderChildrenHtml(node, byId)}</blockquote>`
    case 'codeBlock': {
      const text = (node.content ?? []).map((c) => c.text ?? '').join('')
      const lang = typeof node.attrs?.language === 'string' && node.attrs.language ? ` data-lang="${escHtml(node.attrs.language)}"` : ''
      return `<pre${lang}><code>${escHtml(text)}</code></pre>`
    }
    case 'callout':
      return `<div class="callout">${renderChildrenHtml(node, byId)}</div>`
    case 'details':
      return `<details open="open">${renderChildrenHtml(node, byId)}</details>`
    case 'detailsSummary':
      return `<summary>${(node.content ?? []).map((c) => renderInlineHtml(c, byId)).join('')}</summary>`
    case 'detailsContent':
      return `<div class="details-body">${renderChildrenHtml(node, byId)}</div>`
    case 'horizontalRule':
      return '<hr />'
    case 'table':
      return `<table><tbody>${renderChildrenHtml(node, byId)}</tbody></table>`
    case 'tableRow':
      return `<tr>${renderChildrenHtml(node, byId)}</tr>`
    case 'tableHeader':
    case 'tableCell': {
      const tag = node.type === 'tableHeader' ? 'th' : 'td'
      const attrs: string[] = []
      if (Number(node.attrs?.colspan) > 1) attrs.push(`colspan="${Number(node.attrs?.colspan)}"`)
      if (Number(node.attrs?.rowspan) > 1) attrs.push(`rowspan="${Number(node.attrs?.rowspan)}"`)
      return `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>${renderChildrenHtml(node, byId)}</${tag}>`
    }
    case 'image': {
      const src = safeUrl(node.attrs?.src as string | undefined)
      if (!src) return ''
      const alt = escHtml((node.attrs?.alt as string | undefined) ?? '')
      const w = Number(node.attrs?.width)
      const style = w > 0 ? ` style="max-width:100%;width:${w}px"` : ''
      return `<figure><img src="${escHtml(src)}" alt="${alt}"${style} /></figure>`
    }
    case 'drawing':
      return renderDrawingSvg(node)
    case 'pageLink': {
      const id = node.attrs?.id as string | undefined
      const target = id ? byId?.get(id) : undefined
      const label = target && !target.trashedAt ? target.title || 'Untitled' : 'Linked page'
      return `<p class="page-link">&#128196; ${escHtml(label)}</p>`
    }
    default:
      return renderChildrenHtml(node, byId)
  }
}

function activePageFontCss() {
  const fontAttr = document.documentElement.dataset.font
  if (fontAttr === 'serif') return "Georgia, 'Times New Roman', serif"
  if (fontAttr === 'mono') return "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
  return "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
}

function buildWhiteCss(fontFamily: string) {
  return `
:root, .export-root {
  --bg: #ffffff;
  --ink: #1f1f1f;
  --ink-soft: #4a4a47;
  --muted: #6b6a67;
  --line: #e4e4e0;
  --line-strong: #cfcfc9;
  --code-bg: #f6f6f4;
  --callout: #f6f6f4;
  --link: #1f5ca8;
  --hl-yellow: #fbf3db;
  --hl-green: #edf3ec;
  --hl-blue: #e7f3f8;
  --hl-pink: #f9eef3;
  --hl-purple: #f6f3f9;
  --hl-orange: #faebdd;
  --hl-red: #fdebec;
  --hl-teal: #e6f4f1;
  --hl-grey: #f1f1ef;
  --hl-brown: #f4eeee;
  --tc-white: #1f1f1f;
  --tc-black: #1f1f1f;
  --tc-grey: #6b6a67;
  --tc-brown: #8f5c45;
  --tc-red: #c93b36;
  --tc-orange: #c76208;
  --tc-yellow: #a87614;
  --tc-green: #2f7550;
  --tc-teal: #217370;
  --tc-blue: #256ea1;
  --tc-purple: #7d4fa3;
  --tc-pink: #b53d7c;
  color-scheme: light;
}
* { box-sizing: border-box; }
html, body, .export-root {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: #1f1f1f;
  font-family: ${fontFamily};
  font-size: 15px;
  line-height: 1.65;
  -webkit-font-smoothing: antialiased;
}
main {
  max-width: 720px;
  margin: 0 auto;
  padding: 40px 32px 56px;
}
.pdf-surface main {
  max-width: none;
  padding: 0;
}
h1.doc-title {
  margin: 0 0 18px;
  font-size: 30px;
  line-height: 1.2;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #111111;
}
h1, h2, h3 {
  color: #111111;
  font-weight: 700;
  margin: 24px 0 8px;
}
h1 { font-size: 1.75em; line-height: 1.25; }
h2 { font-size: 1.375em; line-height: 1.3; }
h3 { font-size: 1.125em; line-height: 1.35; }
p { margin: 0 0 9px; }
a { color: var(--link); text-decoration: underline; text-underline-offset: 2px; }
mark { background: var(--hl-yellow); color: inherit; border-radius: 2px; padding: 0 2px; }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.88em;
  background: var(--code-bg);
  padding: 1px 5px;
  border-radius: 4px;
}
pre {
  background: var(--code-bg);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 14px;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13px;
  line-height: 1.55;
  margin: 12px 0;
}
pre code { background: none; padding: 0; font-size: inherit; }
blockquote {
  margin: 12px 0;
  padding: 2px 0 2px 14px;
  border-left: 3px solid var(--line-strong);
  color: var(--ink-soft);
}
hr { border: 0; border-top: 1px solid var(--line-strong); margin: 18px 0; }
ul, ol { margin: 6px 0 10px; padding-left: 24px; }
li { margin: 3px 0; }
li > p { margin: 0; }
ul.task-list { list-style: none; padding-left: 2px; }
li.task-item { display: flex; align-items: flex-start; gap: 8px; }
li.task-item.done .task-body { color: var(--muted); }
.task-box { flex: none; line-height: 1.5; color: var(--ink-soft); }
.callout {
  background: var(--callout);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 10px 14px;
  margin: 12px 0;
}
.callout > :last-child { margin-bottom: 0; }
details { margin: 10px 0; }
summary { font-weight: 600; }
.details-body { margin-top: 6px; padding-left: 16px; }
table {
  width: 100%;
  border-collapse: collapse;
  margin: 14px 0;
  font-size: 14px;
}
th, td { border: 1px solid var(--line-strong); padding: 7px 10px; text-align: left; vertical-align: top; }
th { background: var(--code-bg); font-weight: 600; }
figure { margin: 14px 0; }
img { max-width: 100%; height: auto; border-radius: 6px; display: block; }
.drawing { margin: 14px 0; border: 1px solid var(--line); border-radius: 8px; background: #ffffff; }
.page-link { font-weight: 500; color: var(--ink); }
`
}

export function buildWhiteHtml(title: string, content: JSONContent | null, byId?: Map<string, TreeNode>) {
  const clean = upgradeDocColors(content)
  const body = clean ? renderNodeHtml(clean, byId) : ''
  const pageTitle = title || 'Untitled'
  const css = buildWhiteCss(activePageFontCss())
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escHtml(pageTitle)}</title>
  <style>${css}</style>
</head>
<body>
  <main>
    <h1 class="doc-title">${escHtml(pageTitle)}</h1>
    ${body}
  </main>
</body>
</html>`
}

/* ---------- Direct White-Theme PDF Generator (zero print dialog, crisp HiDPI A4 pages) ---------- */
function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Builds a standards-compliant PDF 1.4 file from JPEG page slices (A4 portrait, 595.28 x 841.89 pt). */
function buildPdfFromJpegs(pages: { bytes: Uint8Array; pxW: number; pxH: number }[], marginPt = 40): Uint8Array {
  const pageW = 595.28
  const pageH = 841.89
  const drawW = pageW - marginPt * 2
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  let offset = 0
  const pushStr = (s: string) => {
    const b = enc.encode(s)
    chunks.push(b)
    offset += b.length
  }
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b)
    offset += b.length
  }

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n')

  // Objects: 1=Catalog, 2=Pages, then per page: (3+i*3)=Page, (4+i*3)=Image, (5+i*3)=Content
  const totalObjs = 2 + pages.length * 3
  const offsets: number[] = new Array(totalObjs + 1).fill(0)

  const startObj = (id: number) => {
    offsets[id] = offset
    pushStr(`${id} 0 obj\n`)
  }
  const endObj = () => pushStr('endobj\n')

  startObj(1)
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\n')
  endObj()

  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')
  startObj(2)
  pushStr(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\n`)
  endObj()

  pages.forEach((p, i) => {
    const pageId = 3 + i * 3
    const imgId = 4 + i * 3
    const contentId = 5 + i * 3
    const drawH = (p.pxH / p.pxW) * drawW
    const y = pageH - marginPt - drawH

    startObj(pageId)
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\n`,
    )
    endObj()

    startObj(imgId)
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${p.pxW} /Height ${p.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`,
    )
    pushBytes(p.bytes)
    pushStr('\nendstream\n')
    endObj()

    const stream = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${marginPt.toFixed(2)} ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`
    const streamBytes = enc.encode(stream)
    startObj(contentId)
    pushStr(`<< /Length ${streamBytes.length} >>\nstream\n`)
    pushBytes(streamBytes)
    pushStr('endstream\n')
    endObj()
  })

  const xrefPos = offset
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`)
  for (let id = 1; id <= totalObjs; id++) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`)

  const pdf = new Uint8Array(offset)
  let pos = 0
  for (const c of chunks) {
    pdf.set(c, pos)
    pos += c.length
  }
  return pdf
}

/** Finds an all-white horizontal scanline near idealY so PDF page breaks never cut through text. */
function findCleanBreakY(ctx: CanvasRenderingContext2D, w: number, idealY: number, minY: number): number {
  const bandTop = Math.max(minY, idealY - 140)
  const bandH = idealY - bandTop
  if (bandH <= 4) return idealY
  const data = ctx.getImageData(0, bandTop, w, bandH).data
  for (let row = bandH - 1; row >= 0; row--) {
    let white = true
    const rowStart = row * w * 4
    // Sample every 2nd pixel across the row for speed while catching thin strokes and hairlines.
    for (let x = 0; x < w; x += 2) {
      const idx = rowStart + x * 4
      if (data[idx] < 248 || data[idx + 1] < 248 || data[idx + 2] < 248) {
        white = false
        break
      }
    }
    if (white) return bandTop + row
  }
  return idealY
}

async function renderPdfBytes(title: string, content: JSONContent | null, byId?: Map<string, TreeNode>): Promise<Uint8Array> {
  const clean = upgradeDocColors(content)
  const body = clean ? renderNodeHtml(clean, byId) : ''
  const pageTitle = title || 'Untitled'
  const css = buildWhiteCss(activePageFontCss())
  const contentW = 680

  // 1. Measure the exact laid-out height inside a hidden same-origin iframe at the target A4 content width.
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.cssText = `position:fixed;left:-9999px;top:0;width:${contentW}px;height:1px;border:0;opacity:0;pointer-events:none;`
  document.body.appendChild(iframe)

  let totalH = 960
  try {
    const idoc = iframe.contentDocument!
    idoc.open()
    idoc.write(
      `<!doctype html><html><head><meta charset="utf-8" /><style>${css}</style></head><body class="pdf-surface"><div class="export-root"><main><h1 class="doc-title">${escHtml(pageTitle)}</h1>${body}</main></div></body></html>`,
    )
    idoc.close()
    await Promise.all(
      [...idoc.images].map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((res) => {
              img.addEventListener('load', () => res(), { once: true })
              img.addEventListener('error', () => res(), { once: true })
            }),
      ),
    )
    totalH = Math.max(120, Math.ceil(idoc.body.scrollHeight) + 16)
  } finally {
    iframe.remove()
  }

  // 2. Rasterize the full white-theme XHTML at 2x Retina resolution via SVG foreignObject -> canvas.
  const scale = 2
  const svgXml = `<svg xmlns="http://www.w3.org/2000/svg" width="${contentW}" height="${totalH}">
    <foreignObject width="100%" height="100%">
      <div xmlns="http://www.w3.org/1999/xhtml" class="export-root pdf-surface" style="width:${contentW}px;min-height:${totalH}px;background:#ffffff;">
        <style>${css}</style>
        <main><h1 class="doc-title">${escHtml(pageTitle)}</h1>${body}</main>
      </div>
    </foreignObject>
  </svg>`

  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgXml)}`
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('Could not render document for PDF export'))
    img.src = svgUrl
  })

  const fullW = contentW * scale
  const fullH = totalH * scale
  const fullCanvas = document.createElement('canvas')
  fullCanvas.width = fullW
  fullCanvas.height = fullH
  const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true })!
  fullCtx.fillStyle = '#ffffff'
  fullCtx.fillRect(0, 0, fullW, fullH)
  fullCtx.scale(scale, scale)
  fullCtx.drawImage(img, 0, 0)

  // 3. Slice cleanly into A4 pages without cutting across any line of text.
  const marginPt = 40
  const maxSliceH = Math.floor(fullW * ((841.89 - marginPt * 2) / (595.28 - marginPt * 2)))
  const slices: { bytes: Uint8Array; pxW: number; pxH: number }[] = []

  let y = 0
  while (y < fullH) {
    const remaining = fullH - y
    let sliceH = remaining
    if (remaining > maxSliceH) {
      const cleanBreak = findCleanBreakY(fullCtx, fullW, y + maxSliceH, y + Math.floor(maxSliceH * 0.5))
      sliceH = Math.max(1, cleanBreak - y)
    }

    const pageCanvas = document.createElement('canvas')
    pageCanvas.width = fullW
    pageCanvas.height = sliceH
    const pctx = pageCanvas.getContext('2d')!
    pctx.fillStyle = '#ffffff'
    pctx.fillRect(0, 0, fullW, sliceH)
    pctx.drawImage(fullCanvas, 0, y, fullW, sliceH, 0, 0, fullW, sliceH)

    const jpegUrl = pageCanvas.toDataURL('image/jpeg', 0.94)
    slices.push({ bytes: dataUrlToBytes(jpegUrl), pxW: fullW, pxH: sliceH })
    y += sliceH
  }

  return buildPdfFromJpegs(slices, marginPt)
}

/* ---------- JSONContent -> Markdown ---------- */
function inlineMd(node: JSONContent, byId?: Map<string, TreeNode>): string {
  if (node.type === 'hardBreak') return '  \n'
  if (node.type !== 'text') return nodeMd(node, byId, '')
  const text = node.text ?? ''
  if (!text) return ''
  const marks = node.marks ?? []
  const isCode = marks.some((m) => m.type === 'code')
  if (isCode) {
    const ticks = text.includes('`') ? '``' : '`'
    let out = `${ticks}${text}${ticks}`
    const link = marks.find((m) => m.type === 'link')
    if (link?.attrs?.href) out = `[${out}](${String(link.attrs.href)})`
    return out
  }
  let out = text
  for (const m of marks) {
    if (m.type === 'bold') out = `**${out}**`
    else if (m.type === 'italic') out = `*${out}*`
    else if (m.type === 'strike') out = `~~${out}~~`
    else if (m.type === 'underline') out = `<u>${out}</u>`
    else if (m.type === 'highlight') out = `<mark>${out}</mark>`
    else if (m.type === 'link' && m.attrs?.href) out = `[${out}](${String(m.attrs.href)})`
  }
  return out
}

function inlineChildrenMd(node: JSONContent, byId?: Map<string, TreeNode>) {
  return (node.content ?? []).map((c) => inlineMd(c, byId)).join('')
}

function tableCellText(cell: JSONContent, byId?: Map<string, TreeNode>) {
  return (cell.content ?? [])
    .map((c) => inlineChildrenMd(c, byId))
    .join('<br />')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ')
    .trim()
}

function nodeMd(node: JSONContent, byId: Map<string, TreeNode> | undefined, indent: string): string {
  switch (node.type) {
    case 'doc':
      return (node.content ?? []).map((c) => nodeMd(c, byId, '')).filter(Boolean).join('\n\n')
    case 'paragraph':
      return inlineChildrenMd(node, byId)
    case 'heading': {
      const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 1))
      return `${'#'.repeat(level)} ${inlineChildrenMd(node, byId)}`
    }
    case 'bulletList':
      return (node.content ?? []).map((li) => listItemMd(li, byId, indent, '- ')).join('\n')
    case 'orderedList': {
      const start = Number(node.attrs?.start) || 1
      return (node.content ?? []).map((li, i) => listItemMd(li, byId, indent, `${start + i}. `)).join('\n')
    }
    case 'taskList':
      return (node.content ?? []).map((li) => listItemMd(li, byId, indent, li.attrs?.checked ? '- [x] ' : '- [ ] ')).join('\n')
    case 'blockquote':
    case 'callout': {
      const inner = (node.content ?? []).map((c) => nodeMd(c, byId, '')).filter(Boolean).join('\n\n')
      return inner
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n')
    }
    case 'codeBlock': {
      const lang = typeof node.attrs?.language === 'string' ? node.attrs.language : ''
      const code = (node.content ?? []).map((c) => c.text ?? '').join('')
      return `\`\`\`${lang}\n${code}\n\`\`\``
    }
    case 'horizontalRule':
      return '---'
    case 'details': {
      const sum = node.content?.find((c) => c.type === 'detailsSummary')
      const body = node.content?.find((c) => c.type === 'detailsContent')
      const sumText = sum ? inlineChildrenMd(sum, byId) : 'Details'
      const bodyText = body ? (body.content ?? []).map((c) => nodeMd(c, byId, '')).filter(Boolean).join('\n\n') : ''
      return `<details>\n<summary>${sumText}</summary>\n\n${bodyText}\n</details>`
    }
    case 'table': {
      const rows = (node.content ?? []).filter((r) => r.type === 'tableRow')
      if (!rows.length) return ''
      const matrix = rows.map((r) => (r.content ?? []).map((c) => tableCellText(c, byId)))
      const cols = Math.max(...matrix.map((r) => r.length), 1)
      const padRow = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ')} |`
      const sep = `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`
      return [padRow(matrix[0]), sep, ...matrix.slice(1).map(padRow)].join('\n')
    }
    case 'image': {
      const src = typeof node.attrs?.src === 'string' ? node.attrs.src : ''
      const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : ''
      return src ? `![${alt}](${src})` : ''
    }
    case 'pageLink': {
      const id = node.attrs?.id as string | undefined
      const target = id ? byId?.get(id) : undefined
      const label = target && !target.trashedAt ? target.title || 'Untitled' : 'Linked page'
      return `[[${label}]]`
    }
    case 'drawing':
      return '*(Drawing)*'
    default:
      return (node.content ?? []).map((c) => nodeMd(c, byId, indent)).filter(Boolean).join('\n\n')
  }
}

function listItemMd(li: JSONContent, byId: Map<string, TreeNode> | undefined, indent: string, bullet: string): string {
  const parts = li.content ?? []
  if (!parts.length) return `${indent}${bullet}`
  const first = parts[0].type === 'paragraph' ? inlineChildrenMd(parts[0], byId) : nodeMd(parts[0], byId, indent + '  ')
  const rest = parts.slice(1).map((c) => {
    if (c.type === 'bulletList' || c.type === 'orderedList' || c.type === 'taskList') {
      return nodeMd(c, byId, indent + '  ')
    }
    const text = nodeMd(c, byId, indent + '  ')
    return text
      .split('\n')
      .map((l) => `${indent}  ${l}`)
      .join('\n')
  })
  return [`${indent}${bullet}${first}`, ...rest.filter(Boolean)].join('\n')
}

export function buildMarkdown(title: string, content: JSONContent | null, byId?: Map<string, TreeNode>) {
  const heading = `# ${title || 'Untitled'}`
  const body = content ? nodeMd(content, byId, '').trim() : ''
  return body ? `${heading}\n\n${body}\n` : `${heading}\n`
}

/* ---------- Public export entrypoint ---------- */
export async function exportPage(
  node: TreeNode,
  format: ExportFormat,
  liveContent?: JSONContent | null,
  byId?: Map<string, TreeNode>,
) {
  const title = node.title || 'Untitled'
  const content = liveContent !== undefined ? liveContent : ((await db.docs.get(node.id))?.content ?? null)

  if (format === 'markdown') {
    const md = buildMarkdown(title, content, byId)
    triggerDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), safeFilename(title, 'md'))
    return
  }

  if (format === 'html') {
    const html = buildWhiteHtml(title, content, byId)
    triggerDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), safeFilename(title, 'html'))
    return
  }

  // Direct .pdf file download (no print dialog) in clean white theme.
  const pdfBytes = await renderPdfBytes(title, content, byId)
  triggerDownload(new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }), safeFilename(title, 'pdf'))
}
