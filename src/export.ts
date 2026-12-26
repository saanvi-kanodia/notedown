import type { JSONContent } from '@tiptap/react'
import { getStroke } from 'perfect-freehand'
import { db, type TreeNode } from './db'
import { upgradeDocColors } from './editor/colors'
import { SIZES, type Ink, type Stroke } from './editor/drawing'

export type ExportFormat = 'pdf' | 'markdown' | 'html'

function safeFilename(title: string, ext: string) {
  const base = (title || 'Untitled')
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
  return `<div class="drawing"><svg viewBox="0 0 1000 ${height}" width="100%" preserveAspectRatio="xMidYMid meet">${paths}</svg></div>`
}

/* ---------- JSONContent -> White-theme HTML ---------- */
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
      return `<p${alignAttr(node)}>${inner || '&nbsp;'}</p>`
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
      return `<li class="task-item${checked ? ' done' : ''}"><span class="task-box">${checked ? '☑' : '☐'}</span><div class="task-body">${renderChildrenHtml(node, byId)}</div></li>`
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
      return `<details open>${renderChildrenHtml(node, byId)}</details>`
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
      return `<p class="page-link">📄 ${escHtml(label)}</p>`
    }
    default:
      return renderChildrenHtml(node, byId)
  }
}

const WHITE_EXPORT_CSS = `
:root {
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
html, body {
  margin: 0;
  padding: 0;
  background: #ffffff !important;
  color: var(--ink) !important;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  font-size: 16px;
  line-height: 1.65;
  -webkit-font-smoothing: antialiased;
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}
main {
  max-width: 760px;
  margin: 0 auto;
  padding: 48px 32px 64px;
}
h1.doc-title {
  margin: 0 0 20px;
  font-size: 32px;
  line-height: 1.2;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #111111;
}
h1, h2, h3 {
  color: #111111;
  font-weight: 700;
  margin: 26px 0 8px;
  break-after: avoid;
}
h1 { font-size: 1.75em; line-height: 1.25; }
h2 { font-size: 1.375em; line-height: 1.3; }
h3 { font-size: 1.125em; line-height: 1.35; }
p { margin: 0 0 10px; }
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
  padding: 14px 16px;
  overflow-x: auto;
  font-size: 13.5px;
  line-height: 1.55;
  margin: 14px 0;
  break-inside: avoid;
}
pre code { background: none; padding: 0; font-size: inherit; }
blockquote {
  margin: 14px 0;
  padding: 2px 0 2px 16px;
  border-left: 3px solid var(--line-strong);
  color: var(--ink-soft);
}
hr { border: 0; border-top: 1px solid var(--line-strong); margin: 20px 0; }
ul, ol { margin: 8px 0 12px; padding-left: 24px; }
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
  padding: 12px 16px;
  margin: 14px 0;
  break-inside: avoid;
}
.callout > :last-child { margin-bottom: 0; }
details { margin: 12px 0; }
summary { font-weight: 600; cursor: pointer; }
.details-body { margin-top: 6px; padding-left: 16px; }
table {
  width: 100%;
  border-collapse: collapse;
  margin: 16px 0;
  font-size: 14.5px;
  break-inside: avoid;
}
th, td { border: 1px solid var(--line-strong); padding: 8px 12px; text-align: left; vertical-align: top; }
th { background: var(--code-bg); font-weight: 600; }
figure { margin: 16px 0; break-inside: avoid; }
img { max-width: 100%; height: auto; border-radius: 6px; display: block; }
.drawing { margin: 16px 0; border: 1px solid var(--line); border-radius: 8px; background: #ffffff; break-inside: avoid; }
.page-link { font-weight: 500; color: var(--ink); }
@page { margin: 18mm; }
@media print {
  main { max-width: none; padding: 0; }
}
`

export function buildWhiteHtml(title: string, content: JSONContent | null, byId?: Map<string, TreeNode>) {
  const clean = upgradeDocColors(content)
  const body = clean ? renderNodeHtml(clean, byId) : ''
  const pageTitle = title || 'Untitled'
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escHtml(pageTitle)}</title>
  <style>${WHITE_EXPORT_CSS}</style>
</head>
<body>
  <main>
    <h1 class="doc-title">${escHtml(pageTitle)}</h1>
    ${body}
  </main>
</body>
</html>`
}

/* ---------- JSONContent -> Markdown ---------- */
function inlineMd(node: JSONContent, byId?: Map<string, TreeNode>): string {
  if (node.type === 'hardBreak') return '  \n'
  if (node.type !== 'text') return nodeMd(node, byId, '')
  let text = node.text ?? ''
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
      return (node.content ?? [])
        .map((li) => listItemMd(li, byId, indent, '- '))
        .join('\n')
    case 'orderedList': {
      const start = Number(node.attrs?.start) || 1
      return (node.content ?? [])
        .map((li, i) => listItemMd(li, byId, indent, `${start + i}. `))
        .join('\n')
    }
    case 'taskList':
      return (node.content ?? [])
        .map((li) => listItemMd(li, byId, indent, li.attrs?.checked ? '- [x] ' : '- [ ] '))
        .join('\n')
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

  const html = buildWhiteHtml(title, content, byId)

  if (format === 'html') {
    triggerDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), safeFilename(title, 'html'))
    return
  }

  // PDF: print the white-theme standalone document from a hidden iframe for crisp vector output.
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.cssText = 'position:fixed;left:-9999px;top:0;width:794px;height:1px;border:0;opacity:0;pointer-events:none;'
  document.body.appendChild(iframe)

  const doc = iframe.contentDocument
  const win = iframe.contentWindow
  if (!doc || !win) {
    iframe.remove()
    return
  }
  doc.open()
  doc.write(html)
  doc.close()

  const prevTitle = document.title
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    document.title = prevTitle
    iframe.remove()
  }

  const runPrint = () => {
    document.title = title
    win.addEventListener('afterprint', cleanup, { once: true })
    window.setTimeout(cleanup, 60000)
    win.focus()
    win.print()
  }

  // Wait briefly for embedded images to decode before opening the print/PDF dialog.
  const imgs = [...doc.images]
  if (imgs.length === 0) {
    window.setTimeout(runPrint, 60)
  } else {
    Promise.all(
      imgs.map(
        (img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((res) => {
                img.addEventListener('load', () => res(), { once: true })
                img.addEventListener('error', () => res(), { once: true })
              }),
      ),
    ).then(() => window.setTimeout(runPrint, 60))
  }
}
