import {
  AlignLeft,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  GripHorizontal,
  ListChecks,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  Plus,
  SquareCheck,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { db, NOTE_COLORS, type ListItem, type NoteColor, type QuickNote } from '../db'
import {
  addLabel,
  addNote,
  archiveNote,
  convert,
  copyNote,
  emptyDraft,
  isEmpty,
  newItem,
  placeNote,
  removeLabel,
  renameLabel,
  saveNote,
  trashNote,
  useLabels,
  useNotes,
  type Draft,
} from '../notes'
import type { Tree } from '../data'
import { go, useIsMobile, useUI } from '../store'
import { ArchivedNodes } from './Archived'
import { Menu, Popover } from './Popups'
import { edited } from './Views'

const COLOR_NAME: Record<NoteColor, string> = {
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
  grey: 'Grey',
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

const shortName = (n: Pick<QuickNote, 'title' | 'body' | 'items'>) =>
  n.title.trim() || n.body.trim().split('\n')[0] || n.items?.find((i) => i.text.trim())?.text || 'Untitled note'

/* ---------- The board ---------- */

export function BoardView({ archive, tree }: { archive: boolean; tree: Tree }) {
  const notes = useNotes()
  const labels = useLabels()
  const mobile = useIsMobile()
  const compose = useUI((s) => s.compose)
  const setCompose = useUI((s) => s.setCompose)
  const [filter, setFilter] = useState<string | null>(null)
  const [editLabels, setEditLabels] = useState(false)
  const [fabMenu, setFabMenu] = useState<HTMLElement | null>(null)
  const activeFilter = filter && labels.includes(filter) ? filter : null

  const startMobileNote = useCallback(
    async (checklist: boolean) => {
      const created = await addNote(emptyDraft(checklist, activeFilter ? [activeFilter] : []))
      useUI.getState().setOpenNote(created.id)
    },
    [activeFilter],
  )

  useEffect(() => {
    if (!mobile || archive || !compose) return
    const kind = compose
    setCompose(null)
    void startMobileNote(kind === 'checklist')
  }, [mobile, archive, compose, setCompose, startMobileNote])

  const shown = (notes ?? []).filter((n) => n.archived === archive && (!activeFilter || n.labels.includes(activeFilter)))
  const pinned = archive ? [] : shown.filter((n) => n.pinned)
  // Labels belong to quick notes, so picking one leaves the notebooks and pages out.
  const showNodes = archive && !activeFilter && tree.archived.length > 0
  const others = archive ? shown : shown.filter((n) => !n.pinned)

  return (
    <div className="sheet board">
      <div className="view board">
        <div className="view-head">
          <h1>{archive ? 'Archive' : 'Quick notes'}</h1>
          {archive ? (
            <a className="ghost" href="#/notes">
              <ArrowLeft size={16} aria-hidden />
              Quick notes
            </a>
          ) : (
            <a className="ghost" href="#/notes/archive">
              <Archive size={16} aria-hidden />
              Archive
            </a>
          )}
        </div>

        {!archive && !mobile && <Composer defaultLabel={activeFilter} />}

        {labels.length > 0 && (
          <div className="label-chips" role="group" aria-label="Show notes with a label">
            <button className="chip" aria-pressed={!activeFilter} onClick={() => setFilter(null)}>
              All notes
            </button>
            {labels.map((l) => (
              <button key={l} className="chip" aria-pressed={activeFilter === l} onClick={() => setFilter(activeFilter === l ? null : l)}>
                {l}
              </button>
            ))}
            <button className="tb" onClick={() => setEditLabels(true)}>
              <Pencil size={14} aria-hidden />
              Edit labels
            </button>
          </div>
        )}

        {showNodes && <ArchivedNodes tree={tree} />}

        {notes && shown.length === 0 && !showNodes && (
          <p className="empty board-empty">
            {activeFilter
              ? `No ${archive ? 'archived ' : ''}notes with the label “${activeFilter}”.`
              : archive
                ? 'Notebooks, pages and quick notes you archive show here.'
                : 'Notes you take show here.'}
          </p>
        )}

        {pinned.length > 0 && (
          <section aria-label="Pinned">
            <h2 className="board-h">Pinned</h2>
            <Masonry notes={pinned} mobile={mobile} />
          </section>
        )}
        {others.length > 0 && (
          <section aria-label={pinned.length ? 'Others' : archive ? 'Archived notes' : 'Notes'}>
            {pinned.length > 0 && <h2 className="board-h">Others</h2>}
            {showNodes && <h2 className="board-h">Quick notes</h2>}
            <Masonry notes={others} mobile={mobile} />
          </section>
        )}
      </div>
      {mobile && !archive && (
        <>
          <button
            className="m-fab"
            aria-label="New quick note"
            aria-haspopup="menu"
            aria-expanded={!!fabMenu}
            onClick={(e) => setFabMenu(fabMenu ? null : e.currentTarget)}
          >
            <Plus size={24} aria-hidden />
          </button>
          {fabMenu && (
            <Menu
              anchor={fabMenu}
              onClose={() => setFabMenu(null)}
              items={[
                { label: 'Quick note', icon: <AlignLeft size={16} aria-hidden />, run: () => void startMobileNote(false) },
                { label: 'Checklist', icon: <SquareCheck size={16} aria-hidden />, run: () => void startMobileNote(true) },
              ]}
            />
          )}
        </>
      )}
      {editLabels && <LabelsDialog onClose={() => setEditLabels(false)} />}
    </div>
  )
}

const CARD_MIN = 236
const GAP = 16

/** Cards in columns, placed left to right so the newest note sits top left. */
function Masonry({ notes, mobile = false }: { notes: QuickNote[]; mobile?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [cols, setCols] = useState(mobile ? 2 : 3)
  useLayoutEffect(() => {
    const el = ref.current!
    const min = mobile ? 148 : CARD_MIN
    const gap = mobile ? 10 : GAP
    const fit = () => setCols(Math.max(1, Math.floor((el.clientWidth + gap) / (min + gap))))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [mobile])
  const columns: QuickNote[][] = Array.from({ length: cols }, () => [])
  notes.forEach((n, i) => columns[i % cols].push(n))
  return (
    <div ref={ref} className="masonry">
      {columns.map((col, i) => (
        <div key={i} className="masonry-col">
          {col.map((n) => (
            <NoteCard key={n.id} note={n} group={notes} />
          ))}
        </div>
      ))}
    </div>
  )
}

/* ---------- One card ---------- */

/** The card being dragged on the board. */
let dragNote: QuickNote | null = null

function NoteCard({ note, group }: { note: QuickNote; group: QuickNote[] }) {
  const setOpenNote = useUI((s) => s.setOpenNote)
  const [drop, setDrop] = useState<'before' | 'after' | null>(null)
  const [dragging, setDragging] = useState(false)
  const [colorAt, setColorAt] = useState<HTMLElement | null>(null)
  const [labelAt, setLabelAt] = useState<HTMLElement | null>(null)
  const [moreAt, setMoreAt] = useState<HTMLElement | null>(null)
  const name = shortName(note)
  const open = colorAt || labelAt || moreAt
  const at = group.findIndex((n) => n.id === note.id)

  const items = note.items ?? []
  const todo = items.filter((i) => !i.done)
  const done = items.length - todo.length
  const setItem = (id: string, doneNow: boolean) =>
    void saveNote(note.id, { items: items.map((i) => (i.id === id ? { ...i, done: doneNow } : i)) })

  return (
    <article
      className={`qn${open ? ' active' : ''}${dragging ? ' dragging' : ''}${drop ? ` drop-${drop}` : ''}`}
      data-color={note.color ?? undefined}
      aria-label={name}
      draggable={!open}
      onDragStart={(e) => {
        if ((e.target as HTMLElement).closest('input, textarea')) return e.preventDefault()
        dragNote = note
        setDragging(true)
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', name)
      }}
      onDragEnd={() => {
        dragNote = null
        setDragging(false)
        setDrop(null)
      }}
      onDragOver={(e) => {
        if (!dragNote || dragNote.id === note.id || dragNote.archived !== note.archived) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        const r = e.currentTarget.getBoundingClientRect()
        const side = e.clientX < r.left + r.width / 2 ? 'before' : 'after'
        if (side !== drop) setDrop(side)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null)
      }}
      onDrop={(e) => {
        e.preventDefault()
        const d = dragNote
        const side = drop
        setDrop(null)
        if (d && side) void placeNote(d.id, note, side, group)
      }}
      onKeyDown={(e) => {
        // ⌥← and ⌥→ move the card one place along the board.
        if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
        e.preventDefault()
        const i = group.findIndex((n) => n.id === note.id)
        const j = e.key === 'ArrowLeft' ? i - 1 : i + 1
        if (j < 0 || j >= group.length) return
        const keep = e.currentTarget
        void placeNote(note.id, group[j], e.key === 'ArrowLeft' ? 'before' : 'after', group).then(() =>
          requestAnimationFrame(() => (document.querySelector(`[aria-label="Open “${name}”"]`) as HTMLElement | null ?? keep).focus()),
        )
      }}
    >
      <GripHorizontal className="qn-grip" size={14} aria-hidden />
      <button className="qn-open" aria-label={`Open “${name}”`} onClick={() => setOpenNote(note.id)} />
      {note.title.trim() && <h3 className="qn-title">{note.title}</h3>}
      {note.items ? (
        <div className="qn-list">
          {todo.slice(0, 8).map((i) => (
            <label key={i.id} className="qn-item">
              <input type="checkbox" checked={false} onChange={() => setItem(i.id, true)} />
              <span>{i.text}</span>
            </label>
          ))}
          {todo.length > 8 && <span className="qn-more">{plural(todo.length - 8, 'more item')}</span>}
          {done > 0 && <span className="qn-more">{plural(done, 'checked item')}</span>}
          {items.length === 0 && !note.title.trim() && <span className="qn-more">Empty list</span>}
        </div>
      ) : (
        note.body.trim() && <p className="qn-body">{note.body}</p>
      )}
      {!note.title.trim() && !note.body.trim() && !note.items && <p className="qn-body qn-empty">Empty note</p>}
      {note.labels.length > 0 && (
        <div className="qn-labels">
          {note.labels.map((l) => (
            <span key={l} className="qn-label">
              {l}
            </span>
          ))}
        </div>
      )}
      {!note.archived && (
        <button
          className={`tb qn-pin${note.pinned ? ' on' : ''}`}
          aria-label={note.pinned ? 'Unpin' : 'Pin'}
          aria-pressed={note.pinned}
          title={note.pinned ? 'Unpin' : 'Pin'}
          onClick={() => void saveNote(note.id, { pinned: !note.pinned }, false)}
        >
          <Pin size={16} aria-hidden fill={note.pinned ? 'currentColor' : 'none'} />
        </button>
      )}
      <div className="qn-tools">
        <button className="tb" aria-label="Colour" title="Colour" aria-expanded={!!colorAt} onClick={(e) => setColorAt(colorAt ? null : e.currentTarget)}>
          <Palette size={16} aria-hidden />
        </button>
        <button className="tb" aria-label="Labels" title="Labels" aria-expanded={!!labelAt} onClick={(e) => setLabelAt(labelAt ? null : e.currentTarget)}>
          <Tag size={16} aria-hidden />
        </button>
        <button
          className="tb"
          aria-label={note.archived ? 'Unarchive' : 'Archive'}
          title={note.archived ? 'Unarchive' : 'Archive'}
          onClick={() => void archiveNote(note)}
        >
          {note.archived ? <ArchiveRestore size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
        </button>
        <button className="tb" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={!!moreAt} onClick={(e) => setMoreAt(moreAt ? null : e.currentTarget)}>
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      {colorAt && (
        <ColorPicker anchor={colorAt} value={note.color} onPick={(c) => void saveNote(note.id, { color: c }, false)} onClose={() => setColorAt(null)} />
      )}
      {labelAt && (
        <LabelPicker anchor={labelAt} value={note.labels} onChange={(l) => void saveNote(note.id, { labels: l }, false)} onClose={() => setLabelAt(null)} />
      )}
      {moreAt && (
        <Menu
          anchor={moreAt}
          onClose={() => setMoreAt(null)}
          items={[
            {
              label: note.items ? 'Hide checkboxes' : 'Show checkboxes',
              icon: note.items ? <AlignLeft size={15} aria-hidden /> : <ListChecks size={15} aria-hidden />,
              run: () => void saveNote(note.id, convert(note)),
            },
            { label: 'Make a copy', icon: <Copy size={15} aria-hidden />, run: () => void copyNote(note) },
            // Dragging needs a mouse or a long press; these do the same from the menu.
            ...(at > 0 ? [{ label: 'Move earlier', icon: <ArrowLeft size={15} aria-hidden />, run: () => void placeNote(note.id, group[at - 1], 'before', group) }] : []),
            ...(at >= 0 && at < group.length - 1
              ? [{ label: 'Move later', icon: <ArrowRight size={15} aria-hidden />, run: () => void placeNote(note.id, group[at + 1], 'after', group) }]
              : []),
            'sep',
            { label: note.archived ? 'Unarchive' : 'Archive', icon: note.archived ? <ArchiveRestore size={15} aria-hidden /> : <Archive size={15} aria-hidden />, run: () => void archiveNote(note) },
            { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => void trashNote(note) },
          ]}
        />
      )}
    </article>
  )
}

/* ---------- Writing a note: the composer and the editor share this form ---------- */

function NoteForm({
  draft,
  onChange,
  autoFocus,
  footer,
  tools,
}: {
  draft: Draft
  onChange: (patch: Partial<Draft>) => void
  autoFocus?: 'title' | 'body'
  footer: ReactNode
  tools?: ReactNode
}) {
  const [colorAt, setColorAt] = useState<HTMLElement | null>(null)
  const [labelAt, setLabelAt] = useState<HTMLElement | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (autoFocus === 'title') titleRef.current?.focus()
    else if (autoFocus === 'body') {
      const el = bodyRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(el.value.length, el.value.length)
      }
    }
  }, [autoFocus])

  // The text area grows with what you write.
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [draft.body, draft.items])

  return (
    <>
      <div className="nf-head">
        <input
          ref={titleRef}
          className="nf-title"
          value={draft.title}
          placeholder="Title"
          aria-label="Title"
          onChange={(e) => onChange({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              const next = e.currentTarget.closest('.nf')?.querySelector<HTMLElement>('.nf-body, .cl-input')
              next?.focus()
            }
          }}
        />
        <button
          className={`tb${draft.pinned ? ' on' : ''}`}
          aria-label={draft.pinned ? 'Unpin' : 'Pin'}
          aria-pressed={draft.pinned}
          title={draft.pinned ? 'Unpin' : 'Pin'}
          onClick={() => onChange({ pinned: !draft.pinned })}
        >
          <Pin size={16} aria-hidden fill={draft.pinned ? 'currentColor' : 'none'} />
        </button>
      </div>
      {draft.items ? (
        <ChecklistEdit items={draft.items} onChange={(items) => onChange({ items })} autoFocus={autoFocus === 'body'} />
      ) : (
        <textarea
          ref={bodyRef}
          className="nf-body"
          value={draft.body}
          placeholder="Take a note…"
          aria-label="Note"
          rows={1}
          onChange={(e) => onChange({ body: e.target.value })}
        />
      )}
      {draft.labels.length > 0 && (
        <div className="qn-labels nf-labels">
          {draft.labels.map((l) => (
            <span key={l} className="qn-label">
              {l}
              <button aria-label={`Remove label ${l}`} title="Remove label" onClick={() => onChange({ labels: draft.labels.filter((x) => x !== l) })}>
                <X size={12} aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="nf-foot">
        <button className="tb" aria-label="Colour" title="Colour" aria-expanded={!!colorAt} onClick={(e) => setColorAt(colorAt ? null : e.currentTarget)}>
          <Palette size={16} aria-hidden />
        </button>
        <button className="tb" aria-label="Labels" title="Labels" aria-expanded={!!labelAt} onClick={(e) => setLabelAt(labelAt ? null : e.currentTarget)}>
          <Tag size={16} aria-hidden />
        </button>
        <button
          className="tb"
          aria-label={draft.items ? 'Hide checkboxes' : 'Show checkboxes'}
          title={draft.items ? 'Hide checkboxes' : 'Show checkboxes'}
          onClick={() => onChange(convert(draft))}
        >
          {draft.items ? <AlignLeft size={16} aria-hidden /> : <ListChecks size={16} aria-hidden />}
        </button>
        {tools}
        <span className="nf-spacer" />
        {footer}
      </div>
      {colorAt && <ColorPicker anchor={colorAt} value={draft.color} onPick={(c) => onChange({ color: c })} onClose={() => setColorAt(null)} />}
      {labelAt && <LabelPicker anchor={labelAt} value={draft.labels} onChange={(l) => onChange({ labels: l })} onClose={() => setLabelAt(null)} />}
    </>
  )
}

function ChecklistEdit({ items, onChange, autoFocus }: { items: ListItem[]; onChange: (items: ListItem[]) => void; autoFocus?: boolean }) {
  const [showDone, setShowDone] = useState(true)
  const [focusId, setFocusId] = useState<string | null>(null)
  const refs = useRef(new Map<string, HTMLInputElement>())
  const addRef = useRef<HTMLInputElement>(null)
  const todo = items.filter((i) => !i.done)
  const done = items.filter((i) => i.done)

  useEffect(() => {
    if (autoFocus) addRef.current?.focus()
  }, [autoFocus])

  useLayoutEffect(() => {
    if (!focusId) return
    const el = refs.current.get(focusId)
    if (el) {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
    setFocusId(null)
  }, [focusId])

  const set = (id: string, patch: Partial<ListItem>) => onChange(items.map((i) => (i.id === id ? { ...i, ...patch } : i)))

  const row = (i: ListItem) => (
    <div key={i.id} className={`cl-row${i.done ? ' done' : ''}`}>
      <input
        type="checkbox"
        checked={i.done}
        data-id={i.id}
        aria-label={i.done ? `Uncheck ${i.text || 'item'}` : `Check ${i.text || 'item'}`}
        onChange={(e) => {
          const box = e.currentTarget
          set(i.id, { done: box.checked })
          // The row moves to the other list; keep focus on its checkbox.
          requestAnimationFrame(() => box.closest('.cl')?.querySelector<HTMLElement>(`input[data-id="${i.id}"]`)?.focus())
        }}
      />
      <input
        ref={(el) => {
          if (el) refs.current.set(i.id, el)
          else refs.current.delete(i.id)
        }}
        className="cl-text"
        value={i.text}
        aria-label="List item"
        onChange={(e) => set(i.id, { text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            const fresh = newItem()
            const at = items.findIndex((x) => x.id === i.id)
            onChange([...items.slice(0, at + 1), fresh, ...items.slice(at + 1)])
            setFocusId(fresh.id)
          } else if (e.key === 'Backspace' && !i.text) {
            e.preventDefault()
            const list = i.done ? done : todo
            const prev = list[list.indexOf(i) - 1]
            onChange(items.filter((x) => x.id !== i.id))
            if (prev) setFocusId(prev.id)
            else addRef.current?.focus()
          }
        }}
      />
      <button className="tb sm cl-del" aria-label={`Delete ${i.text || 'item'}`} title="Delete item" onClick={() => onChange(items.filter((x) => x.id !== i.id))}>
        <X size={14} aria-hidden />
      </button>
    </div>
  )

  return (
    <div className="cl">
      {todo.map(row)}
      <div className="cl-row cl-add">
        <Plus size={16} aria-hidden />
        <input
          ref={addRef}
          className="cl-input"
          value=""
          placeholder="List item"
          aria-label="New list item"
          onChange={(e) => {
            const fresh = newItem(e.target.value)
            onChange([...items, fresh])
            setFocusId(fresh.id)
          }}
        />
      </div>
      {done.length > 0 && (
        <>
          <button className="tb cl-toggle" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            <ChevronRight size={14} aria-hidden className={showDone ? 'open' : undefined} />
            {plural(done.length, 'checked item')}
          </button>
          {showDone && done.map(row)}
        </>
      )}
    </div>
  )
}

/** "Take a note…" on the board: opens into the form, and adds the note when you click away or press Close. */
function Composer({ defaultLabel }: { defaultLabel: string | null }) {
  const compose = useUI((s) => s.compose)
  const setCompose = useUI((s) => s.setCompose)
  const [draft, setDraft] = useState<Draft | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft

  const start = useCallback(
    (checklist: boolean) => setDraft(emptyDraft(checklist, defaultLabel ? [defaultLabel] : [])),
    [defaultLabel],
  )

  const finish = useCallback(async () => {
    const d = draftRef.current
    setDraft(null)
    if (d && !isEmpty(d)) await addNote(d)
  }, [])

  // The New menu asks for a note from anywhere in the app.
  useEffect(() => {
    if (!compose) return
    start(compose === 'checklist')
    setCompose(null)
  }, [compose, setCompose, start])

  // A click outside the composer adds the note. Clicks in its pickers and menus count as inside.
  useEffect(() => {
    if (!draft) return
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (ref.current?.contains(t) || t.closest?.('.popover, .menu, .toast, .overlay')) return
      void finish()
    }
    // Escape adds it too, even when focus has left the form (a ticked item moves to the checked list).
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement
      if (t.closest?.('.popover, .menu, .overlay')) return
      if (t !== document.body && !ref.current?.contains(t)) return
      e.preventDefault()
      void finish()
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
    }
  }, [draft, finish])

  if (!draft)
    return (
      <div className="composer">
        <button className="composer-open" onClick={() => start(false)}>
          Take a note…
        </button>
        <button className="tb" aria-label="New checklist" title="New checklist" onClick={() => start(true)}>
          <SquareCheck size={18} aria-hidden />
        </button>
      </div>
    )

  return (
    <div
      ref={ref}
      className="composer open nf qn-color"
      data-color={draft.color ?? undefined}
    >
      <NoteForm
        draft={draft}
        autoFocus="body"
        onChange={(p) => setDraft((d) => (d ? { ...d, ...p } : d))}
        footer={
          <button className="ghost" onClick={() => void finish()}>
            Close
          </button>
        }
      />
    </div>
  )
}

/* ---------- The editor: opens over the page when you click a card ---------- */

export function NoteDialogHost() {
  const id = useUI((s) => s.openNote)
  if (!id) return null
  return <NoteDialog key={id} id={id} />
}

function NoteDialog({ id }: { id: string }) {
  const mobile = useIsMobile()
  const setOpenNote = useUI((s) => s.setOpenNote)
  const [note, setNote] = useState<QuickNote | null | undefined>(undefined)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [moreAt, setMoreAt] = useState<HTMLElement | null>(null)
  const pending = useRef<Partial<QuickNote>>({})
  const timer = useRef<number | undefined>(undefined)
  const restore = useRef<Element | null>(document.activeElement)

  useEffect(() => {
    void db.notes.get(id).then((n) => {
      setNote(n ?? null)
      if (n) setDraft({ title: n.title, body: n.body, items: n.items, color: n.color, labels: n.labels, pinned: n.pinned })
    })
  }, [id])

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    const patch = pending.current
    pending.current = {}
    if (Object.keys(patch).length) await saveNote(id, patch)
  }, [id])

  const close = useCallback(async () => {
    await flush()
    const n = await db.notes.get(id)
    // An emptied note is dropped, as in Keep.
    if (n && isEmpty(n) && !n.archived) await db.notes.delete(id)
    setOpenNote(null)
    const prev = restore.current
    if (prev instanceof HTMLElement && prev.isConnected) prev.focus()
  }, [flush, id, setOpenNote])

  // Escape closes the note wherever focus is, unless a picker or menu inside it is open.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || useUI.getState().confirm) return
      if ((e.target as HTMLElement).closest?.('.popover, .menu, .palette')) return
      e.preventDefault()
      void close()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [close])

  // Take focus once open, after search or a menu has handed focus back to where it was.
  const dialogRef = useRef<HTMLDivElement>(null)
  const ready = !!draft
  useEffect(() => {
    if (!ready) return
    const id = requestAnimationFrame(() => {
      const el = dialogRef.current
      if (el && !el.contains(document.activeElement)) el.focus()
    })
    return () => cancelAnimationFrame(id)
  }, [ready])

  // The note was deleted elsewhere: nothing to open.
  useEffect(() => {
    if (note === null) setOpenNote(null)
  }, [note, setOpenNote])

  if (!note || !draft) return null

  const change = (p: Partial<Draft>) => {
    setDraft({ ...draft, ...p })
    pending.current = { ...pending.current, ...p }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), 300)
  }

  const after = async (run: () => Promise<void>) => {
    await flush()
    setOpenNote(null)
    await run()
  }

  return createPortal(
    <div
      className={`overlay note-overlay${mobile ? ' m-note-overlay' : ''}`}
      onMouseDown={(e) => e.target === e.currentTarget && void close()}
    >
      <div ref={dialogRef} tabIndex={-1} className="note-dialog nf qn-color" data-color={draft.color ?? undefined} role="dialog" aria-modal="true" aria-label={shortName(draft)}>
        {mobile && (
          <div className="m-note-top">
            <button className="m-bar-btn" aria-label="Back to quick notes" onClick={() => void close()}>
              <ArrowLeft size={21} aria-hidden />
            </button>
            <span className="nf-edited">{edited(note.updatedAt)}</span>
          </div>
        )}
        <NoteForm
          draft={draft}
          autoFocus={note.items ? undefined : 'body'}
          onChange={change}
          tools={
            <>
              <button
                className="tb"
                aria-label={note.archived ? 'Unarchive' : 'Archive'}
                title={note.archived ? 'Unarchive' : 'Archive'}
                onClick={() => void after(() => archiveNote(note))}
              >
                {note.archived ? <ArchiveRestore size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
              </button>
              <button className="tb" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={!!moreAt} onClick={(e) => setMoreAt(moreAt ? null : e.currentTarget)}>
                <MoreHorizontal size={16} aria-hidden />
              </button>
              {moreAt && (
                <Menu
                  anchor={moreAt}
                  onClose={() => setMoreAt(null)}
                  items={[
                    { label: 'Make a copy', icon: <Copy size={15} aria-hidden />, run: () => void after(async () => copyNote({ ...note, ...draft })) },
                    'sep',
                    { label: note.archived ? 'Unarchive' : 'Archive', icon: note.archived ? <ArchiveRestore size={15} aria-hidden /> : <Archive size={15} aria-hidden />, run: () => void after(() => archiveNote(note)) },
                    { label: 'Move to trash', icon: <Trash2 size={15} aria-hidden />, warn: true, run: () => void after(() => trashNote({ ...note, ...draft })) },
                  ]}
                />
              )}
            </>
          }
          footer={
            !mobile ? (
              <>
                <span className="nf-edited">{edited(note.updatedAt)}</span>
                <button className="ghost" onClick={() => void close()}>
                  Close
                </button>
              </>
            ) : null
          }
        />
      </div>
    </div>,
    document.body,
  )
}

/* ---------- Pickers ---------- */

function ColorPicker({ anchor, value, onPick, onClose }: { anchor: HTMLElement; value: NoteColor | null; onPick: (c: NoteColor | null) => void; onClose: () => void }) {
  const opts: (NoteColor | null)[] = [null, ...NOTE_COLORS]
  return (
    <Popover anchor={anchor} onClose={onClose} label="Note colour" className="swatches">
      <div role="radiogroup" aria-label="Note colour" className="swatch-grid">
        {opts.map((c) => (
          <button
            key={c ?? 'none'}
            role="radio"
            aria-checked={value === c}
            aria-label={c ? COLOR_NAME[c] : 'No colour'}
            title={c ? COLOR_NAME[c] : 'No colour'}
            className="swatch qn-color"
            data-color={c ?? undefined}
            onClick={() => onPick(c)}
          >
            {value === c && <Check size={14} strokeWidth={2.5} aria-hidden />}
          </button>
        ))}
      </div>
    </Popover>
  )
}

function LabelPicker({ anchor, value, onChange, onClose }: { anchor: HTMLElement; value: string[]; onChange: (l: string[]) => void; onClose: () => void }) {
  const labels = useLabels()
  const [q, setQ] = useState('')
  const query = q.trim()
  const shown = labels.filter((l) => l.toLowerCase().includes(query.toLowerCase()))
  const exact = labels.find((l) => l.toLowerCase() === query.toLowerCase())
  const toggle = (l: string) => onChange(value.includes(l) ? value.filter((x) => x !== l) : [...value, l])
  const make = async () => {
    await addLabel(query)
    if (!value.includes(query)) onChange([...value, query])
    setQ('')
  }
  return (
    <Popover anchor={anchor} onClose={onClose} label="Labels" className="label-pop">
      <input
        className="lp-input"
        value={q}
        placeholder="Find or make a label"
        aria-label="Find or make a label"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !query) return
          e.preventDefault()
          if (exact) toggle(exact)
          else void make()
        }}
      />
      <div className="lp-list">
        {shown.map((l) => (
          <label key={l} className="lp-row">
            <input type="checkbox" checked={value.includes(l)} onChange={() => toggle(l)} />
            <span>{l}</span>
          </label>
        ))}
        {labels.length === 0 && !query && <p className="lp-empty">No labels yet. Type a name to make one.</p>}
      </div>
      {query && !exact && (
        <button className="lp-make" onClick={() => void make()}>
          <Plus size={15} aria-hidden />
          Make “{query}”
        </button>
      )}
    </Popover>
  )
}

function LabelsDialog({ onClose }: { onClose: () => void }) {
  const labels = useLabels()
  const ask = useUI((s) => s.ask)
  const [fresh, setFresh] = useState('')
  const addRef = useRef<HTMLInputElement>(null)
  useEffect(() => addRef.current?.focus(), [])

  const add = async () => {
    await addLabel(fresh)
    setFresh('')
  }

  return createPortal(
    <div
      className="overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !useUI.getState().confirm) onClose()
      }}
    >
      <div className="dialog labels-dialog" role="dialog" aria-modal="true" aria-labelledby="labels-title">
        <h2 id="labels-title">Edit labels</h2>
        <div className="ld-row">
          <Plus size={16} aria-hidden className="muted" />
          <input
            ref={addRef}
            value={fresh}
            placeholder="New label"
            aria-label="New label"
            onChange={(e) => setFresh(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void add()}
          />
          <button className="tb sm" aria-label="Add label" title="Add label" disabled={!fresh.trim()} onClick={() => void add()}>
            <Check size={15} aria-hidden />
          </button>
        </div>
        {labels.map((l) => (
          <LabelRow
            key={l}
            name={l}
            onRemove={() =>
              ask({
                title: 'Delete this label?',
                body: `“${l}” will be taken off every note. The notes stay.`,
                confirm: 'Delete label',
                onConfirm: () => removeLabel(l),
              })
            }
          />
        ))}
        <div className="actions">
          <button className="ghost" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function LabelRow({ name, onRemove }: { name: string; onRemove: () => void }) {
  const [value, setValue] = useState(name)
  useEffect(() => setValue(name), [name])
  const save = () => {
    if (value.trim() && value.trim() !== name) void renameLabel(name, value)
    else setValue(name)
  }
  return (
    <div className="ld-row">
      <Tag size={15} aria-hidden className="muted" />
      <input
        value={value}
        aria-label={`Rename ${name}`}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <button className="tb sm warn" aria-label={`Delete label ${name}`} title="Delete label" onClick={onRemove}>
        <Trash2 size={14} aria-hidden />
      </button>
    </div>
  )
}

/** Open the Quick notes board with the composer ready. */
export function composeNote(kind: 'text' | 'checklist') {
  go('/notes')
  useUI.getState().setCompose(kind)
}
