import { Extension, type Editor, type Range } from '@tiptap/core'
import { ReactRenderer } from '@tiptap/react'
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion'
import {
  ChevronRight, Code2, FileText, Heading1, Heading2, Heading3, ImageIcon, Info, List, ListChecks, ListOrdered, Mic, Minus, PenLine, Quote, SquarePen, StickyNote, Table, Type,
} from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createNode } from '../db'
import { imageToDataUrl } from './nodes'
import { useInkMode } from './pageink'
import { addSticky } from './stickies'
import { startDictation } from './dictate'
import { usePen } from './drawing'

export interface SlashItem {
  title: string
  keywords: string
  icon: ReactNode
  hint?: string
  run: (editor: Editor, range: Range) => void
}

function pickImage(editor: Editor) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.onchange = async () => {
    const f = input.files?.[0]
    if (f) editor.chain().focus().setImage({ src: await imageToDataUrl(f) }).run()
  }
  input.click()
}

export { pickImage }

export function slashItems(pageId: string): SlashItem[] {
  const del = (e: Editor, r: Range) => e.chain().focus().deleteRange(r)
  return [
    { title: 'Text', keywords: 'paragraph plain', icon: <Type size={16} />, run: (e, r) => del(e, r).setParagraph().run() },
    { title: 'Heading 1', keywords: 'h1 title big', icon: <Heading1 size={16} />, hint: '#', run: (e, r) => del(e, r).setHeading({ level: 1 }).run() },
    { title: 'Heading 2', keywords: 'h2 subtitle', icon: <Heading2 size={16} />, hint: '##', run: (e, r) => del(e, r).setHeading({ level: 2 }).run() },
    { title: 'Heading 3', keywords: 'h3', icon: <Heading3 size={16} />, hint: '###', run: (e, r) => del(e, r).setHeading({ level: 3 }).run() },
    { title: 'To-do list', keywords: 'todo task check checkbox', icon: <ListChecks size={16} />, hint: '[]', run: (e, r) => del(e, r).toggleTaskList().run() },
    { title: 'Bulleted list', keywords: 'bullet ul unordered', icon: <List size={16} />, hint: '-', run: (e, r) => del(e, r).toggleBulletList().run() },
    { title: 'Numbered list', keywords: 'numbered ol ordered', icon: <ListOrdered size={16} />, hint: '1.', run: (e, r) => del(e, r).toggleOrderedList().run() },
    { title: 'Toggle list', keywords: 'toggle details collapse fold', icon: <ChevronRight size={16} />, run: (e, r) => del(e, r).setDetails().updateAttributes('details', { open: true }).run() },
    { title: 'Callout', keywords: 'callout note info box', icon: <Info size={16} />, run: (e, r) => del(e, r).toggleCallout().run() },
    { title: 'Quote', keywords: 'quote blockquote', icon: <Quote size={16} />, hint: '>', run: (e, r) => del(e, r).toggleBlockquote().run() },
    { title: 'Code', keywords: 'code block snippet', icon: <Code2 size={16} />, hint: '```', run: (e, r) => del(e, r).toggleCodeBlock().run() },
    { title: 'Table', keywords: 'table grid', icon: <Table size={16} />, run: (e, r) => del(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { title: 'Divider', keywords: 'divider rule line hr', icon: <Minus size={16} />, hint: '---', run: (e, r) => del(e, r).setHorizontalRule().run() },
    {
      title: 'Draw on the page',
      keywords: 'draw drawing ink pen handwriting sketch annotate anywhere',
      icon: <PenLine size={16} />,
      run: (e, r) => {
        del(e, r).run()
        if (usePen.getState().tool === 'select') usePen.getState().set({ tool: 'pen' })
        useInkMode.getState().set(pageId)
      },
    },
    { title: 'Sticky note', keywords: 'sticky post-it postit note memo', icon: <StickyNote size={16} />, run: (e, r) => { del(e, r).run(); addSticky(pageId) } },
    { title: 'Speech to text', keywords: 'speech voice dictate dictation microphone mic speak talk transcribe', icon: <Mic size={16} />, run: (e, r) => { del(e, r).run(); startDictation(e, pageId) } },
    { title: 'Drawing box', keywords: 'drawing box draw sketch canvas doodle', icon: <SquarePen size={16} />, run: (e, r) => del(e, r).insertDrawing().run() },
    {
      title: 'Image',
      keywords: 'image picture photo',
      icon: <ImageIcon size={16} />,
      run: (e, r) => {
        del(e, r).run()
        pickImage(e)
      },
    },
    {
      title: 'Subpage',
      keywords: 'page subpage child link',
      icon: <FileText size={16} />,
      run: async (e, r) => {
        del(e, r).run()
        const child = await createNode('page', pageId)
        e.chain().focus().insertPageLink(child.id).run()
      },
    },
  ]
}

interface ListHandle {
  onKeyDown: (e: KeyboardEvent) => boolean
}

const SlashList = forwardRef<ListHandle, SuggestionProps<SlashItem>>(function SlashList(props, ref) {
  const [index, setIndex] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ top: -999, left: -999 })

  const itemKey = props.items.map((i) => i.title).join('|')
  useEffect(() => setIndex(0), [itemKey])

  useLayoutEffect(() => {
    const rect = props.clientRect?.()
    if (!rect || !box.current) return
    const h = box.current.offsetHeight
    const below = rect.bottom + 6
    const top = below + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below
    const left = Math.min(rect.left, window.innerWidth - 310)
    setPos((p) => (p.top === top && p.left === left ? p : { top, left }))
  })

  useEffect(() => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      const n = props.items.length
      if (!n) return false
      if (e.key === 'ArrowDown') setIndex((i) => (i + 1) % n)
      else if (e.key === 'ArrowUp') setIndex((i) => (i - 1 + n) % n)
      else if (e.key === 'Enter' || e.key === 'Tab') props.command(props.items[index])
      else return false
      return true
    },
  }))

  return (
    <div ref={box} className="menu slash" role="listbox" aria-label="Blocks" style={pos}>
      <div className="menu-label">{props.items.length ? 'Blocks' : 'No matching blocks'}</div>
      {props.items.map((it, i) => (
        <button
          key={it.title}
          role="option"
          aria-selected={i === index}
          onMouseEnter={() => setIndex(i)}
          onMouseDown={(e) => {
            e.preventDefault()
            props.command(it)
          }}
        >
          <span className="opt-icon" aria-hidden>
            {it.icon}
          </span>
          {it.title}
          {it.hint && <span className="hint">{it.hint}</span>}
        </button>
      ))}
    </div>
  )
})

function match(items: SlashItem[], query: string) {
  const q = query.toLowerCase().trim()
  return items.filter((it) => !q || it.title.toLowerCase().includes(q) || it.keywords.includes(q))
}

export const SlashCommand = Extension.create<{ pageId: string }>({
  name: 'slashCommand',
  addOptions() {
    return { pageId: '' }
  },
  addProseMirrorPlugins() {
    const items = slashItems(this.options.pageId)
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        char: '/',
        decorationClass: 'slash-query',
        // "/heading 1" and "/drawing box" can be typed out; once the words match no block, it is just text.
        allowSpaces: true,
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from)
          if ($from.parent.type.spec.code) return false
          const query = state.doc.textBetween(range.from + 1, range.to, ' ')
          if (!query.includes(' ')) return true
          return !query.startsWith(' ') && match(items, query).length > 0
        },
        items: ({ query }) => match(items, query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: () => {
          let renderer: ReactRenderer<ListHandle, SuggestionProps<SlashItem>> | null = null
          return {
            onStart: (props) => {
              renderer = new ReactRenderer(SlashList, { props, editor: props.editor })
              document.body.appendChild(renderer.element)
            },
            onUpdate: (props) => renderer?.updateProps(props),
            onKeyDown: ({ event }) => {
              if (event.key === 'Escape') {
                renderer?.destroy()
                renderer?.element.remove()
                renderer = null
                return true
              }
              return renderer?.ref?.onKeyDown(event) ?? false
            },
            onExit: () => {
              renderer?.destroy()
              renderer?.element.remove()
              renderer = null
            },
          }
        },
      }),
    ]
  },
})
