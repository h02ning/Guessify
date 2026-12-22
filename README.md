# Sudoku (offline web app)

A Sudoku game you can install on your phone and play without internet.

## Features

- **4 levels:** Easy, Medium, Hard and Very hard. Every puzzle is new, has exactly one
  solution, and is graded by the solving techniques it needs:
  - Easy / Medium: singles only (Medium has fewer clues)
  - Hard: needs pointing/claiming, pairs/triples or X-wing
  - Very hard: needs techniques harder than those
- **Number bar** right below the grid, showing how many of each digit are still left
- **Pencil mode** for notes. Placing a number removes that digit from the notes in its row, column and box
- **Highlight:** only the selected cell is marked
- **Hint** explains the easiest next step (singles, pointing/claiming, pairs/triples, X-wing) and shades the
  cells involved. You can then apply it: it fills in the number, or updates your notes if the step only
  rules digits out. Wrong numbers are pointed out first. If no technique applies, it offers to reveal a number
- **Undo** and **Erase**
- **Double-tap any cell** to turn pencil mode on or off
- **Timer:** tap it to pause. It also pauses while the app is in the background
- **OLED-friendly dark theme** (default): true black background, so unused pixels stay off.
  The moon/sun button switches between OLED dark, light, and following your phone's setting
- Keyboard on desktop: `1`–`9`, arrows, `Backspace`, `P` pencil, `H` hint, `Ctrl+Z` undo, `Space` pause

## Deploy on Vercel

The repository includes a `vercel.json`. It stops browsers caching the service worker, so updates
reach installed copies, and serves the manifest with the right content type.

1. On vercel.com: **Add New… → Project**, then import this GitHub repository.
2. Set **Framework Preset** to **Other**, leave the build command empty, and click **Deploy**.

You get an `https://<project>.vercel.app` address. Every push to `main` redeploys.

## Install on your phone

1. Open your Vercel URL on your phone:
   - **iPhone (Safari):** Share → *Add to Home Screen*
   - **Android (Chrome):** menu ⋮ → *Install app* (or *Add to Home screen*)
2. Open it from the home screen. It works in airplane mode.

## Run locally (computer)

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `style.css`, `app.js` | UI and game logic |
| `sudoku.js` | Puzzle generator, solver, difficulty grader and hint finder |
| `sw.js` | Service worker that caches everything for offline use |
| `manifest.webmanifest`, `icons/` | Install metadata and icons |

When you change any file, bump `CACHE` in `sw.js` (for example `sudoku-v2`) so installed copies update.
