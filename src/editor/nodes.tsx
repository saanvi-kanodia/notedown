import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { FileText } from 'lucide-react'
import { db } from '../db'
import { go } from '../store'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: { toggleCallout: () => ReturnType }
    pageLink: { insertPageLink: (id: string) => ReturnType }
  }
}

/** A tinted box around one or more blocks. */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'callout', class: 'callout' }), ['div', 0]]
  },
  addCommands() {
    return {
      toggleCallout:
        () =>
        ({ commands }) =>
          commands.toggleWrap(this.name),
    }
  },
})

/** A link to another page that shows that page's current title. */
export const PageLink = Node.create({
  name: 'pageLink',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return { id: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'div[data-type="page-link"]', getAttrs: (el) => ({ id: (el as HTMLElement).dataset.id }) }]
  },
  renderHTML({ node }) {
    return ['div', { 'data-type': 'page-link', 'data-id': node.attrs.id }]
  },
  renderText({ node }) {
    return `[[${node.attrs.id}]]`
  },
  addCommands() {
    return {
      insertPageLink:
        (id: string) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { id } }),
    }
  },
  addNodeView() {
    return ReactNodeViewRenderer(PageLinkView)
  },
})

function PageLinkView({ node }: ReactNodeViewProps) {
  const id = node.attrs.id as string
  const target = useLiveQuery(() => db.nodes.get(id), [id])
  const gone = target === undefined ? false : !target || !!target.trashedAt
  return (
    <NodeViewWrapper>
      <a
        className={`page-link${gone ? ' gone' : ''}`}
        href={`#/page/${id}`}
        contentEditable={false}
        onClick={(e) => {
          e.preventDefault()
          if (!gone) go(`/page/${id}`)
        }}
      >
        <FileText size={16} aria-hidden />
        <span>{gone ? 'Page in the trash' : target?.title || 'Untitled'}</span>
      </a>
    </NodeViewWrapper>
  )
}

/** Shrinks a picture so pages stay light, and returns it as a data URL. */
export function imageToDataUrl(file: File, max = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * scale)
      c.height = Math.round(img.height * scale)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(url)
      const type = file.type === 'image/png' || file.type === 'image/gif' ? 'image/png' : 'image/jpeg'
      resolve(c.toDataURL(type, 0.86))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read that image'))
    }
    img.src = url
  })
}
