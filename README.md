# NoteDown

A personal notes app that runs in the browser. Pages in notebooks and sections, a block editor, handwriting and drawing on the page, sticky notes, speech to text, quick notes in a board, split view, search, and themes with photo backgrounds.

Live: https://trynotedown.vercel.app

![A NoteDown page with headings, a numbered list, a callout, a table and a Python code block, on the Space theme](docs/screenshots/editor.jpg)

## Screenshots

| | |
| --- | --- |
| ![Home, with recent pages as cards and the notebooks below](docs/screenshots/home.jpg) | ![A page on dotted paper with a hand-drawn circle and arrow and two sticky notes](docs/screenshots/handwriting-and-stickies.jpg) |
| **Home.** Recent pages and your notebooks. | **Handwriting and sticky notes.** Draw anywhere on a page and stick notes beside the text. |
| ![Two pages open side by side](docs/screenshots/split-view.jpg) | ![The quick notes board, with coloured notes, checklists, labels and pins](docs/screenshots/quick-notes.jpg) |
| **Split view.** Two pages side by side, each with its own toolbar and zoom. | **Quick notes.** A board of short notes and checklists, with colours, labels and pins. |
| ![Search results for "stat" across pages and quick notes](docs/screenshots/search.jpg) | ![Settings, showing the theme, backdrop and page font choices](docs/screenshots/themes.jpg) |
| **Search.** ⌘K finds pages and quick notes by title or text. | **Themes.** Photo backdrops or plain themes, and a choice of page fonts. |

## Where your notes are kept

**Signed in, your notes are stored in [Supabase](https://supabase.com)**, a hosted Postgres database, and brought to every device you sign in on. Sign up or sign in with an email and password or with Google. Each person can read and write only their own notes, and the latest edit of a page wins when two devices change it.

Every device also keeps its own copy in the browser. That is why pages open at once and you can carry on writing when the connection drops; changes are sent when it is back.

**Without an account, your notes stay in that browser only.** Clearing the browser's data for the site removes them, so sign in or use **Settings → Backup → Export** to keep them safe.

Sync needs a Supabase project. The live site has one; to connect your own copy, see [docs/sync-setup.md](docs/sync-setup.md). A copy without one keeps notes in the browser and hides the sign-in buttons.

## What else leaves your device

Speech to text uses the browser's own speech recognition, and Chrome and Edge send the audio to their speech service while the microphone is on. Nothing is sent unless you press the microphone button.

Link previews: when you press **Show preview** on a link, that link's address is sent to the site's own server, which reads the linked page's title, description and picture address. The server keeps nothing. The card then loads its picture from the linked site each time the page is shown.

A page's **More** menu saves it as a PDF or a Word document, and **New → Import Word file** turns a .docx file into a page. Both happen in your browser: the files are not uploaded anywhere.

Copies hosted on Vercel, including the live site, count visits with Vercel Web Analytics. It records which kind of screen was opened, such as Home or a page, but not which page or anything in it. Copies run anywhere else count nothing.

## Run it locally

You need Node.js 20 or newer.

```sh
npm install
npm run dev      # opens on http://localhost:5173
```

Other commands:

```sh
npm run build    # type-check and build into dist/
npm run preview  # serve the built site
npm run lint     # oxlint
```

## What's inside

- **Vite + React 19 + TypeScript**
- **TipTap 3** (ProseMirror) for the editor: `src/editor/`
- **Supabase** for accounts and for storing signed-in people's notes: `src/sync/`, with the tables and access rules in `supabase/schema.sql`
- **Dexie** for the copy kept in the browser: `src/db.ts`
- **zustand** for UI state and hash routing: `src/store.ts`
- Styles in one stylesheet, `src/index.css`. Colours and fonts are CSS variables, set per theme at the top.
- Theme list and background photos: `src/themes.ts`, images in `public/backdrops/`

| Folder | What's there |
| --- | --- |
| `src/components/` | App shell, sidebar, home, quick notes board, settings, search |
| `src/editor/` | Editor, toolbar, slash menu, ink, stickies, images, code blocks, find and replace |
| `src/sync/` | Sign-in and sync with Supabase |
| `src/db.ts` | The browser's copy: tables and helpers |
| `src/backup.ts` | Export and import |
| `src/share.ts`, `src/word/` | PDF and Word export, Word import |

## Contributing

Pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Code: [MIT](LICENSE). Background photos keep their own licences; credits are listed with each photo in `src/themes.ts`.
