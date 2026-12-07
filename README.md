# Linkboard

A board-based bookmark manager. Each board holds colored categories of links in
a 2D grid, so the links you use most are one glance away. It runs entirely in
your browser and stores data in `localStorage`.

![Linkboard showing a board with Tools, Getting started, News and Reference categories](docs/screenshot.png)

The feature set comes from an [REA](https://github.com/morluto/rea) analysis of
[papaly.com](https://papaly.com/); see [docs/rea-analysis.md](docs/rea-analysis.md)
for what was observed and what was inferred. This is an independent
implementation with no Papaly code, assets or branding.

## Features

- **Boards and categories**: create, rename and delete boards; add categories
  with one of eight colors; collapse a category to its header.
- **Links**: paste a URL (with or without `https://`) to add it; edit the name,
  URL and a note; move a link to another category from its editor.
- **Drag and drop**: reorder links within a category, move them between
  categories, reorder categories, or drop a link dragged from another tab.
- **"+ N more"**: categories show six links until expanded.
- **Hot links**: the three most-opened links in a category (three or more
  opens) get a marker.
- **Search**: press `/` to search every board by name, URL, note or category;
  use arrow keys and Enter to open a result.
- **Import / export**: import a browser bookmarks file (Chrome, Firefox,
  Safari, Edge); folders become categories. Export everything as a bookmarks
  file, a full JSON backup, or a single board as JSON to share.
- **Saved logins**: keep usernames, passwords and notes next to your links,
  encrypted behind a master password (see below).
- Responsive layout and dark mode.

Favicons load from each site's own `/favicon.ico`; no third-party icon service
is contacted. Sites without one get a letter tile.

## Saved logins

Open **Logins** in the top bar, or the key on any link, to save a login. Logins
can be linked to a bookmark; linked bookmarks show a key while the vault is
unlocked.

How they are protected:

- The whole list is encrypted in the browser with AES-256-GCM. The key is
  derived from your master password with PBKDF2-SHA-256 (600,000 rounds,
  random salt) and is held only in memory, never stored or sent anywhere.
- Only the salt, IV and ciphertext are saved, in `localStorage` under
  `linkboard:vault:v1`. Site names and usernames are encrypted too.
- The vault locks after 5 idle minutes, when the page closes, or with **Lock**.
  Copied passwords are cleared from the clipboard after 30 seconds where the
  browser allows it.
- The page is served with a strict Content-Security-Policy (`vercel.json`) so
  no outside script can run on it.

Limits to know:

- There is no recovery. A forgotten master password means the logins are lost.
- Logins live in one browser on one site address. Clearing site data loses
  them, and they do not sync; use **Vault settings › Download encrypted
  backup** and keep the file somewhere safe.
- While unlocked, the passwords are readable by anything running on this page
  and by anyone at the unlocked device. A weak master password can be guessed
  by someone who gets the encrypted data, so use a long passphrase.
- The full JSON backup of boards does not include logins.

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest)
npm run typecheck
npm run build      # production build in dist/
```

Browser test (drag and drop, search, import, persistence, phone layout, page
errors):

```bash
npm run build
npx vite preview --port 4173 &
npm run test:e2e   # uses installed Chrome, or set CHROMIUM_PATH
```

## Layout

| Path | Purpose |
| --- | --- |
| `src/model.ts` | Data types, URL normalization, hot-link ranking, sample board |
| `src/store.ts` | Reducer for every board, category and link change |
| `src/storage.ts` | Validating load/save of `localStorage` and imported JSON |
| `src/bookmarks.ts` | Netscape bookmark file import and export |
| `src/search.ts` | Cross-board search ranking |
| `src/vault.ts` | Saved-logins encryption, storage and password generator |
| `src/useVault.ts` | Vault state, auto-lock, and bookmark links |
| `src/*.tsx` | React UI |
| `e2e/app.e2e.mjs` | Playwright browser test |
