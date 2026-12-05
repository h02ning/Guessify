# Sudoku (offline web app)

A Sudoku game you can install on your phone and play without internet.

## Features

- **4 levels:** Easy, Medium, Hard and Very hard. Every puzzle is new, has exactly one
  solution, and is graded by the solving techniques it needs:
  - Easy / Medium: singles only (Medium has fewer clues)
  - Hard: needs pointing/claiming, pairs/triples or X-wing
  - Very hard: needs techniques harder than those
- **Number bar** at the bottom, showing how many of each digit are still left
- **Pencil mode** for notes. Placing a number removes that digit from the notes in its row, column and box
- **Highlights:** the selected row, column and box, plus every cell (and note) with the same number
- **Undo**, **Erase** and **Hint** (fills in the selected cell, or a random one)
- **Timer:** tap it to pause. It also pauses while the app is in the background
- Light and dark mode follow your phone's setting
- Keyboard on desktop: `1`–`9`, arrows, `Backspace`, `P` pencil, `H` hint, `Ctrl+Z` undo, `Space` pause

## Deploy on Vercel

The folder includes a `vercel.json`. It stops browsers caching the service worker, so updates
reach installed copies, and serves the manifest with the right content type.

1. On vercel.com: **Add New… → Project**, then import the `Guessify` GitHub repository.
2. Set **Root Directory** to `sudoku`.
3. Set **Framework Preset** to **Other**, leave the build command empty, and click **Deploy**.
4. In **Settings → Git**, the production branch must be the branch that has the `sudoku/` folder.
   Other branches only get preview links, which are login-protected by default.

You get an `https://<project>.vercel.app` address. Every push to the production branch redeploys.

## Install on your phone

1. Open your Vercel URL on your phone:
   - **iPhone (Safari):** Share → *Add to Home Screen*
   - **Android (Chrome):** menu ⋮ → *Install app* (or *Add to Home screen*)
2. Open it from the home screen. It works in airplane mode.

## Run locally (computer)

```sh
cd sudoku
python3 -m http.server 8000
# open http://localhost:8000
```

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `style.css`, `app.js` | UI and game logic |
| `sudoku.js` | Puzzle generator, solver and difficulty grader |
| `sw.js` | Service worker that caches everything for offline use |
| `manifest.webmanifest`, `icons/` | Install metadata and icons |

When you change any file, bump `CACHE` in `sw.js` (for example `sudoku-v2`) so installed copies update.
