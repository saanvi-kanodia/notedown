import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { common, createLowlight } from 'lowlight'
import { useMemo } from 'react'

/* Code blocks colour their code. You can name the language on each block; left on Auto, it is guessed
   from everyday languages only, since a guess among every language lowlight knows often lands on a rare one
   (plain JavaScript was read as INI). */

export const LANGUAGES: { id: string; name: string }[] = [
  { id: 'javascript', name: 'JavaScript' },
  { id: 'typescript', name: 'TypeScript' },
  { id: 'python', name: 'Python' },
  { id: 'xml', name: 'HTML / XML' },
  { id: 'css', name: 'CSS' },
  { id: 'scss', name: 'SCSS' },
  { id: 'json', name: 'JSON' },
  { id: 'bash', name: 'Shell' },
  { id: 'sql', name: 'SQL' },
  { id: 'java', name: 'Java' },
  { id: 'kotlin', name: 'Kotlin' },
  { id: 'c', name: 'C' },
  { id: 'cpp', name: 'C++' },
  { id: 'csharp', name: 'C#' },
  { id: 'go', name: 'Go' },
  { id: 'rust', name: 'Rust' },
  { id: 'php', name: 'PHP' },
  { id: 'ruby', name: 'Ruby' },
  { id: 'swift', name: 'Swift' },
  { id: 'r', name: 'R' },
  { id: 'lua', name: 'Lua' },
  { id: 'yaml', name: 'YAML' },
  { id: 'markdown', name: 'Markdown' },
  { id: 'diff', name: 'Diff' },
  { id: 'plaintext', name: 'Plain text' },
]
const NAME = new Map(LANGUAGES.map((l) => [l.id, l.name]))
// Plain text and Diff only when chosen; everything else can be guessed.
const AUTO = LANGUAGES.map((l) => l.id).filter((id) => id !== 'plaintext' && id !== 'diff')

const base = createLowlight(common)
// Names people type after ``` that lowlight knows by another name.
base.registerAlias({ javascript: ['js', 'jsx', 'mjs'], typescript: ['ts', 'tsx'], xml: ['html', 'svg'], bash: ['sh', 'zsh'], python: ['py'] })

/** lowlight, with Auto guessing only among everyday languages. */
const lowlight: typeof base = {
  ...base,
  highlightAuto: (value, options) => base.highlightAuto(value, { subset: AUTO, ...options }),
}

function guess(code: string) {
  if (code.trim().length < 3) return null
  const lang = base.highlightAuto(code, { subset: AUTO }).data?.language
  return lang ?? null
}

function CodeBlockView({ node, updateAttributes }: ReactNodeViewProps) {
  const lang = (node.attrs.language as string | null) || null
  const text = node.textContent
  const auto = useMemo(() => (lang ? null : guess(text)), [lang, text])
  const known = lang ? NAME.has(lang) || !!base.registered(lang) : true
  return (
    <NodeViewWrapper className="code-wrap">
      <select
        className="code-lang"
        contentEditable={false}
        aria-label="Code language"
        title="Code language"
        value={lang ?? ''}
        onChange={(e) => updateAttributes({ language: e.target.value || null })}
      >
        <option value="">{auto ? `Auto: ${NAME.get(auto) ?? auto}` : 'Auto'}</option>
        {lang && !NAME.has(lang) && <option value={lang}>{known ? lang : `${lang} (not known)`}</option>}
        {LANGUAGES.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      <pre spellCheck={false}>
        <NodeViewContent<'code'> as="code" className={lang ? `language-${lang}` : undefined} />
      </pre>
    </NodeViewWrapper>
  )
}

export const CodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView)
  },
}).configure({ lowlight })
