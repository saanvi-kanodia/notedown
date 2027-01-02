import type { ReactNode } from 'react'
import { slashItems } from '../editor/slash'

/* Every shortcut in one place. The blocks come from the / menu itself, so they stay in step with it. */

const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const WORDS: Record<string, string> = { '⌘': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift' }

/** Keys are written with a space between them; "or" stays a plain word. */
function Keys({ of }: { of: string }) {
  return (
    <span className="cmd-keys">
      {of.split(' ').map((k, i) => (k === 'or' ? <span key={i}>or</span> : <kbd key={i}>{isMac ? k : (WORDS[k] ?? k)}</kbd>))}
    </span>
  )
}

const KEYS: { title: string; rows: [label: string, keys: string][] }[] = [
  {
    title: 'Anywhere',
    rows: [
      ['Search and commands', '⌘ K'],
      ['New page', '⌥ ⌘ N'],
      ['Show or hide the sidebar', '⌘ \\'],
      ['This page', '⌘ /'],
    ],
  },
  {
    title: 'On an open page',
    rows: [
      ['Find', '⌘ F'],
      ['Find and replace', '⌥ ⌘ F'],
      ['Open a page beside it', '⌥ ⌘ \\'],
      ['Zoom in or out', '⌥ ⌘ = or −'],
      ['Back to 100%', '⌥ ⌘ 0'],
    ],
  },
  {
    title: 'Selected text',
    rows: [
      ['Bold', '⌘ B'],
      ['Italic', '⌘ I'],
      ['Underline', '⌘ U'],
      ['Strikethrough', '⇧ ⌘ S'],
      ['Highlight', '⇧ ⌘ H'],
      ['Inline code', '⌘ E'],
      ['Link', '⌘ K'],
    ],
  },
  {
    title: 'While writing',
    rows: [
      ['Undo', '⌘ Z'],
      ['Redo', '⇧ ⌘ Z'],
      ['Jump one word', '⌥ ← or →'],
      ['Indent a list item', 'Tab'],
      ['Move it back out', '⇧ Tab'],
    ],
  },
  {
    title: 'Moving things',
    rows: [
      ['Move the card you point at', '⌥ ← or →'],
      ['Move a sidebar row', '⌥ ↑ or ↓'],
      ['Rename a sidebar row', 'F2'],
      ['Open a search result beside', '⌥ ↵'],
    ],
  },
]

const TYPED: [label: string, type: string][] = [
  ['Heading 1, 2 or 3', '# or ## or ###'],
  ['Bulleted list', '-'],
  ['Numbered list', '1.'],
  ['To-do list', '[]'],
  ['Quote', '>'],
  ['Code block', '```'],
  ['Divider', '---'],
]

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="cmd-group">
      <h2>{title}</h2>
      {note && <p className="muted">{note}</p>}
      {children}
    </section>
  )
}

const Rows = ({ rows }: { rows: [string, string][] }) => (
  <ul className="cmd-rows">
    {rows.map(([label, keys]) => (
      <li key={label}>
        {label}
        <Keys of={keys} />
      </li>
    ))}
  </ul>
)

export function CommandsView() {
  return (
    <div className="sheet">
      <div className="view">
        <div className="view-head">
          <h1>Commands</h1>
        </div>
        <div className="cmds">
          {KEYS.map((g) => (
            <Group key={g.title} title={g.title}>
              <Rows rows={g.rows} />
            </Group>
          ))}
          <Group title="Start a line with" note="Then press Space. The divider needs no Space.">
            <Rows rows={TYPED} />
          </Group>
        </div>
        <Group title="Type / on a page to add">
          <ul className="cmd-blocks">
            {slashItems('').map((b) => (
              <li key={b.title}>
                <span aria-hidden>{b.icon}</span>
                {b.title}
              </li>
            ))}
          </ul>
        </Group>
      </div>
    </div>
  )
}
