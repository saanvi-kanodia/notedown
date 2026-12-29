import { useEditorState, type Editor as TEditor } from '@tiptap/react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  FileText,
  Highlighter,
  ImageIcon,
  Info,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  MoreVertical,
  Mic,
  PenLine,
  Plus,
  Redo2,
  SquarePen,
  StickyNote,
  Table,
  Undo2,
  X,
} from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { createNode } from '../db'
import { BUILTIN_FONTS, ensureFont, FONT_GROUPS, fontByStack, fontStack, GOOGLE_FONTS, loadPreviews, sameStack } from '../fonts'
import { usePen } from './drawing'
import { useInkMode } from './pageink'
import { pickImage } from './slash'
import { addSticky } from './stickies'
import { DictateButton, toggleDictation } from './dictate'

export type MobileSheet = null | 'format' | 'insert'
export type ColorTab = null | 'text' | 'highlight'

const BLOCK_TYPES = [
  { id: 'p', label: 'Normal text', test: (e: TEditor) => e.isActive('paragraph'), run: (e: TEditor) => e.chain().focus().setParagraph().run() },
  { id: 'h1', label: 'Heading 1', test: (e: TEditor) => e.isActive('heading', { level: 1 }), run: (e: TEditor) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: 'h2', label: 'Heading 2', test: (e: TEditor) => e.isActive('heading', { level: 2 }), run: (e: TEditor) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: 'h3', label: 'Heading 3', test: (e: TEditor) => e.isActive('heading', { level: 3 }), run: (e: TEditor) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: 'quote', label: 'Quote', test: (e: TEditor) => e.isActive('blockquote'), run: (e: TEditor) => e.chain().focus().toggleBlockquote().run() },
  { id: 'code', label: 'Code', test: (e: TEditor) => e.isActive('codeBlock'), run: (e: TEditor) => e.chain().focus().toggleCodeBlock().run() },
]

const TEXT_COLORS = [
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

const HIGHLIGHT_COLORS = [
  { label: 'None', value: null },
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

const SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64]

function promptLink(editor: TEditor) {
  const prev = editor.getAttributes('link').href as string | undefined
  const url = window.prompt('Link address', prev ?? 'https://')
  if (url === null) return
  const c = editor.chain().focus().extendMarkRange('link')
  if (!url.trim() || url.trim() === 'https://') c.unsetLink().run()
  else c.setLink({ href: url.trim() }).run()
}

function startInk(pageId: string) {
  const pen = usePen.getState()
  if (pen.tool === 'select') pen.set({ tool: 'pen' })
  useInkMode.getState().set(pageId)
}

function subscribeViewport(cb: () => void) {
  const vv = window.visualViewport
  if (!vv) return () => {}
  vv.addEventListener('resize', cb)
  vv.addEventListener('scroll', cb)
  return () => {
    vv.removeEventListener('resize', cb)
    vv.removeEventListener('scroll', cb)
  }
}

function getKeyboardOffset() {
  const vv = window.visualViewport
  if (!vv) return 0
  const gap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
  return gap > 40 ? gap : 0
}

/** Tracks soft-keyboard inset via visualViewport so the bottom quick-format bar rides cleanly above the keyboard. */
function useKeyboardOffset() {
  return useSyncExternalStore(subscribeViewport, getKeyboardOffset, () => 0)
}

/** Custom A+lines icon for the mobile format sheet toggle. */
function FormatIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 18 8.5 6 13 18" />
      <path d="M5.6 14h5.8" />
      <path d="M15 8h5" />
      <path d="M15 12h5" />
      <path d="M15 16h5" />
    </svg>
  )
}

function useFormatState(editor: TEditor) {
  return useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      blockId: BLOCK_TYPES.find((b) => b.test(e))?.id ?? 'p',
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
      inTable: e.isActive('table'),
      align: e.isActive({ textAlign: 'center' }) ? 'center' : e.isActive({ textAlign: 'right' }) ? 'right' : 'left',
      color: (e.getAttributes('textStyle').color as string | undefined) ?? null,
      fontFamily: (e.getAttributes('textStyle').fontFamily as string | undefined) ?? null,
      fontSize: (e.getAttributes('textStyle').fontSize as string | undefined) ?? null,
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  })
}

/** Single-row top bar shown while editing on mobile: ✓ | Undo Redo A≡ + ⋮ */
export function MobileEditTopBar({
  editor,
  sheet,
  onToggleSheet,
  onDone,
  onMore,
}: {
  editor: TEditor
  sheet: MobileSheet
  onToggleSheet: (target: Exclude<MobileSheet, null>) => void
  onDone: () => void
  onMore: (anchor: HTMLElement) => void
}) {
  const s = useFormatState(editor)
  const keepFocus = (e: React.PointerEvent) => e.preventDefault()

  return (
    <div className="m-page-bar editing" role="toolbar" aria-label="Editing controls">
      <button className="m-bar-btn m-done-btn" aria-label="Done editing" title="Done" onClick={onDone}>
        <Check size={22} aria-hidden />
      </button>
      <div className="m-edit-acts">
        <button
          className="m-bar-btn"
          aria-label="Undo"
          disabled={!s.canUndo}
          onPointerDown={keepFocus}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 size={20} aria-hidden />
        </button>
        <button
          className="m-bar-btn"
          aria-label="Redo"
          disabled={!s.canRedo}
          onPointerDown={keepFocus}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 size={20} aria-hidden />
        </button>
        <button
          className={`m-bar-btn${sheet === 'format' ? ' active-pill' : ''}`}
          aria-label="Format"
          aria-expanded={sheet === 'format'}
          onPointerDown={keepFocus}
          onClick={() => onToggleSheet('format')}
        >
          <FormatIcon />
        </button>
        <button
          className={`m-bar-btn${sheet === 'insert' ? ' active-pill' : ''}`}
          aria-label="Insert"
          aria-expanded={sheet === 'insert'}
          onPointerDown={keepFocus}
          onClick={() => onToggleSheet('insert')}
        >
          <Plus size={22} aria-hidden />
        </button>
        <button
          className="m-bar-btn"
          aria-label="More options"
          aria-haspopup="menu"
          onClick={(e) => onMore(e.currentTarget)}
        >
          <MoreVertical size={20} aria-hidden />
        </button>
      </div>
    </div>
  )
}

/** Bottom quick-formatting bar docked above the keyboard while editing on mobile. */
export function MobileQuickFormatBar({
  editor,
  pageId,
  onOpenColor,
}: {
  editor: TEditor
  pageId: string
  onOpenColor: (tab: 'text' | 'highlight') => void
}) {
  const s = useFormatState(editor)
  const kbOffset = useKeyboardOffset()
  const c = () => editor.chain().focus()
  const keepFocus = (e: React.PointerEvent) => e.preventDefault()

  const cycleAlign = () => {
    const next = s.align === 'left' ? 'center' : s.align === 'center' ? 'right' : 'left'
    c().setTextAlign(next).run()
  }
  const AlignIcon = s.align === 'center' ? AlignCenter : s.align === 'right' ? AlignRight : AlignLeft

  return createPortal(
    <div
      className="m-fmt-bar"
      role="toolbar"
      aria-label="Quick formatting"
      style={kbOffset ? { bottom: kbOffset } : undefined}
    >
      <DictateButton editor={editor} pageId={pageId} />
      <div className="m-fmt-scroll">
        <button
          className="m-fmt-btn"
          aria-label="Bold"
          aria-pressed={s.bold}
          style={{ fontWeight: 700 }}
          onPointerDown={keepFocus}
          onClick={() => c().toggleBold().run()}
        >
          B
        </button>
        <button
          className="m-fmt-btn"
          aria-label="Italic"
          aria-pressed={s.italic}
          style={{ fontStyle: 'italic', fontFamily: 'var(--font-serif)' }}
          onPointerDown={keepFocus}
          onClick={() => c().toggleItalic().run()}
        >
          I
        </button>
        <button
          className="m-fmt-btn"
          aria-label="Underline"
          aria-pressed={s.underline}
          style={{ textDecoration: 'underline' }}
          onPointerDown={keepFocus}
          onClick={() => c().toggleUnderline().run()}
        >
          U
        </button>
        <button
          className="m-fmt-btn"
          aria-label="Text colour"
          onPointerDown={keepFocus}
          onClick={() => onOpenColor('text')}
        >
          <span className="color-a" style={{ color: s.color ?? undefined }}>
            <span style={{ fontWeight: 600 }}>A</span>
            <i />
          </span>
        </button>
        <button
          className="m-fmt-btn"
          aria-label="Highlight"
          aria-pressed={s.highlight}
          onPointerDown={keepFocus}
          onClick={() => onOpenColor('highlight')}
        >
          <span className="color-a">
            <Highlighter size={17} aria-hidden />
            <i style={{ background: s.highlightColor ?? 'var(--hl-yellow)' }} />
          </span>
        </button>
        <span className="m-fmt-sep" aria-hidden />
        <button
          className="m-fmt-btn"
          aria-label={`Align ${s.align}`}
          onPointerDown={keepFocus}
          onClick={cycleAlign}
        >
          <AlignIcon size={18} aria-hidden />
        </button>
        <button
          className="m-fmt-btn"
          aria-label="Bulleted list"
          aria-pressed={s.bullet}
          onPointerDown={keepFocus}
          onClick={() => c().toggleBulletList().run()}
        >
          <List size={18} aria-hidden />
        </button>
        <button
          className="m-fmt-btn"
          aria-label="Numbered list"
          aria-pressed={s.ordered}
          onPointerDown={keepFocus}
          onClick={() => c().toggleOrderedList().run()}
        >
          <ListOrdered size={18} aria-hidden />
        </button>
        <button
          className="m-fmt-btn"
          aria-label="To-do list"
          aria-pressed={s.task}
          onPointerDown={keepFocus}
          onClick={() => c().toggleTaskList().run()}
        >
          <ListChecks size={18} aria-hidden />
        </button>
      </div>
    </div>,
    document.body,
  )
}

/** Bottom sheet for full text and paragraph formatting on mobile. */
export function MobileFormatSheet({
  editor,
  colorTab,
  onColorTab,
  onClose,
}: {
  editor: TEditor
  colorTab: ColorTab
  onColorTab: (tab: ColorTab) => void
  onClose: () => void
}) {
  const s = useFormatState(editor)
  useEffect(loadPreviews, [])

  const c = () => editor.chain().focus()
  const keepFocus = (e: React.PointerEvent) => e.preventDefault()

  const size = s.fontSize ? parseFloat(s.fontSize) : null
  const setSize = (px: number | null) => (px ? c().setFontSize(`${px}px`).run() : c().unsetFontSize().run())
  const stepSize = (dir: 1 | -1) => {
    const cur = size ?? 16
    const next = dir > 0 ? SIZES.find((v) => v > cur) : [...SIZES].reverse().find((v) => v < cur)
    if (next) setSize(next)
  }

  const currentFontValue = (() => {
    if (!s.fontFamily) return ''
    const bi = BUILTIN_FONTS.find((f) => sameStack(f.stack, s.fontFamily!))
    if (bi) return bi.stack
    const g = fontByStack(s.fontFamily)
    return g ? fontStack(g) : ''
  })()

  const applyFont = (stack: string) => {
    if (!stack) return c().unsetFontFamily().run()
    const g = fontByStack(stack)
    if (g) ensureFont(g)
    c().setFontFamily(stack).run()
  }

  const theme = document.documentElement.dataset.theme ?? 'forest'
  const visibleTextColors = TEXT_COLORS.filter(
    (t) => !(t.label === 'White' && theme === 'white') && !(t.label === 'Black' && (theme === 'space' || theme === 'ocean' || theme === 'dark')),
  )

  return createPortal(
    <div className="m-sheet-wrap" role="dialog" aria-modal="false" aria-label="Format">
      <div className="m-sheet">
        <div className="m-sheet-handle" aria-hidden />
        <div className="m-sheet-head">
          <h2>Format</h2>
          <button className="tb" aria-label="Close format panel" onClick={onClose}>
            <X size={20} aria-hidden />
          </button>
        </div>

        <div className="m-sheet-body">
          {/* Block style */}
          <div className="m-fmt-field">
            <select
              className="m-select"
              aria-label="Text style"
              value={s.blockId}
              onChange={(e) => {
                const b = BLOCK_TYPES.find((x) => x.id === e.target.value)
                b?.run(editor)
              }}
            >
              {BLOCK_TYPES.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
            <ChevronDown size={16} className="m-select-ico" aria-hidden />
          </div>

          {/* Font family + size */}
          <div className="m-fmt-pair">
            <div className="m-fmt-field" style={{ flex: 1 }}>
              <select
                className="m-select"
                aria-label="Font family"
                value={currentFontValue}
                onChange={(e) => applyFont(e.target.value)}
              >
                <option value="">Page font</option>
                {BUILTIN_FONTS.map((f) => (
                  <option key={f.name} value={f.stack}>
                    {f.name}
                  </option>
                ))}
                {FONT_GROUPS.map((g) => (
                  <optgroup key={g} label={g}>
                    {GOOGLE_FONTS.filter((f) => f.group === g).map((f) => (
                      <option key={f.id} value={fontStack(f)}>
                        {f.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <ChevronDown size={16} className="m-select-ico" aria-hidden />
            </div>

            <div className="m-size-stepper" role="group" aria-label="Text size">
              <button className="m-step-btn" aria-label="Smaller text" onPointerDown={keepFocus} onClick={() => stepSize(-1)}>
                <Minus size={16} aria-hidden />
              </button>
              <button
                className="m-step-val"
                aria-label={`Text size ${size ?? 16}, tap to reset`}
                onPointerDown={keepFocus}
                onClick={() => setSize(null)}
              >
                {size ?? 16}
              </button>
              <button className="m-step-btn" aria-label="Larger text" onPointerDown={keepFocus} onClick={() => stepSize(1)}>
                <Plus size={16} aria-hidden />
              </button>
            </div>
          </div>

          {/* Inline styles: B I U S */}
          <div className="m-fmt-row">
            <button className="m-fmt-tile" aria-label="Bold" aria-pressed={s.bold} style={{ fontWeight: 700 }} onPointerDown={keepFocus} onClick={() => c().toggleBold().run()}>
              B
            </button>
            <button className="m-fmt-tile" aria-label="Italic" aria-pressed={s.italic} style={{ fontStyle: 'italic', fontFamily: 'var(--font-serif)' }} onPointerDown={keepFocus} onClick={() => c().toggleItalic().run()}>
              I
            </button>
            <button className="m-fmt-tile" aria-label="Underline" aria-pressed={s.underline} style={{ textDecoration: 'underline' }} onPointerDown={keepFocus} onClick={() => c().toggleUnderline().run()}>
              U
            </button>
            <button className="m-fmt-tile" aria-label="Strikethrough" aria-pressed={s.strike} style={{ textDecoration: 'line-through' }} onPointerDown={keepFocus} onClick={() => c().toggleStrike().run()}>
              S
            </button>
          </div>

          {/* Text & Highlight colour pills */}
          <div className="m-fmt-pair">
            <button
              className={`m-color-pill${colorTab === 'text' ? ' open' : ''}`}
              aria-expanded={colorTab === 'text'}
              onPointerDown={keepFocus}
              onClick={() => onColorTab(colorTab === 'text' ? null : 'text')}
            >
              <span>Text</span>
              <span className="m-color-dot" style={{ background: s.color ?? 'var(--ink)' }} aria-hidden />
            </button>
            <button
              className={`m-color-pill${colorTab === 'highlight' ? ' open' : ''}`}
              aria-expanded={colorTab === 'highlight'}
              onPointerDown={keepFocus}
              onClick={() => onColorTab(colorTab === 'highlight' ? null : 'highlight')}
            >
              <span>Highlight</span>
              <span
                className={`m-color-dot${!s.highlight ? ' none' : ''}`}
                style={s.highlight ? { background: s.highlightColor ?? 'var(--hl-yellow)' } : undefined}
                aria-hidden
              />
            </button>
          </div>

          {colorTab === 'text' && (
            <div className="m-swatch-row" role="radiogroup" aria-label="Text colour">
              {visibleTextColors.map((t) => (
                <button
                  key={t.label}
                  role="radio"
                  aria-checked={(s.color ?? null) === t.value}
                  aria-label={t.label}
                  className="m-swatch-btn"
                  onPointerDown={keepFocus}
                  onClick={() => (t.value ? c().setColor(t.value).run() : c().unsetColor().run())}
                >
                  <span className="m-swatch-circle" style={{ background: t.value ?? 'var(--ink)' }}>
                    {(s.color ?? null) === t.value && <Check size={14} strokeWidth={2.5} aria-hidden />}
                  </span>
                </button>
              ))}
            </div>
          )}

          {colorTab === 'highlight' && (
            <div className="m-swatch-row" role="radiogroup" aria-label="Highlight colour">
              {HIGHLIGHT_COLORS.map((h) => {
                const active = h.value === null ? !s.highlight : s.highlight && (s.highlightColor ?? 'var(--hl-yellow)') === h.value
                return (
                  <button
                    key={h.label}
                    role="radio"
                    aria-checked={active}
                    aria-label={h.label}
                    className="m-swatch-btn"
                    onPointerDown={keepFocus}
                    onClick={() => (h.value ? c().setHighlight({ color: h.value }).run() : c().unsetHighlight().run())}
                  >
                    <span className={`m-swatch-circle${h.value === null ? ' none' : ''}`} style={h.value ? { background: h.value } : undefined}>
                      {active && h.value !== null && <Check size={14} strokeWidth={2.5} aria-hidden />}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {/* Alignment & Lists */}
          <div className="m-fmt-row">
            <button className="m-fmt-tile" aria-label="Align left" aria-pressed={s.align === 'left'} onPointerDown={keepFocus} onClick={() => c().setTextAlign('left').run()}>
              <AlignLeft size={19} aria-hidden />
            </button>
            <button className="m-fmt-tile" aria-label="Align centre" aria-pressed={s.align === 'center'} onPointerDown={keepFocus} onClick={() => c().setTextAlign('center').run()}>
              <AlignCenter size={19} aria-hidden />
            </button>
            <button className="m-fmt-tile" aria-label="Align right" aria-pressed={s.align === 'right'} onPointerDown={keepFocus} onClick={() => c().setTextAlign('right').run()}>
              <AlignRight size={19} aria-hidden />
            </button>
            <button className="m-fmt-tile" aria-label="To-do list" aria-pressed={s.task} onPointerDown={keepFocus} onClick={() => c().toggleTaskList().run()}>
              <ListChecks size={19} aria-hidden />
            </button>
            <button className="m-fmt-tile" aria-label="Bulleted list" aria-pressed={s.bullet} onPointerDown={keepFocus} onClick={() => c().toggleBulletList().run()}>
              <List size={19} aria-hidden />
            </button>
            <button className="m-fmt-tile" aria-label="Numbered list" aria-pressed={s.ordered} onPointerDown={keepFocus} onClick={() => c().toggleOrderedList().run()}>
              <ListOrdered size={19} aria-hidden />
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Clean bottom sheet for inserting blocks, media, ink, stickies, tables, etc. */
export function MobileInsertSheet({
  editor,
  pageId,
  onClose,
}: {
  editor: TEditor
  pageId: string
  onClose: () => void
}) {
  const s = useFormatState(editor)
  const c = () => editor.chain().focus()
  const run = (fn: () => void) => {
    onClose()
    fn()
  }

  const items = [
    { label: 'Link', icon: <Link2 size={18} aria-hidden />, onClick: () => run(() => promptLink(editor)) },
    { label: 'Image', icon: <ImageIcon size={18} aria-hidden />, onClick: () => run(() => pickImage(editor)) },
    { label: 'Draw on page', icon: <PenLine size={18} aria-hidden />, onClick: () => run(() => startInk(pageId)) },
    { label: 'Sticky note', icon: <StickyNote size={18} aria-hidden />, onClick: () => run(() => addSticky(pageId)) },
    { label: 'Speech to text', icon: <Mic size={18} aria-hidden />, onClick: () => run(() => toggleDictation(editor, pageId)) },
    { label: 'Drawing box', icon: <SquarePen size={18} aria-hidden />, onClick: () => run(() => c().insertDrawing().run()) },
    {
      label: s.inTable ? 'Add table row' : 'Table (3 × 3)',
      icon: <Table size={18} aria-hidden />,
      onClick: () =>
        run(() =>
          s.inTable
            ? c().addRowAfter().run()
            : c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
        ),
    },
    ...(s.inTable
      ? [
          { label: 'Add column', icon: <Plus size={18} aria-hidden />, onClick: () => run(() => c().addColumnAfter().run()) },
          { label: 'Delete table', icon: <X size={18} aria-hidden />, warn: true, onClick: () => run(() => c().deleteTable().run()) },
        ]
      : []),
    { label: 'Callout', icon: <Info size={18} aria-hidden />, onClick: () => run(() => c().toggleCallout().run()) },
    { label: 'Toggle list', icon: <ChevronRight size={18} aria-hidden />, onClick: () => run(() => c().setDetails().updateAttributes('details', { open: true }).run()) },
    { label: 'Code block', icon: <Code2 size={18} aria-hidden />, onClick: () => run(() => c().toggleCodeBlock().run()) },
    { label: 'Divider', icon: <Minus size={18} aria-hidden />, onClick: () => run(() => c().setHorizontalRule().run()) },
    {
      label: 'Subpage',
      icon: <FileText size={18} aria-hidden />,
      onClick: () =>
        run(() => {
          void createNode('page', pageId).then((child) => {
            editor.chain().focus().insertPageLink(child.id).run()
          })
        }),
    },
  ]

  return createPortal(
    <div
      className="m-sheet-wrap backdrop-dim"
      role="dialog"
      aria-modal="true"
      aria-label="Insert"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="m-sheet">
        <div className="m-sheet-handle" aria-hidden />
        <div className="m-sheet-head">
          <h2>Insert</h2>
          <button className="tb" aria-label="Close insert panel" onClick={onClose}>
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="m-insert-grid">
          {items.map((it) => (
            <button key={it.label} className={`m-insert-item${'warn' in it && it.warn ? ' warn' : ''}`} onClick={it.onClick}>
              <span className="m-insert-ico">{it.icon}</span>
              <span>{it.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  )
}
