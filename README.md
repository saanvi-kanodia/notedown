# NoteDown

A personal notes app that runs in the browser. Pages in notebooks and sections, a block editor, handwriting and drawing on the page, sticky notes, quick notes in a board, split view, search, and themes with photo backgrounds.

Live: https://notedown-alpha.vercel.app

## Your notes stay on your device

There is no account and no server. Everything you write is kept in your browser (IndexedDB). Each browser and each web address has its own notes; to move them, use **Settings → Backup → Export** and **Import** on the other one.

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
- **Dexie** over IndexedDB for storage: `src/db.ts`
- **zustand** for UI state and hash routing: `src/store.ts`
- Styles in one stylesheet, `src/index.css`. Colours and fonts are CSS variables, set per theme at the top.
- Theme list and background photos: `src/themes.ts`, images in `public/backdrops/`

| Folder | What's there |
| --- | --- |
| `src/components/` | App shell, sidebar, home, quick notes board, settings, search |
| `src/editor/` | Editor, toolbar, slash menu, ink, stickies, images, code blocks, find and replace |
| `src/db.ts` | Database tables and helpers |
| `src/backup.ts` | Export and import |

## Contributing

Pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Code: [MIT](LICENSE). Background photos keep their own licences; credits are listed with each photo in `src/themes.ts`.
