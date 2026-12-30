import type { JSONContent } from '@tiptap/react'
import { MARK_HEX, nearest, TEXT_HEX, WORD_MARKS } from './colors'
import { readZip, type Zip } from './zip'

/* Reads a Word document into a page: headings, lists, checkboxes, tables, links, pictures and text styles.
   Things a page has no place for (headers, footers, comments, deleted text) are left out. */

export interface ReadHelp {
  /** Makes a picture ready for a page; throws when the browser cannot show it. */
  picture: (bytes: Uint8Array<ArrayBuffer>, mime: string) => Promise<string>
  /** The page font with this name, if there is one. */
  font: (name: string) => string | null
}
export interface ReadResult {
  title: string
  content: JSONContent
  /** Pictures in a format browsers cannot show. */
  skipped: number
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' }

/* Word files name things with prefixes that can vary, so elements are matched by their plain names. */
const kids = (el: Element | null | undefined, name?: string) => (el ? [...el.children].filter((c) => !name || c.localName === name) : [])
const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0] as Element | undefined
const attr = (el: Element | null | undefined, name: string) => {
  if (!el) return null
  for (const a of el.attributes) if (a.localName === name) return a.value
  return null
}
const val = (el: Element | null | undefined, name: string) => attr(kid(el, name), 'val')
/** A switch such as bold: there and not turned off. Undefined when it is not mentioned. */
const on = (el: Element | null | undefined, name: string): boolean | undefined => {
  const k = kid(el, name)
  return k ? !/^(0|false|off|none)$/.test(attr(k, 'val') ?? '') : undefined
}
/** The first element with this name anywhere inside. */
const deep = (el: Element, name: string) => el.getElementsByTagNameNS('*', name)[0] as Element | undefined

async function xml(zip: Zip, name: string): Promise<Element | null> {
  const text = await zip.text(name)
  if (!text) return null
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  return doc.getElementsByTagName('parsererror').length ? null : doc.documentElement
}

interface Style {
  name: string
  based: string | null
  pPr?: Element
  rPr?: Element
}
interface Item {
  level: number
  kind: 'bulletList' | 'orderedList' | 'taskList'
  checked?: boolean
  start: number
  blocks: JSONContent[]
}
interface Look {
  bold?: boolean
  italic?: boolean
}

export async function readDocx(buf: ArrayBuffer, fileName: string, help: ReadHelp): Promise<ReadResult> {
  const zip = readZip(buf)
  const root = await xml(zip, '_rels/.rels')
  const main = (kids(root).map((r) => (attr(r, 'Type')?.endsWith('/officeDocument') ? attr(r, 'Target') : null)).find(Boolean) ?? 'word/document.xml').replace(/^\//, '')
  const dir = main.slice(0, main.lastIndexOf('/') + 1)
  const base = main.slice(dir.length)
  const [doc, relDoc, styleDoc, numDoc] = await Promise.all([xml(zip, main), xml(zip, `${dir}_rels/${base}.rels`), xml(zip, `${dir}styles.xml`), xml(zip, `${dir}numbering.xml`)])
  const body = kid(doc, 'body')
  if (!body) throw new Error('not a Word document')

  const rels = new Map(kids(relDoc).map((r) => [attr(r, 'Id') ?? '', { target: attr(r, 'Target') ?? '', external: attr(r, 'TargetMode') === 'External' }]))
  const styles = new Map<string, Style>(
    kids(styleDoc, 'style').map((s) => [attr(s, 'styleId') ?? '', { name: (val(s, 'name') ?? '').toLowerCase(), based: val(s, 'basedOn'), pPr: kid(s, 'pPr'), rPr: kid(s, 'rPr') }]),
  )
  /** A style and the ones it builds on, nearest first. */
  const chain = (id: string | null): Style[] => {
    const out: Style[] = []
    for (let s = id ? styles.get(id) : undefined; s && !out.includes(s) && out.length < 20; s = s.based ? styles.get(s.based) : undefined) out.push(s)
    return out
  }
  const abstracts = new Map(kids(numDoc, 'abstractNum').map((a) => [attr(a, 'abstractNumId') ?? '', a]))
  const numbers = new Map(kids(numDoc, 'num').map((n) => [attr(n, 'numId') ?? '', n]))
  const listLevel = (numId: string, level: number) => {
    const num = numbers.get(numId)
    const over = kids(num, 'lvlOverride').find((o) => attr(o, 'ilvl') === String(level))
    const lvl = kid(over, 'lvl') ?? kids(abstracts.get(val(num, 'abstractNumId') ?? ''), 'lvl').find((l) => attr(l, 'ilvl') === String(level))
    return { fmt: val(lvl, 'numFmt') ?? 'bullet', start: Number(val(over, 'startOverride') ?? val(lvl, 'start')) || 1 }
  }
  /** The number each numbered line shows: a list picks up where it left off after other text, and starts again under a new parent. */
  const counts = new Map<string, (number | undefined)[]>()
  const seen = new Set<string>()
  const nextNumber = (numId: string, level: number, start: number) => {
    const num = numbers.get(numId)
    const family = val(num, 'abstractNumId') ?? ''
    const count = counts.get(family) ?? []
    counts.set(family, count)
    if (!seen.has(numId) && kid(num, 'lvlOverride')) count.length = 0
    seen.add(numId)
    count.length = Math.min(count.length, level + 1)
    return (count[level] = count[level] === undefined ? start : count[level]! + 1)
  }

  // The size most of the words have is the document's normal size; only other sizes are kept.
  const sizes = new Map<string, number>()
  for (const r of body.getElementsByTagNameNS('*', 'r')) {
    const sz = val(kid(r, 'rPr'), 'sz') ?? ''
    sizes.set(sz, (sizes.get(sz) ?? 0) + (r.textContent?.length ?? 0))
  }
  const usual = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  const defaultSize = val(kid(kid(kid(styleDoc, 'docDefaults'), 'rPrDefault'), 'rPr'), 'sz') ?? '20'

  let skipped = 0

  const picture = async (id: string | null, el: Element): Promise<JSONContent | null> => {
    const rel = id ? rels.get(id) : undefined
    if (!rel) return null
    const ext = /\.(\w+)$/.exec(rel.target)?.[1].toLowerCase() ?? ''
    const path = rel.target.startsWith('/') ? rel.target.slice(1) : new URL(rel.target, `http://x/${dir}`).pathname.slice(1)
    const bytes = rel.external || !MIME[ext] ? null : await zip.bytes(decodeURIComponent(path))
    try {
      if (!bytes) throw new Error('not shown')
      const src = await help.picture(bytes, MIME[ext])
      const cx = Number(attr(deep(el, 'extent'), 'cx'))
      const rot = Number(attr(deep(el, 'xfrm'), 'rot')) || 0
      return { type: 'image', attrs: { src, alt: attr(deep(el, 'docPr'), 'descr') || null, width: cx ? Math.max(24, Math.round(cx / 9525)) : null, rotate: ((Math.round(rot / 60000) % 360) + 360) % 360, x: 0 } }
    } catch {
      skipped++
      return null
    }
  }

  const marksOf = (rPr: Element | undefined, para: Look, href: string | null, heading: boolean) => {
    const marks: NonNullable<JSONContent['marks']> = []
    const via = chain(val(rPr, 'rStyle'))
    const has = (name: string) => on(rPr, name) ?? via.map((s) => on(s.rPr, name)).find((v) => v !== undefined)
    if (has('b') ?? para.bold) marks.push({ type: 'bold' })
    if (has('i') ?? para.italic) marks.push({ type: 'italic' })
    if (!href && has('u')) marks.push({ type: 'underline' })
    if (has('strike') || has('dstrike')) marks.push({ type: 'strike' })
    const fontName = attr(kid(rPr, 'rFonts') ?? via.map((s) => kid(s.rPr, 'rFonts')).find(Boolean), 'ascii') ?? ''
    if (via.some((s) => /code|verbatim/.test(s.name)) || (!heading && /^(consolas|courier|menlo|monaco)/i.test(fontName) && !href)) return [{ type: 'code' }]
    const mark = WORD_MARKS[val(rPr, 'highlight') ?? ''] ?? nearest(attr(kid(rPr, 'shd'), 'fill') ?? '', MARK_HEX)
    if (mark) marks.push({ type: 'highlight', attrs: { color: `var(--hl-${mark})` } })
    const color = href ? null : nearest(val(rPr, 'color') ?? '', TEXT_HEX)
    const sz = val(rPr, 'sz')
    const size = !heading && sz && sz !== usual && !(usual === '' && sz === defaultSize) ? `${Math.round(Number(sz) / 1.5)}px` : null
    const font = fontName ? help.font(fontName) : null
    if (color || size || font) marks.push({ type: 'textStyle', attrs: { ...(color && { color: `var(--tc-${color})` }), ...(size && { fontSize: size }), ...(font && { fontFamily: font }) } })
    if (href) marks.push({ type: 'link', attrs: { href } })
    return marks
  }

  interface Inline {
    /** Words, and whole blocks (pictures, text boxes) found among them. */
    parts: JSONContent[]
    checked?: boolean
  }

  const inlines = async (p: Element, look: Look, heading: boolean): Promise<Inline> => {
    const out: Inline = { parts: [] }
    // Older links are written as a field: its address first, then its words.
    const fields: { code: string; shown: boolean }[] = []
    const safe = (href: string) => (/^(https?:|mailto:|tel:)/i.test(href.trim()) ? href.trim() : null)
    const text = (t: string, rPr: Element | undefined, link: string | null) => {
      const field = fields.map((f) => /HYPERLINK\s+"([^"]+)"/i.exec(f.code)?.[1]).find(Boolean)
      const href = link ?? (field ? safe(field) : null)
      const marks = marksOf(rPr, look, href, heading)
      const prev = out.parts.at(-1)
      // Word cuts sentences into many pieces; pieces that look the same join up again.
      if (prev?.type === 'text' && JSON.stringify(prev.marks ?? []) === JSON.stringify(marks)) prev.text += t
      else out.parts.push({ type: 'text', text: t, ...(marks.length && { marks }) })
    }
    const walk = async (el: Element, link: string | null): Promise<void> => {
      for (const c of kids(el)) {
        switch (c.localName) {
          case 'r': {
            const rPr = kid(c, 'rPr')
            if (on(rPr, 'vanish')) break
            for (const t of kids(c)) {
              const hidden = fields.some((f) => !f.shown)
              if (t.localName === 'fldChar') {
                const kind = attr(t, 'fldCharType')
                if (kind === 'begin') fields.push({ code: '', shown: false })
                else if (kind === 'separate' && fields.length) fields.at(-1)!.shown = true
                else if (kind === 'end') fields.pop()
              } else if (t.localName === 'instrText') {
                if (fields.length) fields.at(-1)!.code += t.textContent ?? ''
              } else if (hidden) continue
              else if (t.localName === 't') {
                if (t.textContent) text(t.textContent, rPr, link)
              } else if (t.localName === 'tab') text('\t', rPr, link)
              else if (t.localName === 'noBreakHyphen') text('\u2011', rPr, link)
              else if (t.localName === 'sym') text(/^f0(a8|6f)$/i.test(attr(t, 'char') ?? '') ? '☐' : /^f0(fe|fd|78)$/i.test(attr(t, 'char') ?? '') ? '☒' : '•', rPr, link)
              else if (t.localName === 'br' && !/page|column/.test(attr(t, 'type') ?? '')) out.parts.push({ type: 'hardBreak' })
              else if (t.localName === 'cr') out.parts.push({ type: 'hardBreak' })
              else if (/^(drawing|pict|object|AlternateContent)$/.test(t.localName)) await shape(t)
            }
            break
          }
          case 'hyperlink': {
            const rel = rels.get(attr(c, 'id') ?? '')
            await walk(c, rel ? safe(rel.target) : link)
            break
          }
          case 'fldSimple':
            fields.push({ code: attr(c, 'instr') ?? '', shown: true })
            await walk(c, link)
            fields.pop()
            break
          case 'sdt': {
            const box = kid(kid(c, 'sdtPr'), 'checkbox')
            if (box && !out.parts.some((x) => x.type !== 'text' || x.text?.trim())) out.checked = on(box, 'checked') ?? false
            else await walk(kid(c, 'sdtContent') ?? c, link)
            break
          }
          case 'ins':
          case 'moveTo':
          case 'smartTag':
          case 'customXml':
          case 'bdo':
          case 'dir':
            await walk(c, link)
            break
          case 'oMath':
          case 'oMathPara': {
            const math = [...c.getElementsByTagNameNS('*', 't')].map((t) => t.textContent).join('')
            if (math) text(math, undefined, null)
            break
          }
        }
      }
    }
    const shape = async (el: Element) => {
      // The same shape is often stored twice, for new and old versions of Word: read the first that has something in it.
      const from = el.localName === 'AlternateContent' ? (kid(el, 'Choice') ?? kid(el, 'Fallback') ?? el) : el
      const boxes = [...from.getElementsByTagNameNS('*', 'txbxContent')]
      for (const b of boxes) out.parts.push(...(await blocksOf(b)))
      const ids = [...from.getElementsByTagNameNS('*', 'blip')].map((b) => attr(b, 'embed') ?? attr(b, 'link'))
      for (const d of from.getElementsByTagNameNS('*', 'imagedata')) ids.push(attr(d, 'id'))
      for (const id of ids) {
        const pic = await picture(id, from)
        if (pic) out.parts.push(pic)
      }
    }
    await walk(p, null)
    return out
  }

  const isInline = (n: JSONContent) => n.type === 'text' || n.type === 'hardBreak'

  /** One Word paragraph as page blocks, or as a list item. */
  const paragraph = async (p: Element): Promise<{ blocks: JSONContent[]; item?: Omit<Item, 'blocks'>; quote?: boolean; code?: boolean; title?: boolean }> => {
    const pPr = kid(p, 'pPr')
    const line = chain(val(pPr, 'pStyle'))
    const names = line.map((s) => s.name)
    const outline = [pPr, ...line.map((s) => s.pPr)].map((x) => val(x, 'outlineLvl')).find((v) => v !== null && v !== undefined)
    const named = names.map((n) => /^heading (\d)/.exec(n)?.[1]).find(Boolean)
    const title = names[0] === 'title'
    const depth = named ? Number(named) : outline !== undefined && outline !== null && Number(outline) < 9 ? Number(outline) + 1 : title ? 1 : 0
    const code = names.some((n) => /^(code|source code|html preformatted|plain text|macro text)/.test(n))
    const look: Look = depth ? {} : { bold: line.map((s) => on(s.rPr, 'b')).find((v) => v !== undefined), italic: names.some((n) => /quote/.test(n)) ? undefined : line.map((s) => on(s.rPr, 'i')).find((v) => v !== undefined) }
    const { parts, checked } = await inlines(p, look, depth > 0)
    // Word's headings are bold by themselves, and so are ours.
    if (depth) for (const t of parts) if (t.marks) t.marks = t.marks.filter((m) => m.type !== 'bold')

    const jc = val(pPr, 'jc') ?? line.map((s) => val(s.pPr, 'jc')).find(Boolean)
    const align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : null
    for (const n of parts) if (n.type === 'image') n.attrs!.x = align === 'center' ? 0.5 : align === 'right' ? 1 : 0

    let tick = checked
    const first = parts[0]
    if (tick === undefined && first?.type === 'text') {
      const m = /^\s*([☐☑☒✓✔])\s*/.exec(first.text ?? '')
      if (m) {
        tick = m[1] !== '☐'
        first.text = first.text!.slice(m[0].length)
      }
    } else if (tick !== undefined && first?.type === 'text') first.text = first.text!.replace(/^\s+/, '')

    // Words and whole blocks take turns: each picture ends the line before it.
    const blocks: JSONContent[] = []
    let run: JSONContent[] = []
    const flush = (force = false) => {
      while (run.at(-1)?.type === 'hardBreak') run.pop()
      const content = run.filter((n) => n.type !== 'text' || n.text)
      run = []
      if (!content.length && !force) return
      if (content.length && !content.some((n) => n.type === 'hardBreak' || n.text?.trim()) && !force) return
      blocks.push({ type: depth ? 'heading' : 'paragraph', attrs: { textAlign: align, ...(depth && { level: Math.min(depth, 3) }) }, ...(content.length && { content }) })
    }
    for (const n of parts) {
      if (isInline(n)) run.push(n)
      else {
        flush()
        blocks.push(n)
      }
    }
    flush(!blocks.length)

    const numPr = kid(pPr, 'numPr') ?? line.map((s) => kid(s.pPr, 'numPr')).find(Boolean)
    const numId = val(numPr, 'numId') ?? line.map((s) => val(kid(s.pPr, 'numPr'), 'numId')).find(Boolean)
    const level = Math.min(8, Number(val(numPr, 'ilvl')) || 0)
    const words = parts.some((n) => !isInline(n) || n.text?.trim())
    if (tick !== undefined && !depth) {
      const left = Number(attr(kid(pPr, 'ind'), 'left') ?? attr(kid(pPr, 'ind'), 'start')) || 0
      return { blocks, item: { level: numPr ? level : Math.max(0, Math.round(left / 360) - 1), kind: 'taskList', checked: tick, start: 1 } }
    }
    if (numId && numId !== '0' && !depth && words) {
      const { fmt, start } = listLevel(numId, level)
      const shown = nextNumber(numId, level, start)
      if (fmt !== 'none') return { blocks, item: { level, kind: fmt === 'bullet' ? 'bulletList' : 'orderedList', start: shown } }
    }
    const bottom = kid(kid(pPr, 'pBdr'), 'bottom')
    if (!words && bottom && attr(bottom, 'val') !== 'nil') return { blocks: [{ type: 'horizontalRule' }] }
    return { blocks, title, code, quote: !depth && names.some((n) => /^(intense )?quote|^block text/.test(n)) }
  }

  const listItem = (kind: Item['kind'], it: Item): JSONContent => {
    // An item has to begin with a line of text.
    const blocks = it.blocks[0]?.type === 'paragraph' ? it.blocks : [{ type: 'paragraph' }, ...it.blocks]
    return kind === 'taskList' ? { type: 'taskItem', attrs: { checked: !!it.checked }, content: blocks } : { type: 'listItem', content: blocks }
  }
  /** Items with depths, as lists inside lists. */
  const nest = (items: Item[]): JSONContent[] => {
    const out: JSONContent[] = []
    let i = 0
    while (i < items.length) {
      const { level, kind, start } = items[i]
      const list: JSONContent = { type: kind, ...(kind === 'orderedList' && { attrs: { start } }), content: [] }
      let next = start
      while (i < items.length && items[i].level <= level && items[i].kind === kind) {
        // Two numbered lists in a row stay two lists.
        if (kind === 'orderedList' && items[i].start !== next++) break
        const item = listItem(kind, items[i++])
        const under: Item[] = []
        while (i < items.length && items[i].level > level) under.push(items[i++])
        if (under.length) item.content!.push(...nest(under))
        list.content!.push(item)
      }
      out.push(list)
    }
    return out
  }

  const table = async (tbl: Element): Promise<JSONContent | null> => {
    const rows: { cell: JSONContent; col: number }[][] = []
    const open = new Map<number, JSONContent>()
    for (const tr of kids(tbl).flatMap((c) => (c.localName === 'tr' ? [c] : c.localName === 'sdt' ? kids(kid(c, 'sdtContent'), 'tr') : []))) {
      if (kid(kid(tr, 'trPr'), 'del')) continue
      const head = on(kid(tr, 'trPr'), 'tblHeader')
      const row: { cell: JSONContent; col: number }[] = []
      let col = Number(val(kid(tr, 'trPr'), 'gridBefore')) || 0
      for (const tc of kids(tr).flatMap((c) => (c.localName === 'tc' ? [c] : c.localName === 'sdt' ? kids(kid(c, 'sdtContent'), 'tc') : []))) {
        const pr = kid(tc, 'tcPr')
        const colspan = Number(val(pr, 'gridSpan')) || 1
        const merge = kid(pr, 'vMerge')
        const above = open.get(col)
        if (merge && attr(merge, 'val') !== 'restart' && above) above.attrs!.rowspan++
        else {
          const content = await blocksOf(tc)
          if (head) for (const b of content) for (const t of b.content ?? []) if (t.marks) t.marks = t.marks.filter((m) => m.type !== 'bold')
          const cell: JSONContent = { type: head ? 'tableHeader' : 'tableCell', attrs: { colspan, rowspan: 1, colwidth: null }, content: content.length ? content : [{ type: 'paragraph' }] }
          if (merge) open.set(col, cell)
          else open.delete(col)
          row.push({ cell, col })
        }
        col += colspan
      }
      rows.push(row)
    }
    const content = rows.map((r) => ({ type: 'tableRow', content: r.map((c) => c.cell) }))
    // A row whose every cell continues from above adds nothing of its own.
    const kept = content.filter((r) => r.content.length)
    return kept.length ? { type: 'table', content: kept } : null
  }

  let firstTitle: string | null = null

  async function blocksOf(parent: Element): Promise<JSONContent[]> {
    const out: JSONContent[] = []
    let items: Item[] = []
    const endList = () => {
      if (items.length) out.push(...nest(items))
      items = []
    }
    const each = async (el: Element): Promise<void> => {
      for (const c of kids(el)) {
        if (c.localName === 'p') {
          const { blocks, item, quote, code, title } = await paragraph(c)
          if (item) {
            items.push({ ...item, blocks })
            continue
          }
          endList()
          const words = blocks.map((b) => (b.content ?? []).map((t) => t.text ?? (t.type === 'hardBreak' ? '\n' : '')).join('')).join('\n')
          if (title && firstTitle === null && !out.length && parent === body && words.trim()) {
            firstTitle = words.replace(/\s+/g, ' ').trim()
            out.push(...blocks.filter((b) => b.type !== 'heading'))
          } else if (code) {
            const prev = out.at(-1)
            if (prev?.type === 'codeBlock') prev.content = [{ type: 'text', text: `${prev.content?.[0]?.text ?? ''}\n${words}` }]
            else out.push({ type: 'codeBlock', attrs: { language: null }, ...(words && { content: [{ type: 'text', text: words }] }) })
          } else if (quote) {
            const prev = out.at(-1)
            if (prev?.type === 'blockquote') prev.content!.push(...blocks)
            else out.push({ type: 'blockquote', content: blocks })
          } else out.push(...blocks)
        } else if (c.localName === 'tbl') {
          endList()
          const t = await table(c)
          if (t) out.push(t)
        } else if (c.localName === 'sdt') await each(kid(c, 'sdtContent') ?? c)
        else if (/^(ins|moveTo|customXml|smartTag)$/.test(c.localName)) await each(c)
      }
    }
    await each(parent)
    endList()
    return out
  }

  const raw = await blocksOf(body)
  // Word documents space things out with empty lines; the page has its own spacing.
  const empty = (n?: JSONContent) => n?.type === 'paragraph' && !n.content?.length
  const content = raw.filter((n, i) => !empty(n) || (i > 0 && raw[i - 1].type === 'paragraph' && !empty(raw[i - 1]) && raw[i + 1]?.type === 'paragraph' && !empty(raw[i + 1])))
  const name = fileName.replace(/\.docx?$/i, '').trim()
  return { title: (firstTitle ?? name).slice(0, 200), content: { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }, skipped }
}
