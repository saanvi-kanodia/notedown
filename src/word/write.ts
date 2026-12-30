import type { JSONContent } from '@tiptap/react'
import { MARK_HEX, TEXT_HEX, toHex } from './colors'
import { writeZip } from './zip'

/* Turns a page into a Word document: real headings, lists, tables, checkboxes, links and pictures, all editable in Word. */

export interface Picture {
  data: Uint8Array<ArrayBuffer>
  type: 'png' | 'jpeg' | 'gif'
  width: number
  height: number
}
export interface WriteHelp {
  /** Loads a picture's bytes; null when the browser may not read it. */
  picture: (src: string) => Promise<Picture | null>
  /** Draws a drawing block as a picture. */
  drawing: (strokes: unknown[], width: number, height: number) => Promise<Picture | null>
  /** The title of a page a page link points at. */
  pageTitle: (id: string) => Promise<string>
}
export interface WriteInput {
  title: string
  content: JSONContent | null
  /** Ink drawn over the page, and sticky notes: Word has no place over the text for them, so they go at the end. */
  ink?: Picture | null
  stickies?: string[]
}

const COLUMN_PX = 601 // between the margins of an A4 page
const INDENT = 360
const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

/** Escapes text, leaving out characters a document may not hold. */
const esc = (s: string) =>
  s
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

interface Ctx {
  /** How far in the block sits, in twentieths of a point. */
  indent: number
  style?: string
  shade?: string
  /** List marker for the first paragraph of an item. */
  num?: { id: number; level: number }
  bold?: boolean
}

export async function writeDocx(input: WriteInput, help: WriteHelp): Promise<Blob> {
  const media: { name: string; data: Uint8Array<ArrayBuffer> }[] = []
  const rels: string[] = [
    `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>`,
    `<Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>`,
  ]
  const links = new Map<string, string>()
  const nums: { ordered: boolean; start: number }[] = []

  const linkId = (href: string) => {
    let id = links.get(href)
    if (!id) {
      id = `rId${rels.length + 1}`
      links.set(href, id)
      rels.push(`<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${esc(href)}" TargetMode="External"/>`)
    }
    return id
  }

  const run = (text: string, props = '') => {
    const inner = text
      .split(/(\n|\t)/)
      .map((t) => (t === '\n' ? '<w:br/>' : t === '\t' ? '<w:tab/>' : t ? `<w:t xml:space="preserve">${esc(t)}</w:t>` : ''))
      .join('')
    return inner ? `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${inner}</w:r>` : ''
  }

  const textRun = (n: JSONContent, bold = false) => {
    if (n.type === 'hardBreak') return '<w:r><w:br/></w:r>'
    const mark = (t: string) => n.marks?.find((m) => m.type === t)
    const style = mark('textStyle')?.attrs ?? {}
    const link = mark('link')?.attrs?.href as string | undefined
    const font = /^'?([^',]+)/.exec(String(style.fontFamily ?? ''))?.[1]
    const color = style.color ? toHex(String(style.color), TEXT_HEX) : null
    const hl = mark('highlight')
    const shade = hl ? (toHex(String(hl.attrs?.color ?? 'var(--hl-yellow)'), MARK_HEX) ?? MARK_HEX.yellow) : mark('code') ? 'F1F1EF' : null
    const px = parseFloat(String(style.fontSize ?? ''))
    // Word wants these in this order.
    const props = [
      link && '<w:rStyle w:val="Hyperlink"/>',
      mark('code') ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : font && !font.startsWith('var(') && `<w:rFonts w:ascii="${esc(font)}" w:hAnsi="${esc(font)}" w:cs="${esc(font)}"/>`,
      (mark('bold') || bold) && '<w:b/><w:bCs/>',
      mark('italic') && '<w:i/><w:iCs/>',
      mark('strike') && '<w:strike/>',
      color && `<w:color w:val="${color}"/>`,
      px > 0 && `<w:sz w:val="${Math.round(px * 1.5)}"/><w:szCs w:val="${Math.round(px * 1.5)}"/>`,
      mark('underline') && '<w:u w:val="single"/>',
      shade && `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>`,
    ]
      .filter(Boolean)
      .join('')
    const r = run(n.text ?? '', props)
    return link && /^(https?:|mailto:|tel:)/i.test(link) ? `<w:hyperlink r:id="${linkId(link)}">${r}</w:hyperlink>` : r
  }

  const para = (runs: string, ctx: Ctx, extra: { style?: string; jc?: string; border?: string } = {}) => {
    const style = extra.style ?? ctx.style
    const jc = extra.jc && extra.jc !== 'left' ? (extra.jc === 'justify' ? 'both' : extra.jc) : ''
    const props = [
      style && `<w:pStyle w:val="${style}"/>`,
      ctx.num && `<w:numPr><w:ilvl w:val="${ctx.num.level}"/><w:numId w:val="${ctx.num.id}"/></w:numPr>`,
      extra.border,
      ctx.shade && `<w:shd w:val="clear" w:color="auto" w:fill="${ctx.shade}"/>`,
      ctx.indent && !ctx.num && `<w:ind w:left="${ctx.indent}"/>`,
      jc && `<w:jc w:val="${jc}"/>`,
    ]
      .filter(Boolean)
      .join('')
    return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs}</w:p>`
  }

  const pictureRun = (p: Picture, width: number, alt = '', rotate = 0) => {
    const name = `image${media.length + 1}.${p.type}`
    media.push({ name, data: p.data })
    const id = `rId${rels.length + 1}`
    rels.push(`<Relationship Id="${id}" Type="${REL}/image" Target="media/${name}"/>`)
    const w = Math.max(1, Math.min(width, COLUMN_PX))
    const cx = Math.round(w * 9525)
    const cy = Math.max(1, Math.round((w * 9525 * p.height) / p.width))
    const n = media.length
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}" descr="${esc(alt)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm${rotate ? ` rot="${Math.round(rotate * 60000)}"` : ''}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  }

  const inline = (n: JSONContent, ctx: Ctx) => (n.content ?? []).map((c) => textRun(c, ctx.bold)).join('')

  const blocks = async (list: JSONContent[] | undefined, ctx: Ctx): Promise<string> => {
    let out = ''
    for (const n of list ?? []) out += await block(n, ctx)
    return out
  }

  const listOf = async (n: JSONContent, ctx: Ctx, level: number): Promise<string> => {
    const task = n.type === 'taskList'
    const ordered = n.type === 'orderedList'
    if (!task) nums.push({ ordered, start: Number(n.attrs?.start) || 1 })
    const id = nums.length
    const at = Math.min(level, 8)
    const base = ctx.indent
    let out = ''
    for (const item of n.content ?? []) {
      const inside: Ctx = { ...ctx, indent: base + INDENT, num: undefined }
      let first = true
      for (const c of item.content ?? []) {
        if (/^(bullet|ordered|task)List$/.test(c.type ?? '')) out += await listOf(c, inside, level + 1)
        else if (first && c.type === 'paragraph') {
          if (task) {
            const on = !!item.attrs?.checked
            const box = `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${on ? 1 : 0}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr><w:sdtContent>${run(on ? '☒' : '☐', '<w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic" w:hint="eastAsia"/>')}</w:sdtContent></w:sdt>`
            out += para(box + run(' ') + inline(c, ctx), inside, { style: 'ListParagraph', jc: c.attrs?.textAlign })
          } else out += para(inline(c, ctx), { ...ctx, indent: 0, num: { id, level: at } }, { style: 'ListParagraph', jc: c.attrs?.textAlign })
        } else out += await block(c, inside, level + 1)
        first = false
      }
    }
    return out
  }

  const table = async (n: JSONContent, ctx: Ctx): Promise<string> => {
    const rows = n.content ?? []
    const cols = Math.max(1, ...rows.map((r) => (r.content ?? []).reduce((s, c) => s + (Number(c.attrs?.colspan) || 1), 0)))
    const total = 9026 - ctx.indent
    // Column widths come from the first row that has them; the rest share what is left.
    const px: number[] = Array(cols).fill(0)
    for (const r of rows) {
      let i = 0
      for (const c of r.content ?? []) {
        const span = Number(c.attrs?.colspan) || 1
        const w = c.attrs?.colwidth as number[] | null | undefined
        for (let k = 0; k < span; k++) px[i + k] ||= w?.[k] ?? 0
        i += span
      }
    }
    const known = px.filter(Boolean)
    const mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 100
    const full = px.map((w) => w || mean)
    const sum = full.reduce((a, b) => a + b, 0)
    const widths = full.map((w) => Math.floor((w / sum) * total))
    // Cells that reach down into later rows leave a continuing cell there.
    const down: ({ rows: number; span: number } | undefined)[] = []
    let out = `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${total}" w:type="dxa"/>${ctx.indent ? `<w:tblInd w:w="${ctx.indent}" w:type="dxa"/>` : ''}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`
    for (const r of rows) {
      const cells = [...(r.content ?? [])]
      let tcs = ''
      const headRow = cells.length > 0 && cells.every((c) => c.type === 'tableHeader')
      for (let i = 0; i < cols; ) {
        const held = down[i]
        const width = (span: number) => widths.slice(i, i + span).reduce((a, b) => a + b, 0)
        if (held?.rows) {
          tcs += `<w:tc><w:tcPr><w:tcW w:w="${width(held.span)}" w:type="dxa"/>${held.span > 1 ? `<w:gridSpan w:val="${held.span}"/>` : ''}<w:vMerge/></w:tcPr><w:p/></w:tc>`
          held.rows--
          i += held.span
          continue
        }
        const c = cells.shift()
        const span = Math.min(cols - i, Number(c?.attrs?.colspan) || 1)
        const tall = Number(c?.attrs?.rowspan) || 1
        if (tall > 1) down[i] = { rows: tall - 1, span }
        const head = c?.type === 'tableHeader'
        const body = c ? await blocks(c.content, { indent: 0, bold: head }) : ''
        tcs += `<w:tc><w:tcPr><w:tcW w:w="${width(span)}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${tall > 1 ? '<w:vMerge w:val="restart"/>' : ''}${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F1EF"/>' : ''}</w:tcPr>${body.endsWith('</w:p>') ? body : body + '<w:p/>'}</w:tc>`
        i += span
      }
      out += `<w:tr>${headRow ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${tcs}</w:tr>`
    }
    // Two tables in a row would join into one without a line between them.
    return `${out}</w:tbl><w:p><w:pPr><w:spacing w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>`
  }

  const block = async (n: JSONContent, ctx: Ctx, level = 0): Promise<string> => {
    const a = n.attrs ?? {}
    switch (n.type) {
      case 'paragraph':
        return para(inline(n, ctx), ctx, { jc: a.textAlign })
      case 'heading':
        return para(inline(n, ctx), ctx, { style: `Heading${a.level ?? 1}`, jc: a.textAlign })
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        return listOf(n, ctx, level)
      case 'blockquote':
        return blocks(n.content, { ...ctx, style: 'Quote' })
      case 'callout':
        return blocks(n.content, { ...ctx, shade: 'F7F6F3' })
      case 'codeBlock':
        return para(run((n.content ?? []).map((c) => c.text ?? '').join('')), ctx, { style: 'Code' })
      case 'details': {
        const [summary, body] = n.content ?? []
        return para(inline(summary ?? {}, { ...ctx, bold: true }), ctx) + (await blocks(body?.content, { ...ctx, indent: ctx.indent + INDENT }))
      }
      case 'horizontalRule':
        return para('', ctx, { border: '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBC"/></w:pBdr>' })
      case 'table':
        return table(n, ctx)
      case 'image': {
        const p = await help.picture(String(a.src ?? ''))
        const jc = Number(a.x) > 0.75 ? 'right' : Number(a.x) > 0.25 ? 'center' : 'left'
        if (p) return para(pictureRun(p, Number(a.width) || p.width, String(a.alt ?? ''), Number(a.rotate) || 0), ctx, { jc })
        const src = String(a.src ?? '')
        return /^https?:/i.test(src) ? para(textRun({ type: 'text', text: String(a.alt || src), marks: [{ type: 'link', attrs: { href: src } }] }), ctx) : ''
      }
      case 'drawing': {
        const strokes = (a.strokes ?? []) as unknown[]
        const p = strokes.length ? await help.drawing(strokes, 1000, Number(a.height) || 420) : null
        return p ? para(pictureRun(p, COLUMN_PX, 'Drawing'), ctx) : ''
      }
      case 'linkCard':
        return (
          para(textRun({ type: 'text', text: String(a.title || a.href), marks: [{ type: 'link', attrs: { href: a.href } }, { type: 'bold' }] }), ctx) +
          (a.description ? para(run(String(a.description), '<w:color w:val="787774"/>'), ctx) : '')
        )
      case 'pageLink':
        return para(run(await help.pageTitle(String(a.id ?? ''))), ctx)
      default:
        // A block this file does not know yet still keeps its words.
        return n.content?.some((c) => c.type === 'text') ? para(inline(n, ctx), ctx) : blocks(n.content, ctx)
    }
  }

  const content = [...(input.content?.content ?? [])]
  // The editor keeps an empty line at the end to type on.
  while (content.length > 1 && content.at(-1)?.type === 'paragraph' && !content.at(-1)?.content?.length) content.pop()
  let body = para(run(input.title), { indent: 0 }, { style: 'Title' }) + (await blocks(content, { indent: 0 }))
  if (input.stickies?.length) {
    body += para(run('Sticky notes'), { indent: 0 }, { style: 'Heading2' })
    for (const s of input.stickies) body += para(run(s), { indent: 0, shade: 'FFF3A8' })
  }
  if (input.ink) body += para(run('Drawn on the page'), { indent: 0 }, { style: 'Heading2' }) + para(pictureRun(input.ink, input.ink.width / 2, 'Drawing'), { indent: 0 })

  const level = (ordered: boolean, i: number) => {
    const bullet = ['•', '◦', '▪'][i % 3]
    const fmt = ['decimal', 'lowerLetter', 'lowerRoman'][i % 3]
    return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? fmt : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${i + 1}.` : bullet}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${INDENT * (i + 1)}" w:hanging="${INDENT}"/></w:pPr></w:lvl>`
  }
  const abstract = (id: number, ordered: boolean) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => level(ordered, i)).join('')}</w:abstractNum>`
  const numbering = `${XML}<w:numbering ${NS}>${abstract(0, false)}${abstract(1, true)}${nums
    .map((n, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${n.ordered ? 1 : 0}"/>${n.ordered ? Array.from({ length: 9 }, (_, l) => `<w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="${n.start}"/></w:lvlOverride>`).join('') : ''}</w:num>`)
    .join('')}</w:numbering>`

  const heading = (n: number, size: number, before: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`
  const styles = `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="200"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>${heading(1, 36, 320)}${heading(2, 28, 260)}${heading(3, 24, 220)}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="40"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="37352F"/></w:pBdr><w:ind w:left="240"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F7F6F3"/><w:spacing w:line="260" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFBFBC"/>`).join('')}</w:tblBorders></w:tblPr></w:style></w:styles>`

  return new Blob(
    [
      writeZip([
        {
          name: '[Content_Types].xml',
          data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`,
        },
        { name: '_rels/.rels', data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>` },
        {
          name: 'word/document.xml',
          data: `${XML}<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
        },
        { name: 'word/_rels/document.xml.rels', data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>` },
        { name: 'word/styles.xml', data: styles },
        { name: 'word/numbering.xml', data: numbering },
        ...media.map((m) => ({ name: `word/media/${m.name}`, data: m.data })),
      ]),
    ],
    { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  )
}
