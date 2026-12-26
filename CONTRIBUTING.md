# Contributing to NoteDown

Thanks for helping. Here is how to send a change.

## Making a change

1. Fork the repository and clone your fork.
2. Make a branch: `git checkout -b short-description`.
3. `npm install`, then `npm run dev` and make your change.
4. Before you push, check that it builds: `npm run build` (this also type-checks).
5. Push the branch to your fork and open a pull request against `main`. Say what you changed and why; add a screenshot for anything you can see.

Small, focused pull requests are easier to review than large ones. For a bigger idea, open an issue first so we can agree on the shape.

## How things are done here

- **Colours and fonts go through CSS variables** declared per theme in `src/index.css`. Don't write a colour or font name straight into a rule.
- **Check every theme.** Forest, Space, Mountain, Ocean and White all need to look right, and so does a phone-width window.
- **Keyboard and focus.** Every button needs a visible `:focus-visible` style and an `aria-label` if it has no text.
- **Motion.** Animate only `transform` and `opacity`, never `transition: all`, and give every animation a `prefers-reduced-motion` fallback.
- **Notes are the user's.** Changes to the database in `src/db.ts` need a new Dexie version so existing notes upgrade, and new tables belong in the backup in `src/backup.ts`.
- **Writing in the interface** is short, plain and sentence case.

## Reporting a bug

Open an issue with what you did, what you expected, what happened, your browser, and the theme you were on.
