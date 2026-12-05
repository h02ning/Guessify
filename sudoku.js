/*
 * Sudoku engine: puzzle generation, uniqueness checking and difficulty grading.
 * Works in the page and inside a Web Worker (no DOM access).
 *
 * Grids are arrays of 81 numbers, row by row; 0 means empty.
 * Candidate sets are 9-bit masks: bit (d - 1) set means digit d is possible.
 */
'use strict';

const Sudoku = (() => {
  const ALL = 0x1ff;
  const bit = (d) => 1 << (d - 1);

  // --- Board geometry --------------------------------------------------------
  const ROW = new Array(81);
  const COL = new Array(81);
  const BOX = new Array(81);
  for (let i = 0; i < 81; i++) {
    ROW[i] = Math.floor(i / 9);
    COL[i] = i % 9;
    BOX[i] = Math.floor(ROW[i] / 3) * 3 + Math.floor(COL[i] / 3);
  }

  // UNITS[0..8] = rows, [9..17] = columns, [18..26] = boxes.
  const UNITS = [];
  for (let u = 0; u < 27; u++) UNITS.push([]);
  for (let i = 0; i < 81; i++) {
    UNITS[ROW[i]].push(i);
    UNITS[9 + COL[i]].push(i);
    UNITS[18 + BOX[i]].push(i);
  }

  const PEERS = [];
  for (let i = 0; i < 81; i++) {
    const s = new Set([...UNITS[ROW[i]], ...UNITS[9 + COL[i]], ...UNITS[18 + BOX[i]]]);
    s.delete(i);
    PEERS.push([...s]);
  }

  const POP = new Array(512);
  for (let m = 0; m < 512; m++) {
    let c = 0;
    for (let x = m; x; x &= x - 1) c++;
    POP[m] = c;
  }

  const digitsOf = (m) => {
    const out = [];
    for (let d = 1; d <= 9; d++) if (m & bit(d)) out.push(d);
    return out;
  };

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // --- Backtracking solver ----------------------------------------------------
  /**
   * Counts solutions of `grid`, stopping once `limit` is reached.
   * If `out` is given, the first solution found is written into it.
   * With `randomize`, digits are tried in random order (used to make full grids).
   */
  function search(grid, limit, randomize, out) {
    const g = grid.slice();
    const rows = new Array(9).fill(0);
    const cols = new Array(9).fill(0);
    const boxes = new Array(9).fill(0);
    for (let i = 0; i < 81; i++) {
      const v = g[i];
      if (!v) continue;
      const b = bit(v);
      if ((rows[ROW[i]] | cols[COL[i]] | boxes[BOX[i]]) & b) return 0; // invalid grid
      rows[ROW[i]] |= b;
      cols[COL[i]] |= b;
      boxes[BOX[i]] |= b;
    }

    let count = 0;
    function rec() {
      // Pick the empty cell with the fewest candidates.
      let best = -1;
      let bestMask = 0;
      let bestCount = 10;
      for (let i = 0; i < 81; i++) {
        if (g[i]) continue;
        const m = ALL & ~(rows[ROW[i]] | cols[COL[i]] | boxes[BOX[i]]);
        const n = POP[m];
        if (n < bestCount) {
          best = i;
          bestMask = m;
          bestCount = n;
          if (n <= 1) break;
        }
      }
      if (best < 0) {
        count++;
        if (out && count === 1) for (let i = 0; i < 81; i++) out[i] = g[i];
        return count >= limit;
      }
      if (bestCount === 0) return false;

      const r = ROW[best];
      const c = COL[best];
      const x = BOX[best];
      const ds = digitsOf(bestMask);
      if (randomize) shuffle(ds);
      for (const d of ds) {
        const b = bit(d);
        g[best] = d;
        rows[r] |= b;
        cols[c] |= b;
        boxes[x] |= b;
        const stop = rec();
        g[best] = 0;
        rows[r] &= ~b;
        cols[c] &= ~b;
        boxes[x] &= ~b;
        if (stop) return true;
      }
      return false;
    }
    rec();
    return count;
  }

  const countSolutions = (grid, limit = 2) => search(grid, limit, false);

  function solve(grid) {
    const out = new Array(81).fill(0);
    return search(grid, 1, false, out) === 1 ? out : null;
  }

  function randomFullGrid() {
    const out = new Array(81).fill(0);
    search(out, 1, true, out);
    return out;
  }

  // --- Human-style grader -------------------------------------------------------
  /**
   * Solves the puzzle with human techniques and returns the hardest tier needed:
   *   1 = singles only (naked and hidden singles)
   *   2 = locked candidates (pointing / claiming)
   *   3 = naked pairs/triples, hidden pairs, X-wing
   *   4 = needs something harder than the above (chains, guessing...)
   */
  function grade(puzzle) {
    const g = puzzle.slice();
    const cand = new Array(81).fill(0);
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      let m = ALL;
      for (const p of PEERS[i]) if (g[p]) m &= ~bit(g[p]);
      cand[i] = m;
    }

    const place = (i, d) => {
      g[i] = d;
      cand[i] = 0;
      const b = bit(d);
      for (const p of PEERS[i]) cand[p] &= ~b;
    };

    // Removes digit mask `m` from cell i; returns true if something changed.
    const eliminate = (i, m) => {
      if (g[i] || !(cand[i] & m)) return false;
      cand[i] &= ~m;
      return true;
    };

    function nakedSingle() {
      let found = false;
      for (let i = 0; i < 81; i++) {
        if (!g[i] && POP[cand[i]] === 1) {
          place(i, digitsOf(cand[i])[0]);
          found = true;
        }
      }
      return found;
    }

    function hiddenSingle() {
      for (const unit of UNITS) {
        for (let d = 1; d <= 9; d++) {
          const b = bit(d);
          let spot = -1;
          let n = 0;
          for (const i of unit) {
            if (cand[i] & b) {
              spot = i;
              n++;
            }
          }
          if (n === 1) {
            place(spot, d);
            return true;
          }
        }
      }
      return false;
    }

    function lockedCandidates() {
      let changed = false;
      // Pointing: a digit inside a box confined to one row/column.
      for (let bx = 0; bx < 9; bx++) {
        const box = UNITS[18 + bx];
        for (let d = 1; d <= 9; d++) {
          const b = bit(d);
          const cells = box.filter((i) => cand[i] & b);
          if (cells.length < 2) continue;
          const lines = [];
          if (cells.every((i) => ROW[i] === ROW[cells[0]])) lines.push(UNITS[ROW[cells[0]]]);
          if (cells.every((i) => COL[i] === COL[cells[0]])) lines.push(UNITS[9 + COL[cells[0]]]);
          for (const line of lines) {
            for (const i of line) if (BOX[i] !== bx && eliminate(i, b)) changed = true;
          }
        }
      }
      if (changed) return true;
      // Claiming: a digit inside a row/column confined to one box.
      for (let u = 0; u < 18; u++) {
        const line = UNITS[u];
        for (let d = 1; d <= 9; d++) {
          const b = bit(d);
          const cells = line.filter((i) => cand[i] & b);
          if (cells.length < 2) continue;
          const bx = BOX[cells[0]];
          if (!cells.every((i) => BOX[i] === bx)) continue;
          for (const i of UNITS[18 + bx]) if (!line.includes(i) && eliminate(i, b)) changed = true;
        }
      }
      return changed;
    }

    function combos(arr, k, start = 0, acc = [], out = []) {
      if (acc.length === k) {
        out.push(acc.slice());
        return out;
      }
      for (let i = start; i < arr.length; i++) {
        acc.push(arr[i]);
        combos(arr, k, i + 1, acc, out);
        acc.pop();
      }
      return out;
    }

    function subsets() {
      let changed = false;
      for (const unit of UNITS) {
        const empty = unit.filter((i) => !g[i]);
        // Naked pairs and triples.
        for (const k of [2, 3]) {
          if (empty.length <= k) continue;
          for (const set of combos(empty, k)) {
            let m = 0;
            for (const i of set) m |= cand[i];
            if (POP[m] !== k) continue;
            for (const i of empty) if (!set.includes(i) && eliminate(i, m)) changed = true;
          }
        }
        // Hidden pairs.
        const where = {};
        for (let d = 1; d <= 9; d++) where[d] = empty.filter((i) => cand[i] & bit(d));
        for (let d1 = 1; d1 <= 9; d1++) {
          if (where[d1].length !== 2) continue;
          for (let d2 = d1 + 1; d2 <= 9; d2++) {
            const w = where[d2];
            if (w.length === 2 && w[0] === where[d1][0] && w[1] === where[d1][1]) {
              const keep = bit(d1) | bit(d2);
              for (const i of w) if (eliminate(i, ALL & ~keep)) changed = true;
            }
          }
        }
        if (changed) return true;
      }
      return changed;
    }

    function xWing() {
      let changed = false;
      for (let d = 1; d <= 9; d++) {
        const b = bit(d);
        for (const [base, cross, posOf] of [
          [0, 9, (i) => COL[i]], // rows as base, eliminate in columns
          [9, 0, (i) => ROW[i]], // columns as base, eliminate in rows
        ]) {
          const pairs = [];
          for (let u = 0; u < 9; u++) {
            const cells = UNITS[base + u].filter((i) => cand[i] & b);
            if (cells.length === 2) pairs.push({ u, a: posOf(cells[0]), c: posOf(cells[1]) });
          }
          for (let x = 0; x < pairs.length; x++) {
            for (let y = x + 1; y < pairs.length; y++) {
              const p = pairs[x];
              const q = pairs[y];
              if (p.a !== q.a || p.c !== q.c) continue;
              for (const line of [UNITS[cross + p.a], UNITS[cross + p.c]]) {
                for (const i of line) {
                  const u = base === 0 ? ROW[i] : COL[i];
                  if (u !== p.u && u !== q.u && eliminate(i, b)) changed = true;
                }
              }
            }
          }
        }
      }
      return changed;
    }

    let tier = 1;
    for (;;) {
      if (!g.includes(0)) return tier;
      if (nakedSingle() || hiddenSingle()) continue;
      if (lockedCandidates()) {
        tier = Math.max(tier, 2);
        continue;
      }
      if (subsets() || xWing()) {
        tier = Math.max(tier, 3);
        continue;
      }
      return 4;
    }
  }

  // --- Generation ---------------------------------------------------------------
  /** Removes clues in symmetric pairs while the solution stays unique. */
  function carve(solution, minClues) {
    const p = solution.slice();
    let clues = 81;
    const order = shuffle([...Array(41).keys()]); // cell i pairs with 80 - i
    for (const i of order) {
      const j = 80 - i;
      const n = i === j ? 1 : 2;
      if (clues - n < minClues) continue;
      const a = p[i];
      const b = p[j];
      p[i] = 0;
      p[j] = 0;
      if (countSolutions(p, 2) === 1) clues -= n;
      else {
        p[i] = a;
        p[j] = b;
      }
    }
    return p;
  }

  const LEVELS = {
    easy: { clues: 40, target: 1, accept: (t) => t === 1, timeMs: 1500 },
    medium: { clues: 31, target: 1.5, accept: (t) => t <= 2, timeMs: 2000 },
    hard: { clues: 25, target: 2.5, accept: (t) => t === 2 || t === 3, timeMs: 3000 },
    veryhard: { clues: 17, target: 4, accept: (t) => t === 4, timeMs: 5000 },
  };

  /**
   * Makes a puzzle for 'easy' | 'medium' | 'hard' | 'veryhard'.
   * Returns { puzzle, solution, tier, clues }.
   */
  function generate(level) {
    const cfg = LEVELS[level] || LEVELS.easy;
    const deadline = Date.now() + cfg.timeMs;
    let best = null;
    let bestScore = -Infinity;
    do {
      const solution = randomFullGrid();
      const puzzle = carve(solution, cfg.clues);
      const tier = grade(puzzle);
      const result = { puzzle, solution, tier, clues: puzzle.filter(Boolean).length };
      if (cfg.accept(tier)) return result;
      const score = -Math.abs(tier - cfg.target);
      if (score > bestScore) {
        best = result;
        bestScore = score;
      }
    } while (Date.now() < deadline);
    return best;
  }

  return { generate, grade, solve, countSolutions, PEERS, ROW, COL, BOX };
})();

if (typeof self !== 'undefined') self.Sudoku = Sudoku;
