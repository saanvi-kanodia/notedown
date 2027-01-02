import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import { FileHandler } from '@tiptap/extension-file-handler'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { TextAlign } from '@tiptap/extension-text-align'
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style'
import { Placeholder } from '@tiptap/extensions'
import { EditorContent, Extension, useEditor, useEditorState, type Editor as TEditor, type JSONContent } from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
import {
  AlignCenter, AlignLeft, AlignRight, ChevronDown, Code2, Highlighter, ImageIcon, Link2, List, ListChecks, ListOrdered, Minus, PenLine, Plus, Redo2, Table, Undo2, StickyNote,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useUI } from '../store'
import { db } from '../db'
import { onRemoteChange, stable } from '../sync/engine'
import { Menu, type MenuHeading, type MenuItem } from '../components/Popups'
import { BUILTIN_FONTS, ensureFont, ensureFontsIn, FONT_GROUPS, fontByStack, fontStack, GOOGLE_FONTS, loadPreviews, sameStack } from '../fonts'
import { Drawing, usePen } from './drawing'
import { FindBar, FindReplace, useFind } from './find'
import { InkTools, PageInkLayer, useInkMode, usePageInk } from './pageink'
import { CodeBlock } from './codeblock'
import { DictateBar, DictateButton, stopDictation, useDictate } from './dictate'
import { PageImage } from './image'
import { LinkOpen } from './linkopen'
import { LinkCard, LinkPreviewBar } from './linkpreview'
import { addSticky, StickyLayer } from './stickies'
import { Callout, imageToDataUrl, PageLink } from './nodes'
import { pickImage, SlashCommand } from './slash'
import { MobileEditTopBar, MobileFormatSheet, MobileInsertSheet, MobileQuickFormatBar, type ColorTab, type MobileSheet } from './MobileEditorUI'
import { isDarkTheme } from '../themes'


export interface SaveState {
  status: 'saved' | 'saving' | 'error'
  at: number | null
  words: number
}

interface Props {
  pageId: string
  content: JSONContent | null
  onSave: (content: JSONContent, text: string) => Promise<void>
  onState: (s: SaveState) => void
  editorRef: React.RefObject<TEditor | null>
  title: React.ReactNode
  /** Shown above the toolbar; both stay pinned to the top while the page scrolls. */
  header?: React.ReactNode
  /** Mobile layout: read-first with bottom quick bar and Format/Insert sheets. */
  mobile?: boolean
  editing?: boolean
  onDoneEditing?: () => void
  onMobileMore?: (anchor: HTMLElement) => void
}

// The pinned header covers the top of the page, so scrolling to a match leaves room for it.
/** Asks for a link address for the selected words; an empty answer takes the link off. */
function promptLink(editor: TEditor) {
  const prev = editor.getAttributes('link').href as string | undefined
  const url = window.prompt('Link address', prev ?? 'https://')
  if (url === null) return
  const c = editor.chain().focus().extendMarkRange('link')
  if (!url.trim() || url.trim() === 'https://') c.unsetLink().run()
  else c.setLink({ href: url.trim() }).run()
}

/** ⌘K on selected words (or inside a link) adds or changes the link; elsewhere it opens search. */
const LinkKey = Extension.create({
  name: 'linkKey',
  addKeyboardShortcuts() {
    return {
      'Mod-k': ({ editor }) => {
        if (editor.state.selection.empty && !editor.isActive('link')) return false
        promptLink(editor as TEditor)
        return true
      },
    }
  },
})

const EDITOR_PROPS = {
  attributes: { 'aria-label': 'Page content', spellcheck: 'true' },
  scrollMargin: { top: 200, bottom: 80, left: 0, right: 0 },
  scrollThreshold: { top: 200, bottom: 80, left: 0, right: 0 },
}

const countWords = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0)

export function PageEditor({ pageId, content, onSave, onState, editorRef, title, header, mobile = false, editing = true, onDoneEditing, onMobileMore }: Props) {
  const timer = useRef<number | undefined>(undefined)
  const docRef = useRef<HTMLDivElement>(null)
  const [sheet, setSheet] = useState<MobileSheet>(null)
  const [colorTab, setColorTab] = useState<ColorTab>(null)
  // Lined paper starts its rules where the writing starts, whatever the toolbar's height or the zoom.
  useEffect(() => {
    const doc = docRef.current
    const sheet = doc?.parentElement
    if (!doc || !sheet) return
    const measure = () => {
      const d = doc.getBoundingClientRect()
      const sh = sheet.getBoundingClientRect()
      const z = d.width / (doc.offsetWidth || d.width) || 1
      const pad = parseFloat(getComputedStyle(doc).paddingTop) * z
      sheet.style.setProperty('--rule-top', `${d.top - sh.top - sheet.clientTop + sheet.scrollTop + pad}px`)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(sheet)
    ro.observe(doc)
    if (doc.previousElementSibling) ro.observe(doc.previousElementSibling)
    return () => ro.disconnect()
  }, [])
  const ink = usePageInk(pageId)
  const inking = useInkMode((s) => s.page === pageId)
  const pending = useRef<null | (() => Promise<void>)>(null)

  // The stored page is read once; later saves must not reset the editor.
  const [initialContent] = useState(() => content ?? '')

  const extensions = useMemo(
    () => [
        StarterKit.configure({
          codeBlock: false,
          link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
          heading: { levels: [1, 2, 3] },
        }),
        Placeholder.configure({
          placeholder: ({ node }) => (node.type.name === 'heading' ? 'Heading' : 'Type / for blocks'),
          includeChildren: false,
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Highlight.configure({ multicolor: true }),
        TextStyle,
        Color,
        FontFamily,
        FontSize,
        TextAlign.configure({ types: ['heading', 'paragraph'] }),
        PageImage,
        TableKit.configure({ table: { resizable: true } }),
        Details.configure({ persist: true, openWithoutDelay: true, HTMLAttributes: { class: 'details' } }),
        DetailsSummary,
        DetailsContent,
        CodeBlock,
        Callout,
        PageLink,
        LinkCard,
        Drawing,
        FindReplace,
        LinkKey,
        LinkOpen,
        SlashCommand.configure({ pageId }),
        FileHandler.configure({
          allowedMimeTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
          onPaste: (ed, files) => files.forEach(async (f) => ed.chain().focus().setImage({ src: await imageToDataUrl(f) }).run()),
          onDrop: (ed, files, pos) =>
            files.forEach(async (f) => ed.chain().insertContentAt(pos, { type: 'image', attrs: { src: await imageToDataUrl(f) } }).focus().run()),
        }),
      ],
    [pageId],
  )

  const editor = useEditor({
    extensions,
    editable: !mobile || editing,
    content: typeof initialContent === "string" ? initialContent : upgradeColors(initialContent),
    editorProps: EDITOR_PROPS,
    onCreate: ({ editor }) => {
      // Google fonts used on this page come in with it.
      ensureFontsIn(editor.state.doc)
      onState({ status: 'saved', at: null, words: countWords(editor.getText()) })
    },
    onUpdate: ({ editor }) => {
      const text = editor.getText()
      onState({ status: 'saving', at: null, words: countWords(text) })
      const run = async () => {
        pending.current = null
        try {
          await onSave(editor.getJSON(), text)
          onState({ status: 'saved', at: Date.now(), words: countWords(text) })
        } catch {
          onState({ status: 'error', at: null, words: countWords(text) })
        }
      }
      pending.current = run
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(run, 500)
    },
  })

  useEffect(() => {
    editorRef.current = editor
  }, [editor, editorRef])

  // Another device changed this page: show its version, unless there is typing here still waiting to be saved.
  useEffect(
    () =>
      onRemoteChange((table, ids) => {
        if (table !== 'docs' || !ids.includes(pageId) || !editor || editor.isDestroyed || pending.current) return
        void db.docs.get(pageId).then((row) => {
          if (!row || editor.isDestroyed || pending.current) return
          const next = row.content ? upgradeColors(row.content) : ''
          if (next && stable(next) === stable(editor.getJSON())) return
          const { from, to } = editor.state.selection
          editor.commands.setContent(next, { emitUpdate: false })
          const max = editor.state.doc.content.size
          try {
            editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) })
          } catch {
            // The old cursor position no longer exists in the new text.
          }
          ensureFontsIn(editor.state.doc)
          onState({ status: 'saved', at: row.updatedAt, words: countWords(editor.getText()) })
        })
      }),
    [editor, pageId, onState],
  )

  // Sync read-only vs editable mode on mobile without recreating the editor.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const want = !mobile || editing
    if (editor.isEditable !== want) editor.setEditable(want)
  }, [editor, mobile, editing])

  // Speech to text stops when you start drawing or finish editing on a phone.
  useEffect(() => {
    if ((inking || (mobile && !editing)) && useDictate.getState().page === pageId) stopDictation()
  }, [inking, mobile, editing, pageId])

  // Close mobile sheets when leaving edit mode or entering ink mode.
  const activeSheet = mobile && editing && !inking ? sheet : null

  // ⌘F finds in this page, ⌥⌘F finds and replaces. The selected words start the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.code !== 'KeyF' || e.shiftKey) return
      // With two pages open, ⌘F finds in the one you are working in.
      const active = useUI.getState().activePage
      if (active && active !== pageId && document.querySelector(`[data-page="${active}"]`)) return
      e.preventDefault()
      const { from, to } = editor.state.selection
      const picked = from !== to ? editor.state.doc.textBetween(from, to, ' ').slice(0, 200) : ''
      useFind.getState().show(pageId, e.altKey, picked.includes('\n') ? '' : picked)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      useFind.getState().hide(pageId)
    }
  }, [editor, pageId])

  // Save anything still waiting when you leave the page or close the tab.
  useEffect(() => {
    const flush = () => {
      window.clearTimeout(timer.current)
      void pending.current?.()
    }
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])

  const toggleSheet = (target: Exclude<MobileSheet, null>) => {
    setColorTab(null)
    setSheet((cur) => (cur === target ? null : target))
  }

  const openColorSheet = (tab: 'text' | 'highlight') => {
    setColorTab(tab)
    setSheet('format')
  }

  const finishEditing = () => {
    setSheet(null)
    setColorTab(null)
    window.clearTimeout(timer.current)
    void pending.current?.()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    onDoneEditing?.()
  }

  return (
    <>
      <div className="sticky-head">
        {inking ? (
          <>
            {!mobile && header}
            <InkTools ink={ink} />
          </>
        ) : mobile ? (
          editing ? (
            <MobileEditTopBar
              editor={editor}
              sheet={activeSheet}
              onToggleSheet={toggleSheet}
              onDone={finishEditing}
              onMore={(anchor) => onMobileMore?.(anchor)}
            />
          ) : (
            header
          )
        ) : (
          <>
            {header}
            <Toolbar editor={editor} pageId={pageId} />
          </>
        )}
        {!inking && <FindBar editor={editor} pageId={pageId} />}
        {!inking && <DictateBar pageId={pageId} />}
      </div>
      <div className={`doc${mobile && editing && !inking ? ' m-editing-pad' : ''}`} ref={docRef}>
        {title}
        <EditorContent editor={editor} />
      </div>
      {editor && !inking && (!mobile || editing) && <LinkPreviewBar editor={editor} />}
      <PageInkLayer ink={ink} docRef={docRef} />
      <StickyLayer pageId={pageId} docRef={docRef} />
      {!mobile && !inking && (
        <div className="dictate-dock">
          <DictateButton editor={editor} pageId={pageId} />
        </div>
      )}
      {mobile && editing && !inking && !activeSheet && (
        <MobileQuickFormatBar editor={editor} pageId={pageId} onOpenColor={openColorSheet} />
      )}
      {activeSheet === 'format' && (
        <MobileFormatSheet
          editor={editor}
          colorTab={colorTab}
          onColorTab={setColorTab}
          onClose={() => {
            setSheet(null)
            setColorTab(null)
          }}
        />
      )}
      {activeSheet === 'insert' && (
        <MobileInsertSheet editor={editor} pageId={pageId} onClose={() => setSheet(null)} />
      )}
    </>
  )
}

const blockTypes = [
  { label: 'Normal text', test: (e: TEditor) => e.isActive('paragraph'), run: (e: TEditor) => e.chain().focus().setParagraph().run() },
  { label: 'Heading 1', test: (e: TEditor) => e.isActive('heading', { level: 1 }), run: (e: TEditor) => e.chain().focus().setHeading({ level: 1 }).run() },
  { label: 'Heading 2', test: (e: TEditor) => e.isActive('heading', { level: 2 }), run: (e: TEditor) => e.chain().focus().setHeading({ level: 2 }).run() },
  { label: 'Heading 3', test: (e: TEditor) => e.isActive('heading', { level: 3 }), run: (e: TEditor) => e.chain().focus().setHeading({ level: 3 }).run() },
  { label: 'Quote', test: (e: TEditor) => e.isActive('blockquote'), run: (e: TEditor) => e.chain().focus().toggleBlockquote().run() },
  { label: 'Code', test: (e: TEditor) => e.isActive('codeBlock'), run: (e: TEditor) => e.chain().focus().toggleCodeBlock().run() },
]

/** Pages coloured before the theme tokens stored fixed hex values: map them to their tokens on load. */
const OLD_COLORS: Record<string, string> = {
  '#7a7a7a': 'var(--tc-grey)', '#c4372b': 'var(--tc-red)', '#c76a12': 'var(--tc-orange)',
  '#2f7d32': 'var(--tc-green)', '#2d63b8': 'var(--tc-blue)', '#7a4cc2': 'var(--tc-purple)',
}
function upgradeColors(doc: JSONContent | null): JSONContent | null {
  if (!doc) return doc
  const walk = (n: JSONContent): JSONContent => ({
    ...n,
    marks: n.marks?.map((m) => {
      const c = m.attrs?.color
      return m.type === 'textStyle' && typeof c === 'string' && OLD_COLORS[c.toLowerCase()] ? { ...m, attrs: { ...m.attrs, color: OLD_COLORS[c.toLowerCase()] } } : m
    }),
    content: n.content?.map(walk),
  })
  return walk(doc)
}

/** Text colours are theme tokens too: each theme tunes every colour to read on its own panel. */
const textColors = [
  { label: 'Default', value: null },
  { label: 'White', value: 'var(--tc-white)' },
  { label: 'Black', value: 'var(--tc-black)' },
  { label: 'Grey', value: 'var(--tc-grey)' },
  { label: 'Brown', value: 'var(--tc-brown)' },
  { label: 'Red', value: 'var(--tc-red)' },
  { label: 'Orange', value: 'var(--tc-orange)' },
  { label: 'Yellow', value: 'var(--tc-yellow)' },
  { label: 'Green', value: 'var(--tc-green)' },
  { label: 'Teal', value: 'var(--tc-teal)' },
  { label: 'Blue', value: 'var(--tc-blue)' },
  { label: 'Purple', value: 'var(--tc-purple)' },
  { label: 'Pink', value: 'var(--tc-pink)' },
]

/** Highlight colours are theme tokens, so a page reads well in every theme. */
const highlightColors = [
  { label: 'Yellow', value: 'var(--hl-yellow)' },
  { label: 'Orange', value: 'var(--hl-orange)' },
  { label: 'Red', value: 'var(--hl-red)' },
  { label: 'Pink', value: 'var(--hl-pink)' },
  { label: 'Purple', value: 'var(--hl-purple)' },
  { label: 'Blue', value: 'var(--hl-blue)' },
  { label: 'Teal', value: 'var(--hl-teal)' },
  { label: 'Green', value: 'var(--hl-green)' },
  { label: 'Brown', value: 'var(--hl-brown)' },
  { label: 'Grey', value: 'var(--hl-grey)' },
]

function lastHighlight() {
  const v = localStorage.getItem('nd-hl')
  return highlightColors.find((h) => h.value === v) ?? highlightColors[0]
}

/** Turns the line into a code block and back. Several selected lines become one block, not one each. */
function toggleCode(editor: TEditor) {
  const { doc, selection } = editor.state
  const blocks: { text: string; plain: boolean; from: number; to: number }[] = []
  doc.forEach((node, pos) => {
    const to = pos + node.nodeSize
    if (to > selection.from && pos < selection.to) blocks.push({ text: node.textBetween(0, node.content.size, '', '\n'), plain: node.type.name === 'paragraph', from: pos, to })
  })
  while (blocks.length > 1 && blocks.at(-1)!.plain && !blocks.at(-1)!.text) blocks.pop()
  const text = blocks.map((b) => b.text).join('\n')
  const c = editor.chain().focus()
  if (blocks.length < 2 || !text || !blocks.every((b) => b.plain)) c.toggleCodeBlock().run()
  else c.insertContentAt({ from: blocks[0].from, to: blocks.at(-1)!.to }, { type: 'codeBlock', content: [{ type: 'text', text }] }).run()
}

/** Drawing starts with the pen, even if Select was the last tool. */
function startInk(pageId: string) {
  const pen = usePen.getState()
  if (pen.tool === 'select') pen.set({ tool: 'pen' })
  useInkMode.getState().set(pageId)
}

function Toolbar({ editor, pageId }: { editor: TEditor; pageId: string }) {
  const [hl, setHl] = useState(lastHighlight)
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      block: blockTypes.find((b) => b.test(e))?.label ?? 'Normal text',
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      highlight: e.isActive('highlight'),
      highlightColor: (e.getAttributes('highlight').color as string | undefined) ?? null,
      link: e.isActive('link'),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      code: e.isActive('codeBlock'),
      align: e.isActive({ textAlign: 'center' }) ? 'center' : e.isActive({ textAlign: 'right' }) ? 'right' : 'left',
      color: (e.getAttributes('textStyle').color as string | undefined) ?? null,
      fontFamily: (e.getAttributes('textStyle').fontFamily as string | undefined) ?? null,
      fontSize: (e.getAttributes('textStyle').fontSize as string | undefined) ?? null,
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  })
  const [menu, setMenu] = useState<{ at: HTMLElement; items: (MenuItem | MenuHeading | 'sep')[] } | null>(null)
  const c = () => editor.chain().focus()

  const openMenu = (e: React.MouseEvent<HTMLElement>, items: (MenuItem | MenuHeading | 'sep')[]) => setMenu(menu ? null : { at: e.currentTarget, items })

  // Font: the page's own font, the built-in three, then Google fonts by kind, each shown in itself.
  const fontName = s.fontFamily ? (BUILTIN_FONTS.find((f) => sameStack(f.stack, s.fontFamily!))?.name ?? fontByStack(s.fontFamily)?.name ?? 'Font') : 'Page font'
  const setFont = (stack: string | null) => {
    if (!stack) return c().unsetFontFamily().run()
    const g = fontByStack(stack)
    if (g) ensureFont(g)
    c().setFontFamily(stack).run()
  }
  const fontMenu = (e: React.MouseEvent<HTMLElement>) => {
    loadPreviews()
    openMenu(e, [
      { label: 'Page font', checked: !s.fontFamily, run: () => setFont(null) },
      ...BUILTIN_FONTS.map((f) => ({ label: f.name, style: { fontFamily: f.stack }, checked: !!s.fontFamily && sameStack(s.fontFamily, f.stack), run: () => setFont(f.stack) })),
      ...FONT_GROUPS.flatMap((g) => [
        'sep' as const,
        { heading: g },
        ...GOOGLE_FONTS.filter((f) => f.group === g).map((f) => ({
          label: f.name,
          style: { fontFamily: fontStack(f), fontSize: `${Math.round(14 * (f.scale ?? 1))}px` },
          checked: !!s.fontFamily && sameStack(s.fontFamily, fontStack(f)),
          run: () => setFont(fontStack(f)),
        })),
      ]),
    ])
  }

  // Size in px: − and + step through the list; the number opens it.
  const SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64]
  const size = s.fontSize ? parseFloat(s.fontSize) : null
  const setSize = (px: number | null) => (px ? c().setFontSize(`${px}px`).run() : c().unsetFontSize().run())
  const stepSize = (dir: 1 | -1) => {
    const cur = size ?? 16
    const next = dir > 0 ? SIZES.find((v) => v > cur) : [...SIZES].reverse().find((v) => v < cur)
    if (next) setSize(next)
  }

  const setLink = () => promptLink(editor)

  const applyHighlight = (h: (typeof highlightColors)[number]) => {
    localStorage.setItem('nd-hl', h.value)
    setHl(h)
    // Same colour again takes it off; another colour replaces it.
    if (s.highlight && (s.highlightColor ?? highlightColors[0].value) === h.value) c().unsetHighlight().run()
    else c().setHighlight({ color: h.value }).run()
  }

  const AlignIcon = s.align === 'center' ? AlignCenter : s.align === 'right' ? AlignRight : AlignLeft

  return (
    <div role="toolbar" aria-label="Formatting" className="toolbar">
      <button className="tb" aria-label="Undo" title="Undo  ⌘Z" disabled={!s.canUndo} onClick={() => c().undo().run()}>
        <Undo2 size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Redo" title="Redo  ⇧⌘Z" disabled={!s.canRedo} onClick={() => c().redo().run()}>
        <Redo2 size={16} aria-hidden />
      </button>
      <span className="sep" aria-hidden />
      <button
        className="tb block-select"
        aria-haspopup="menu"
        onClick={(e) => openMenu(e, blockTypes.map((b) => ({ label: b.label, run: () => b.run(editor) })))}
      >
        {s.block}
        <ChevronDown size={14} aria-hidden />
      </button>
      <span className="sep" aria-hidden />
      <button className="tb block-select font-select" aria-haspopup="menu" aria-label={`Font: ${fontName}`} title="Font" onClick={fontMenu}>
        <span>{fontName}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      <span className="size-ctl" role="group" aria-label="Text size">
        <button className="tb" aria-label="Smaller text" title="Smaller" onClick={() => stepSize(-1)}>
          <Minus size={14} aria-hidden />
        </button>
        <button
          className="tb size-pick"
          aria-haspopup="menu"
          aria-label={`Text size ${size ?? 'default'}`}
          title="Text size"
          onClick={(e) =>
            openMenu(e, [
              { label: 'Default', checked: size === null, run: () => setSize(null) },
              'sep',
              ...SIZES.map((v) => ({ label: String(v), checked: size === v, run: () => setSize(v) })),
            ])
          }
        >
          {size ?? 16}
        </button>
        <button className="tb" aria-label="Larger text" title="Larger" onClick={() => stepSize(1)}>
          <Plus size={14} aria-hidden />
        </button>
      </span>
      <span className="sep" aria-hidden />
      <button className="tb" aria-label="Bold" title="Bold  ⌘B" aria-pressed={s.bold} style={{ fontWeight: 700 }} onClick={() => c().toggleBold().run()}>
        B
      </button>
      <button className="tb" aria-label="Italic" title="Italic  ⌘I" aria-pressed={s.italic} style={{ fontStyle: 'italic' }} onClick={() => c().toggleItalic().run()}>
        I
      </button>
      <button
        className="tb"
        aria-label="Underline"
        title="Underline  ⌘U"
        aria-pressed={s.underline}
        style={{ textDecoration: 'underline' }}
        onClick={() => c().toggleUnderline().run()}
      >
        U
      </button>
      <button
        className="tb"
        aria-label="Strikethrough"
        title="Strikethrough  ⇧⌘S"
        aria-pressed={s.strike}
        style={{ textDecoration: 'line-through' }}
        onClick={() => c().toggleStrike().run()}
      >
        S
      </button>
      <button
        className="tb"
        aria-label="Text colour"
        title="Text colour"
        aria-haspopup="menu"
        onClick={(e) =>
          openMenu(
            e,
            // White on the White theme and black on Space would vanish, so those two are left out there.
            textColors.filter((t) => {
              const th = document.documentElement.dataset.theme ?? 'forest'
              return !(t.label === 'White' && th === 'white') && !(t.label === 'Black' && isDarkTheme(th))
            }).map((t) => ({
              label: t.label,
              icon: <span className="tc-swatch" style={{ color: t.value ?? 'var(--ink)' }}>A</span>,
              checked: (s.color ?? null) === t.value,
              run: () => (t.value ? c().setColor(t.value).run() : c().unsetColor().run()),
            })),
          )
        }
      >
        <span className="color-a" style={{ color: s.color ?? undefined }}>
          <span style={{ fontWeight: 600 }}>A</span>
          <i />
        </span>
      </button>
      <span className="split">
        <button className="tb" aria-label={`Highlight ${hl.label.toLowerCase()}`} title={`Highlight ${hl.label.toLowerCase()}`} aria-pressed={s.highlight} onClick={() => applyHighlight(hl)}>
          <span className="color-a">
            <Highlighter size={15} aria-hidden />
            <i style={{ background: hl.value }} />
          </span>
        </button>
        <button
          className="tb caret"
          aria-label="Highlight colour"
          title="Highlight colour"
          aria-haspopup="menu"
          onClick={(e) =>
            openMenu(e, [
              ...highlightColors.map((h) => ({
                label: h.label,
                icon: <span className="hl-swatch" style={{ background: h.value }} />,
                checked: s.highlight && (s.highlightColor ?? highlightColors[0].value) === h.value,
                run: () => {
                  localStorage.setItem('nd-hl', h.value)
                  setHl(h)
                  c().setHighlight({ color: h.value }).run()
                },
              })),
              'sep' as const,
              { label: 'No highlight', icon: <span className="hl-swatch none" />, run: () => c().unsetHighlight().run() },
            ])
          }
        >
          <ChevronDown size={12} aria-hidden />
        </button>
      </span>
      <span className="sep" aria-hidden />
      <button className="tb" aria-label="Link" title="Link  ⌘K in text" aria-pressed={s.link} onClick={setLink}>
        <Link2 size={16} aria-hidden />
      </button>
      <button
        className="tb"
        aria-label="Align"
        aria-haspopup="menu"
        onClick={(e) =>
          openMenu(e, [
            { label: 'Left', icon: <AlignLeft size={15} />, run: () => c().setTextAlign('left').run() },
            { label: 'Centre', icon: <AlignCenter size={15} />, run: () => c().setTextAlign('center').run() },
            { label: 'Right', icon: <AlignRight size={15} />, run: () => c().setTextAlign('right').run() },
          ])
        }
      >
        <AlignIcon size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Bulleted list" aria-pressed={s.bullet} onClick={() => c().toggleBulletList().run()}>
        <List size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Numbered list" aria-pressed={s.ordered} onClick={() => c().toggleOrderedList().run()}>
        <ListOrdered size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="To-do list" aria-pressed={s.task} onClick={() => c().toggleTaskList().run()}>
        <ListChecks size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Image" onClick={() => pickImage(editor)}>
        <ImageIcon size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Draw on the page" title="Draw on the page" onClick={() => startInk(pageId)}>
        <PenLine size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Sticky note" title="Sticky note" onClick={() => addSticky(pageId)}>
        <StickyNote size={16} aria-hidden />
      </button>
      <button
        className="tb"
        aria-label="Table"
        aria-haspopup="menu"
        onClick={(e) =>
          openMenu(
            e,
            editor.isActive('table')
              ? [
                  { label: 'Add row below', run: () => c().addRowAfter().run() },
                  { label: 'Add column right', run: () => c().addColumnAfter().run() },
                  { label: 'Delete row', run: () => c().deleteRow().run() },
                  { label: 'Delete column', run: () => c().deleteColumn().run() },
                  'sep',
                  { label: 'Delete table', warn: true, run: () => c().deleteTable().run() },
                ]
              : [{ label: 'Insert 3 × 3 table', run: () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() }],
          )
        }
      >
        <Table size={16} aria-hidden />
      </button>
      <button className="tb" aria-label="Code block" title="Code block" aria-pressed={s.code} onClick={() => toggleCode(editor)}>
        <Code2 size={16} aria-hidden />
      </button>
      {menu && <Menu anchor={menu.at} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}
