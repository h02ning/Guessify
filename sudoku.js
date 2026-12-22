/*
 * Sudoku engine: puzzle generation, uniqueness checking, difficulty grading and hints.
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

  // --- Human-style techniques -----------------------------------------------------
  /*
   * Each technique looks for one step and returns it, or null. A step is
   *   { tier, tech, cells, units, digits, place: [cell, digit] }  or
   *   { tier, tech, cells, units, digits, elim: [[cell, mask], ...] }
   * `cells` form the pattern and `units` (indexes into UNITS) are where it applies.
   * Tiers: 1 = singles, 2 = locked candidates, 3 = pairs/triples and X-wing.
   */
  const BOXES_FIRST = [...UNITS.keys()].map((u) => (u + 18) % 27);

  function candidatesOf(g) {
    return g.map((v, i) => {
      if (v) return 0;
      let m = ALL;
      for (const p of PEERS[i]) if (g[p]) m &= ~bit(g[p]);
      return m;
    });
  }

  /** The eliminations of mask `m` that would change something in `cells`. */
  const removals = (cand, cells, m) => cells.filter((i) => cand[i] & m).map((i) => [i, cand[i] & m]);

  function hiddenSingle(cand) {
    for (const u of BOXES_FIRST) {
      for (let d = 1; d <= 9; d++) {
        const b = bit(d);
        let spot = -1;
        let n = 0;
        for (const i of UNITS[u]) {
          if (cand[i] & b) {
            spot = i;
            n++;
          }
        }
        if (n === 1) return { tier: 1, tech: 'hiddenSingle', cells: [spot], units: [u], digits: [d], place: [spot, d] };
      }
    }
    return null;
  }

  function nakedSingle(cand) {
    const i = cand.findIndex((m) => POP[m] === 1);
    if (i < 0) return null;
    const d = digitsOf(cand[i])[0];
    return { tier: 1, tech: 'nakedSingle', cells: [i], units: [ROW[i], 9 + COL[i], 18 + BOX[i]], digits: [d], place: [i, d] };
  }

  /** Pointing (box confined to a line), then claiming (line confined to a box). */
  function lockedCandidates(cand) {
    for (const u of BOXES_FIRST) {
      for (let d = 1; d <= 9; d++) {
        const b = bit(d);
        const cells = UNITS[u].filter((i) => cand[i] & b);
        if (cells.length < 2 || cells.length > 3) continue;
        const c0 = cells[0];
        for (const v of u >= 18 ? [ROW[c0], 9 + COL[c0]] : [18 + BOX[c0]]) {
          if (!cells.every((i) => UNITS[v].includes(i))) continue;
          const elim = removals(cand, UNITS[v].filter((i) => !cells.includes(i)), b);
          if (elim.length) return { tier: 2, tech: 'locked', cells, units: [u, v], digits: [d], elim };
        }
      }
    }
    return null;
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

  function nakedSubset(cand, k) {
    for (const u of BOXES_FIRST) {
      const empty = UNITS[u].filter((i) => cand[i]);
      if (empty.length <= k) continue;
      for (const cells of combos(empty, k)) {
        let m = 0;
        for (const i of cells) m |= cand[i];
        if (POP[m] !== k) continue;
        const elim = removals(cand, empty.filter((i) => !cells.includes(i)), m);
        if (elim.length) return { tier: 3, tech: 'nakedSubset', cells, units: [u], digits: digitsOf(m), elim };
      }
    }
    return null;
  }

  function hiddenPair(cand) {
    for (const u of BOXES_FIRST) {
      const where = [];
      for (let d = 1; d <= 9; d++) where[d] = UNITS[u].filter((i) => cand[i] & bit(d));
      for (let d1 = 1; d1 <= 9; d1++) {
        if (where[d1].length !== 2) continue;
        for (let d2 = d1 + 1; d2 <= 9; d2++) {
          const cells = where[d2];
          if (cells.length !== 2 || cells[0] !== where[d1][0] || cells[1] !== where[d1][1]) continue;
          const elim = removals(cand, cells, ALL & ~(bit(d1) | bit(d2)));
          if (elim.length) return { tier: 3, tech: 'hiddenPair', cells, units: [u], digits: [d1, d2], elim };
        }
      }
    }
    return null;
  }

  function xWing(cand) {
    for (let d = 1; d <= 9; d++) {
      const b = bit(d);
      for (const base of [0, 9]) {
        const pos = base ? ROW : COL; // position along a base line = index of the crossing line
        const pairs = [];
        for (let u = base; u < base + 9; u++) {
          const cells = UNITS[u].filter((i) => cand[i] & b);
          if (cells.length === 2) pairs.push({ u, cells });
        }
        for (const [p, q] of combos(pairs, 2)) {
          if (p.cells.some((c, n) => pos[c] !== pos[q.cells[n]])) continue;
          const cells = [...p.cells, ...q.cells];
          const cross = p.cells.map((c) => 9 - base + pos[c]);
          const others = cross.flatMap((u) => UNITS[u]).filter((i) => !cells.includes(i));
          const elim = removals(cand, others, b);
          if (elim.length) return { tier: 3, tech: 'xWing', cells, units: [p.u, q.u, ...cross], digits: [d], elim };
        }
      }
    }
    return null;
  }

  /** The easiest next step for these candidates, or null when no technique applies. */
  const findStep = (cand) =>
    hiddenSingle(cand) ||
    nakedSingle(cand) ||
    lockedCandidates(cand) ||
    nakedSubset(cand, 2) ||
    hiddenPair(cand) ||
    nakedSubset(cand, 3) ||
    xWing(cand);

  const eliminate = (cand, elim) => {
    for (const [i, m] of elim) cand[i] &= ~m;
  };

  /**
   * Solves the puzzle with the techniques above and returns the hardest tier needed,
   * or 4 if it needs something harder (chains, guessing...).
   */
  function grade(puzzle) {
    const cand = candidatesOf(puzzle);
    let left = puzzle.filter((v) => !v).length;
    let tier = 1;
    while (left) {
      const step = findStep(cand);
      if (!step) return 4;
      tier = Math.max(tier, step.tier);
      if (step.place) {
        const [i, d] = step.place;
        cand[i] = 0;
        for (const p of PEERS[i]) cand[p] &= ~bit(d);
        left--;
      } else {
        eliminate(cand, step.elim);
      }
    }
    return tier;
  }

  /**
   * Finds the step to explain for a game in progress. Besides findStep's steps:
   *   { tech: 'wrong', cells: [i] }   a filled-in number is not the solution's
   *   { tech: 'reveal', place }       no technique applies, so a number is just given
   * Eliminations the player's notes already show are taken as done and skipped.
   * `cand` holds the candidates the step is based on; `viaNotes` is true when the
   * reasoning relies on those skipped eliminations. Returns null if the board is solved.
   */
  function nextHint(values, notes, solution) {
    const wrong = values.findIndex((v, i) => v && v !== solution[i]);
    if (wrong >= 0) return { tech: 'wrong', cells: [wrong], units: [], digits: [values[wrong]] };
    if (!values.includes(0)) return null;

    const plain = candidatesOf(values);
    const cand = plain.slice();
    for (;;) {
      const step = findStep(cand);
      if (!step) {
        let i = -1;
        cand.forEach((m, j) => {
          if (m && (i < 0 || POP[m] < POP[cand[i]])) i = j;
        });
        return { tech: 'reveal', cells: [i], units: [], digits: [solution[i]], place: [i, solution[i]], cand };
      }
      if (step.elim && step.elim.every(([i, m]) => notes[i] && !(notes[i] & m))) {
        eliminate(cand, step.elim);
        continue;
      }
      // Naked patterns rest on all candidates of their cells, the others on where a digit fits in a unit.
      const naked = step.tech.startsWith('naked');
      const basis = naked ? step.cells : step.units.slice(0, step.tech === 'xWing' ? 2 : 1).flatMap((u) => UNITS[u]);
      const mask = naked ? ALL : step.digits.reduce((m, d) => m | bit(d), 0);
      const viaNotes = basis.some((i) => (cand[i] ^ plain[i]) & mask);
      return { ...step, cand, viaNotes };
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

  return { generate, grade, nextHint, solve, countSolutions, UNITS, PEERS, ROW, COL, BOX };
})();

if (typeof self !== 'undefined') self.Sudoku = Sudoku;
