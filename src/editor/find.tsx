import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/react'
import { useEditorState } from '@tiptap/react'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { CaseSensitive, ChevronDown, ChevronRight, ChevronUp, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { create } from 'zustand'

/* Find and replace in a page. Matches are found per paragraph, so a word that is half bold still counts. */

interface FindState {
  query: string
  caseSensitive: boolean
  index: number
  matches: { from: number; to: number }[]
}

const key = new PluginKey<FindState>('find')

function findMatches(doc: PMNode, query: string, caseSensitive: boolean) {
  const out: { from: number; to: number }[] = []
  if (!query) return out
  const q = caseSensitive ? query : query.toLowerCase()
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    // The block's text, with where each character sits in the document.
    let text = ''
    const at: number[] = []
    node.descendants((child, offset) => {
      if (child.isText) {
        for (let i = 0; i < child.text!.length; i++) at.push(pos + 1 + offset + i)
        text += child.text
      } else if (child.isLeaf) {
        at.push(-1)
        text += '\u0000'
      }
      return true
    })
    const hay = caseSensitive ? text : text.toLowerCase()
    let i = hay.indexOf(q)
    while (i !== -1) {
      const from = at[i]
      const last = at[i + q.length - 1]
      if (from >= 0 && last >= 0) out.push({ from, to: last + 1 })
      i = hay.indexOf(q, i + Math.max(1, q.length))
    }
    return false
  })
  return out
}

export const FindReplace = Extension.create({
  name: 'findReplace',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key,
        state: {
          init: () => ({ query: '', caseSensitive: false, index: 0, matches: [] }),
          apply(tr, prev) {
            const meta = tr.getMeta(key) as Partial<FindState> | undefined
            if (!meta && !tr.docChanged) return prev
            const next = { ...prev, ...meta }
            const matches = findMatches(tr.doc, next.query, next.caseSensitive)
            const index = matches.length ? Math.min(Math.max(0, next.index), matches.length - 1) : 0
            return { ...next, matches, index }
          },
        },
        props: {
          decorations(state) {
            const s = key.getState(state)
            if (!s || !s.matches.length) return DecorationSet.empty
            return DecorationSet.create(
              state.doc,
              s.matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === s.index ? 'find-hit current' : 'find-hit' })),
            )
          },
        },
      }),
    ]
  },
})

/** The find bar, open on one page at a time. */
export const useFind = create<{
  page: string | null
  replace: boolean
  seed: string
  show: (page: string, replace: boolean, seed: string) => void
  hide: (page?: string) => void
}>((set, get) => ({
  page: null,
  replace: false,
  seed: '',
  show: (page, replace, seed) => set((s) => ({ page, replace: replace || (s.page === page && s.replace), seed })),
  hide: (page) => (!page || get().page === page) && set({ page: null, seed: '' }),
}))

const setFind = (editor: Editor, patch: Partial<FindState>) => editor.view.dispatch(editor.state.tr.setMeta(key, patch))

/** Puts the current match in view, selected, without taking focus from the find box. */
function reveal(editor: Editor) {
  const s = key.getState(editor.state)
  const m = s?.matches[s.index]
  if (!m) return
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, m.from, m.to)).scrollIntoView())
}

export function FindBar({ editor, pageId }: { editor: Editor; pageId: string }) {
  const open = useFind((s) => s.page === pageId)
  const replace = useFind((s) => s.replace)
  const seed = useFind((s) => s.seed)
  const hide = useCallback(() => useFind.getState().hide(pageId), [pageId])
  const [query, setQuery] = useState('')
  const [withText, setWithText] = useState('')
  const [showReplace, setShowReplace] = useState(replace)
  const inputRef = useRef<HTMLInputElement>(null)
  const st = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const s = key.getState(e.state)
      return { count: s?.matches.length ?? 0, index: s?.index ?? 0, caseSensitive: s?.caseSensitive ?? false }
    },
  })

  useEffect(() => setShowReplace(replace), [replace])

  // Opening fills in the selected text and selects the box's contents for typing over.
  useEffect(() => {
    if (!open) return
    if (seed) {
      setQuery(seed)
      setFind(editor, { query: seed, index: 0 })
    } else setFind(editor, { query, index: 0 })
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, seed, editor])

  // Esc closes the bar from anywhere outside the text, even after a button it was on has gone quiet.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement
      if (t !== document.body && !t.closest?.('.find-bar')) return
      e.preventDefault()
      hide()
      editor.commands.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, hide, editor])

  // Closing clears the highlights.
  useEffect(() => {
    if (!open && !editor.isDestroyed) setFind(editor, { query: '' })
  }, [open, editor])

  if (!open) return null

  const go = (step: number) => {
    if (!st.count) return
    setFind(editor, { index: (st.index + step + st.count) % st.count })
    reveal(editor)
  }

  const replaceOne = () => {
    const s = key.getState(editor.state)
    const m = s?.matches[s.index]
    if (!m) return
    editor.view.dispatch(editor.state.tr.insertText(withText, m.from, m.to))
    reveal(editor)
  }

  const replaceAll = () => {
    const s = key.getState(editor.state)
    if (!s?.matches.length) return
    const tr = editor.state.tr
    for (const m of [...s.matches].reverse()) tr.insertText(withText, m.from, m.to)
    editor.view.dispatch(tr)
  }

  const close = () => {
    hide()
    editor.commands.focus()
  }

  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }

  return (
    <div className="find-wrap">
    <div className="find-bar" role="search" aria-label="Find in page" onKeyDown={keys}>
      <button
        className="tb sm"
        aria-label={showReplace ? 'Hide replace' : 'Show replace'}
        title={showReplace ? 'Hide replace' : 'Replace  ⌥⌘F'}
        aria-expanded={showReplace}
        onClick={() => setShowReplace(!showReplace)}
      >
        {showReplace ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
      </button>
      <div className="find-rows">
        <div className="find-row">
          <input
            ref={inputRef}
            value={query}
            placeholder="Find"
            aria-label="Find"
            onChange={(e) => {
              setQuery(e.target.value)
              setFind(editor, { query: e.target.value, index: 0 })
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                go(e.shiftKey ? -1 : 1)
              }
            }}
          />
          <span className="find-count" aria-live="polite">
            {query ? (st.count ? `${st.index + 1} of ${st.count}` : 'No matches') : ''}
          </span>
          <button
            className="tb sm"
            aria-label="Match case"
            title="Match case"
            aria-pressed={st.caseSensitive}
            onClick={() => setFind(editor, { caseSensitive: !st.caseSensitive, index: 0 })}
          >
            <CaseSensitive size={16} aria-hidden />
          </button>
          <button className="tb sm" aria-label="Previous match" title="Previous  ⇧↵" disabled={!st.count} onClick={() => go(-1)}>
            <ChevronUp size={15} aria-hidden />
          </button>
          <button className="tb sm" aria-label="Next match" title="Next  ↵" disabled={!st.count} onClick={() => go(1)}>
            <ChevronDown size={15} aria-hidden />
          </button>
          <button className="tb sm" aria-label="Close find" title="Close  Esc" onClick={close}>
            <X size={15} aria-hidden />
          </button>
        </div>
        {showReplace && (
          <div className="find-row">
            <input
              value={withText}
              placeholder="Replace with"
              aria-label="Replace with"
              onChange={(e) => setWithText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (e.metaKey || e.ctrlKey) replaceAll()
                  else replaceOne()
                }
              }}
            />
            <button className="tb find-act" disabled={!st.count} onClick={replaceOne} title="Replace  ↵">
              Replace
            </button>
            <button className="tb find-act" disabled={!st.count} onClick={replaceAll} title="Replace all  ⌘↵">
              Replace all
            </button>
          </div>
        )}
      </div>
    </div>
    </div>
  )
}
