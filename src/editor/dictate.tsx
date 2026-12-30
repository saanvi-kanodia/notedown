import type { Editor } from '@tiptap/core'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { Mic, Square } from 'lucide-react'
import { create } from 'zustand'
import { useUI } from '../store'

// Speech to text uses the browser's own speech recognition, so there is nothing to download or set up.
// Words are typed where the cursor is as each phrase is finished; the phrase still being heard shows in the bar.

const LANG_KEY = 'nd-dictate-lang'

/** '' follows the browser's language. */
export const DICTATE_LANGS: { code: string; label: string }[] = [
  { code: '', label: 'Browser language' },
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'bn-IN', label: 'Bengali' },
  { code: 'gu-IN', label: 'Gujarati' },
  { code: 'mr-IN', label: 'Marathi' },
  { code: 'ta-IN', label: 'Tamil' },
  { code: 'te-IN', label: 'Telugu' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'pt-BR', label: 'Portuguese' },
  { code: 'ar-SA', label: 'Arabic' },
  { code: 'ja-JP', label: 'Japanese' },
  { code: 'cmn-Hans-CN', label: 'Chinese (Mandarin)' },
]

interface DictateState {
  /** The page being dictated into, if any. */
  page: string | null
  /** The phrase still being heard. */
  interim: string
  lang: string
}

function savedLang(): string {
  try {
    const v = localStorage.getItem(LANG_KEY) ?? ''
    return DICTATE_LANGS.some((l) => l.code === v) ? v : ''
  } catch {
    return ''
  }
}

export const useDictate = create<DictateState>(() => ({ page: null, interim: '', lang: savedLang() }))

// The parts of the Web Speech API this file uses; TypeScript's DOM types do not include them everywhere.
interface SpeechResult {
  isFinal: boolean
  0: { transcript: string }
}
interface Recognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((e: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => Recognition

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** iPad and iPhone. An iPad says it is a Mac, so the touch screen gives it away. */
const APPLE_TOUCH = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** Apple lets only Safari listen on an iPhone or iPad. Other browsers there offer speech recognition that never starts. */
const APPLE_NOT_SAFARI = APPLE_TOUCH && /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|YaBrowser|GSA\/|Brave/.test(navigator.userAgent)
const ANDROID = /Android/.test(navigator.userAgent)
/** The keyboard's own dictation works in every iPhone browser. */
const KEYBOARD_MIC = 'Tap the microphone on your keyboard to speak instead, or open NoteDown in Safari.'

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone access is blocked. Allow the microphone for this site in your browser, then try again.',
  'service-not-allowed': APPLE_TOUCH
    ? 'Speech to text is turned off. Turn on Dictation in Settings › General › Keyboard, or tap the microphone on your keyboard.'
    : 'Speech to text is turned off in this browser.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech to text needs an internet connection.',
  'language-not-supported': 'This browser cannot listen in that language. Pick another one.',
}

let rec: Recognition | null = null
let target: Editor | null = null
let quickEnds = 0
let startedAt = 0
/** The session has ended once and been started again, without a press of the button. */
let resumed = false
// Browsers differ in how they report words. Chrome marks each phrase final as you go; Safari can hold a whole
// session as one unfinished phrase, and some browsers send a final phrase again, or again with more words on it.
/** The final phrases already typed in this session, by their place in the results. */
let typed: string[] = []
/** Words heard but not yet marked final. They are typed when the session ends, so none are lost. */
let pending = ''

function say(text: string) {
  useUI.getState().showToast({ text })
}

// Punctuation you can say out loud, in English. Longer names come first so "semicolon" is not read as "colon".
const SPOKEN: [RegExp, string][] = [
  [/\s*\bnew paragraph\b[.,]?\s*/gi, '\n'],
  [/\s*\b(?:new line|next line)\b[.,]?\s*/gi, '\n'],
  [/\s*\b(?:full[ -]?stop|period)\b/gi, '.'],
  [/\s*\bquestion[ -]?mark\b/gi, '?'],
  [/\s*\bexclamation[ -]?(?:mark|point)\b/gi, '!'],
  [/\s*\bsemi[ -]?colon\b/gi, ';'],
  [/\s*\bcolon\b/gi, ':'],
  [/\s*\bcomma\b/gi, ','],
]
const QUESTION = /^(?:who|whom|whose|what|when|where|why|how|which|is|are|am|was|were|do|does|did|can|could|would|should|will|shall|may|have|has)\b/i
const ENDS = /[.!?।。:;,…]["')\]]?$/
/** How long a pause ends a sentence. */
const SENTENCE_PAUSE = 2000

function language(): string {
  return (useDictate.getState().lang || navigator.language || 'en-US').toLowerCase()
}

/** The mark that ends a sentence in the language being heard. */
function closingMark(phrase: string): string {
  const lang = language()
  if (lang.startsWith('en')) return QUESTION.test(phrase.trim()) ? '?' : '.'
  if (lang.startsWith('hi') || lang.startsWith('bn')) return '।'
  if (lang.startsWith('ja') || lang.startsWith('cmn') || lang.startsWith('zh')) return '。'
  return '.'
}

/** Types one run of words at the cursor, with the spacing and capital a typist would give it. */
function typeWords(editor: Editor, words: string) {
  let text = words.trim()
  if (!text) return
  const { state, view } = editor
  let tr = state.tr
  // With an image or another whole block selected, type after it instead of over it.
  if (state.selection instanceof NodeSelection) tr = tr.setSelection(TextSelection.near(state.selection.$to))
  const $from = tr.selection.$from
  const before = $from.parent.isTextblock ? $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc') : ''
  const inCode = $from.parent.type.spec.code
  if (!inCode) {
    if (!before.trim() || /[.!?।。]\s*$/.test(before)) text = text.charAt(0).toLocaleUpperCase() + text.slice(1)
    // A capital after each sentence end inside the phrase too.
    text = text.replace(/([.!?]\s+)(\p{Ll})/gu, (_m, gap: string, ch: string) => gap + ch.toLocaleUpperCase())
  }
  if (before && !/\s$/.test(before) && !/^[,.;:!?।。)\]]/.test(text)) text = ' ' + text
  view.dispatch(tr.insertText(text).scrollIntoView())
}

let sentenceTimer: number | undefined
let sentence: { editor: Editor; pos: number; phrase: string } | null = null
/** Where the last pause put a closing mark. */
let autoMark: { editor: Editor; pos: number } | null = null

/** Ends the sentence just dictated, if the cursor is still at its end and it has no closing mark yet. */
function closeSentence() {
  window.clearTimeout(sentenceTimer)
  const s = sentence
  sentence = null
  if (!s || s.editor.isDestroyed || !s.editor.isEditable) return
  const { selection } = s.editor.state
  if (!selection.empty || selection.from !== s.pos) return
  const $from = selection.$from
  const block = $from.parent
  if (!block.isTextblock || block.type.spec.code || block.type.name === 'heading') return
  const before = block.textBetween(0, $from.parentOffset, undefined, '\ufffc')
  if (!before.trim() || ENDS.test(before.trimEnd())) return
  s.editor.view.dispatch(s.editor.state.tr.insertText(closingMark(s.phrase)))
  autoMark = { editor: s.editor, pos: s.pos }
}

/** Still talking: the pause is counted from the last word heard. */
function holdSentence() {
  window.clearTimeout(sentenceTimer)
  if (sentence) sentenceTimer = window.setTimeout(closeSentence, SENTENCE_PAUSE)
}

/** Types a finished phrase at the cursor: spoken punctuation becomes marks, and a pause ends the sentence. */
function typePhrase(editor: Editor, raw: string) {
  let text = raw.replace(/\s+/g, ' ').trim()
  if (!text || editor.isDestroyed || !editor.isEditable) return
  window.clearTimeout(sentenceTimer)
  sentence = null
  // The names are English; they are left alone in languages where they are ordinary words.
  if (!/^(?:es|fr|de|pt)/.test(language())) for (const [said, mark] of SPOKEN) text = text.replace(said, mark)
  // Some recognisers write the marks themselves, with a space in front.
  text = text.replace(/ +([,.;:!?])/g, '$1').replace(/([,.;:!?])\1+/g, '$1')
  // A mark said after the pause replaces the one the pause put in.
  const { selection } = editor.state
  if (autoMark && /^[,.;:!?]/.test(text) && autoMark.editor === editor && selection.empty && selection.from === autoMark.pos + 1) {
    editor.view.dispatch(editor.state.tr.delete(autoMark.pos, autoMark.pos + 1))
  }
  autoMark = null
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    if (i > 0) {
      if (editor.state.selection.$from.parent.type.spec.code) editor.view.dispatch(editor.state.tr.insertText('\n'))
      else editor.commands.splitBlock()
    }
    typeWords(editor, line)
  })
  const last = lines[lines.length - 1].trim()
  if (!last) return
  // The words after the last sentence end decide between a full stop and a question mark.
  sentence = { editor, pos: editor.state.selection.from, phrase: last.split(/[.!?]\s+/).pop() ?? last }
  sentenceTimer = window.setTimeout(closeSentence, SENTENCE_PAUSE)
}

/** Types the words heard but never marked final. */
function flush(editor: Editor) {
  const words = pending
  pending = ''
  if (words) typePhrase(editor, words)
}

function listen(editor: Editor, pageId: string) {
  const Ctor = recognitionCtor()
  if (!Ctor) return
  const r = new Ctor()
  rec = r
  target = editor
  // Android repeats earlier words as new phrases in one long session, so there it hears one phrase at a time and carries on.
  r.continuous = !ANDROID
  r.interimResults = true
  const lang = useDictate.getState().lang || navigator.language || 'en-US'
  // Safari does not know Chrome's name for Mandarin; both know this one.
  r.lang = lang.startsWith('cmn') ? 'zh-CN' : lang
  r.onresult = (e) => {
    if (rec !== r) return
    let interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i]
      const heard = res[0].transcript
      if (!res.isFinal) {
        interim += heard
        continue
      }
      // Type a final phrase once, and only the new words if it comes back longer.
      const was = typed[i]
      if (was === undefined) typePhrase(editor, heard)
      else if (heard !== was && heard.startsWith(was)) typePhrase(editor, heard.slice(was.length))
      typed[i] = heard
    }
    pending = interim.trim()
    // Still talking, so the sentence is not over yet.
    if (interim.trim()) holdSentence()
    useDictate.setState({ interim: interim.trim() })
  }
  r.onerror = (e) => {
    if (rec !== r) return
    // Silence and our own restarts are not failures.
    if (e.error === 'no-speech' || e.error === 'aborted') return
    // Some browsers let the microphone start only on a press, so they refuse to carry on after a pause.
    if (e.error === 'not-allowed' && resumed) say('Speech to text paused. Press the microphone to carry on.')
    else say(ERRORS[e.error] ?? 'Speech to text stopped unexpectedly.')
    stopDictation()
  }
  r.onend = () => {
    if (rec !== r) return
    const heard = typed.length > 0 || !!pending
    flush(editor)
    // The browser ends a session after a pause; carry on listening until told to stop.
    quickEnds = !heard && Date.now() - startedAt < 1000 ? quickEnds + 1 : 0
    if (quickEnds >= 3 || editor.isDestroyed) {
      if (quickEnds >= 3) say('Speech to text could not keep listening.')
      stopDictation()
      return
    }
    useDictate.setState({ interim: '' })
    resumed = true
    begin(r)
  }
  useDictate.setState({ page: pageId, interim: '' })
  resumed = false
  begin(r)
}

function begin(r: Recognition, again = true) {
  startedAt = Date.now()
  typed = []
  pending = ''
  try {
    r.start()
  } catch {
    // Safari can still be closing the last session when asked to start the next; give it a moment, once.
    if (again && resumed) {
      window.setTimeout(() => rec === r && begin(r, false), 300)
      return
    }
    say('Speech to text could not start.')
    stopDictation()
  }
}

const onDestroy = () => stopDictation()

export function stopDictation() {
  // Words still being heard when you press Stop are kept.
  if (target) flush(target)
  pending = ''
  closeSentence()
  const r = rec
  rec = null
  quickEnds = 0
  target?.off('destroy', onDestroy)
  target = null
  if (r) {
    r.onresult = r.onerror = r.onend = null
    try {
      r.stop()
    } catch {
      // Already stopped.
    }
  }
  if (useDictate.getState().page) useDictate.setState({ page: null, interim: '' })
}

export function startDictation(editor: Editor, pageId: string) {
  if (APPLE_NOT_SAFARI || !recognitionCtor()) {
    // Opens the keyboard, where the other microphone is.
    if (APPLE_TOUCH) editor.commands.focus()
    say(APPLE_TOUCH ? KEYBOARD_MIC : 'Speech to text is not available in this browser. Try Chrome, Edge or Safari.')
    return
  }
  stopDictation()
  quickEnds = 0
  editor.on('destroy', onDestroy)
  if (!editor.isFocused) editor.commands.focus()
  listen(editor, pageId)
}

export function toggleDictation(editor: Editor, pageId: string) {
  if (useDictate.getState().page === pageId) stopDictation()
  else startDictation(editor, pageId)
}

function setLang(code: string) {
  try {
    localStorage.setItem(LANG_KEY, code)
  } catch {
    // Private windows may refuse; the choice still holds until the tab closes.
  }
  useDictate.setState({ lang: code })
  // A session listens in one language, so start a new one.
  const editor = target
  const page = useDictate.getState().page
  if (editor && page) {
    stopDictation()
    quickEnds = 0
    editor.on('destroy', onDestroy)
    listen(editor, page)
  }
}

/** The round microphone button that floats at the bottom right of a page. */
export function DictateButton({ editor, pageId }: { editor: Editor; pageId: string }) {
  const on = useDictate((s) => s.page === pageId)
  return (
    <button
      className={`dictate-fab${on ? ' on' : ''}`}
      aria-label="Speech to text"
      aria-pressed={on}
      title={on ? 'Stop listening' : 'Speech to text'}
      // Keep the cursor where it is in the page.
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => toggleDictation(editor, pageId)}
    >
      {on ? <Square size={18} aria-hidden fill="currentColor" /> : <Mic size={22} aria-hidden />}
    </button>
  )
}

/** Shown under the toolbar while a page is being dictated into. */
export function DictateBar({ pageId }: { pageId: string }) {
  const on = useDictate((s) => s.page === pageId)
  const interim = useDictate((s) => s.interim)
  const lang = useDictate((s) => s.lang)
  if (!on) return null
  return (
    <div className="find-wrap">
      <div className="dictate-bar" role="group" aria-label="Speech to text">
        <Mic className="dictate-mic" size={16} aria-hidden />
        <span className={`dictate-heard${interim ? '' : ' idle'}`} aria-live="off">
          <bdi>{interim || 'Listening. Start speaking.'}</bdi>
        </span>
        <select className="dictate-lang" aria-label="Language to listen for" value={lang} onChange={(e) => setLang(e.target.value)}>
          {DICTATE_LANGS.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
        <button className="tb find-act" onClick={stopDictation}>
          Stop
        </button>
      </div>
    </div>
  )
}
