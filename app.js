/* Sudoku app: UI, input, notes, undo, hints and timer. */
'use strict';

(() => {
  const { UNITS, PEERS, ROW, COL, BOX } = Sudoku;
  const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard', veryhard: 'Very hard' };
  const bit = (d) => 1 << (d - 1);

  const $ = (id) => document.getElementById(id);
  const boardEl = $('board');
  const numbersEl = $('numbers');
  const timerEl = $('timer');
  const timerBtn = $('timerBtn');
  const pencilBtn = $('pencilBtn');
  const newDialog = $('newDialog');
  const winDialog = $('winDialog');

  const state = {
    level: 'easy',
    solution: [],
    given: [], // true for starting clues
    hint: [], // true for cells filled by a hint (locked)
    values: [], // current digits, 0 = empty
    notes: [], // 9-bit pencil masks
    selected: -1,
    pencil: false,
    history: [],
    paused: false,
    playing: false,
    hintsUsed: 0,
    step: null, // the hint being explained, if any
  };

  // --- Build the DOM once ------------------------------------------------------
  const cells = [];
  const lastTap = { cell: -1, time: 0 };
  for (let i = 0; i < 81; i++) {
    const el = document.createElement('div');
    el.className = 'cell';
    if (COL[i] === 2 || COL[i] === 5) el.classList.add('br');
    if (ROW[i] === 2 || ROW[i] === 5) el.classList.add('bb');
    if (COL[i] === 8) el.classList.add('c8');
    if (ROW[i] === 8) el.classList.add('r8');
    el.setAttribute('role', 'gridcell');
    const value = document.createElement('span');
    value.className = 'value';
    el.append(value);
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      // Double-tapping a cell toggles pencil mode.
      const now = Date.now();
      if (i === lastTap.cell && now - lastTap.time < 350) {
        lastTap.time = 0;
        togglePencil();
        return;
      }
      lastTap.cell = i;
      lastTap.time = now;
      select(i);
    });
    boardEl.appendChild(el);
    cells.push({ el, value, notes: null, drawn: -1 }); // the notes element is made on first use
  }

  const numBtns = [];
  for (let d = 1; d <= 9; d++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'num';
    b.innerHTML = `<b>${d}</b><small></small>`;
    b.setAttribute('aria-label', `Number ${d}`);
    b.addEventListener('click', () => input(d));
    numbersEl.appendChild(b);
    numBtns.push({ el: b, small: b.querySelector('small'), left: -1 });
  }

  // --- Rendering ------------------------------------------------------------------
  const SHADES = ['', 'h-unit', 'h-cell', 'h-elim'];
  const drawnTools = { pencil: null, undo: null };

  /** Notes exist in the DOM only while a cell has some; each digit is placed on a 3x3 grid. */
  function drawNotes(c, mask) {
    if (!mask) {
      if (c.notes) c.notes.remove();
      c.notes = null;
      return;
    }
    if (!c.notes) {
      c.notes = document.createElement('div');
      c.notes.className = 'notes';
      c.el.append(c.notes);
    }
    const spans = [];
    for (let d = 1; d <= 9; d++) {
      if (!(mask & bit(d))) continue;
      const s = document.createElement('span');
      s.textContent = d;
      s.style.gridArea = `${Math.ceil(d / 3)} / ${((d - 1) % 3) + 1}`;
      spans.push(s);
    }
    c.notes.replaceChildren(...spans);
  }

  /** Brings the page in line with `state`, touching only what differs from the last call. */
  function render() {
    const shades = hintShades(state.step);
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 81; i++) {
      const c = cells[i];
      const v = state.values[i] || 0;
      counts[v]++;
      const n = v ? 0 : state.notes[i] || 0;
      const flags =
        (state.given[i] ? 1 : 0) | (state.hint[i] ? 2 : 0) | (i === state.selected ? 4 : 0) | (shades[i] << 3);
      // Everything a cell shows, packed into one number: value, flags, notes.
      const now = v | (flags << 4) | (n << 9);
      const diff = c.drawn < 0 ? -1 : now ^ c.drawn;
      if (!diff) continue;
      c.drawn = now;
      if (diff & 0xf) c.value.textContent = v || '';
      if (diff & 0x1f0) {
        const cl = c.el.classList;
        cl.toggle('given', !!(flags & 1));
        cl.toggle('hint', !!(flags & 2));
        cl.toggle('selected', !!(flags & 4));
        for (let s = 1; s <= 3; s++) cl.toggle(SHADES[s], shades[i] === s);
      }
      if (diff >> 9) drawNotes(c, n);
    }

    for (let d = 1; d <= 9; d++) {
      const b = numBtns[d - 1];
      const left = 9 - counts[d];
      if (left === b.left) continue;
      b.left = left;
      b.small.textContent = left;
      b.el.classList.toggle('done', left <= 0);
    }

    if (drawnTools.pencil !== state.pencil) {
      drawnTools.pencil = state.pencil;
      pencilBtn.setAttribute('aria-pressed', String(state.pencil));
      $('pencilBadge').textContent = state.pencil ? 'ON' : 'OFF';
      numbersEl.classList.toggle('pencil-on', state.pencil);
    }
    const canUndo = state.history.length > 0;
    if (drawnTools.undo !== canUndo) {
      drawnTools.undo = canUndo;
      $('undoBtn').disabled = !canUndo;
    }
  }

  function flashCell(i) {
    const el = cells[i].el;
    el.classList.remove('pop');
    void el.offsetWidth; // restart the animation
    el.classList.add('pop');
  }

  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // --- Moves & history ------------------------------------------------------------------
  const locked = (i) => state.given[i] || state.hint[i];
  const snapshot = (i) => ({ i, v: state.values[i], n: state.notes[i], h: state.hint[i] });

  /** Applies a change to cells; `fn` mutates state. Records all touched cells for undo. */
  function commit(touched, fn) {
    const before = touched.map(snapshot);
    fn();
    const changed = before.filter(
      (s) => s.v !== state.values[s.i] || s.n !== state.notes[s.i] || s.h !== state.hint[s.i]
    );
    if (changed.length) state.history.push({ cells: changed, selected: state.selected });
    return changed.length > 0;
  }

  /** Places digit d at i and clears d from the notes of every peer. */
  function placeDigit(i, d, byHint = false) {
    const touched = [i, ...PEERS[i].filter((p) => state.notes[p] & bit(d))];
    return commit(touched, () => {
      state.values[i] = d;
      state.notes[i] = 0;
      state.hint[i] = byHint;
      for (const p of PEERS[i]) state.notes[p] &= ~bit(d);
    });
  }

  function input(d) {
    if (!state.playing || state.paused) return;
    closeHint();
    const i = state.selected;
    if (i < 0) {
      toast('Tap a cell first');
      return;
    }
    if (locked(i)) return;

    if (state.pencil) {
      if (state.values[i]) {
        toast('Erase the number to add notes');
        return;
      }
      commit([i], () => {
        state.notes[i] ^= bit(d);
      });
    } else if (state.values[i] === d) {
      commit([i], () => {
        state.values[i] = 0;
      });
    } else {
      placeDigit(i, d);
      flashCell(i);
    }
    render();
    checkFinished();
  }

  function erase() {
    if (!state.playing || state.paused) return;
    closeHint();
    const i = state.selected;
    if (i < 0 || locked(i)) return;
    commit([i], () => {
      state.values[i] = 0;
      state.notes[i] = 0;
    });
    render();
  }

  function undo() {
    if (!state.playing || state.paused) return;
    closeHint();
    const step = state.history.pop();
    if (!step) return;
    for (const s of step.cells) {
      state.values[s.i] = s.v;
      state.notes[s.i] = s.n;
      state.hint[s.i] = s.h;
    }
    state.selected = step.cells[0].i;
    render();
  }

  // --- Hints: explain the easiest next step, then apply it on request ------------------
  const BOX_NAMES = [
    'top-left', 'top-middle', 'top-right',
    'middle-left', 'centre', 'middle-right',
    'bottom-left', 'bottom-middle', 'bottom-right',
  ];
  const unitName = (u) =>
    u < 9 ? `row ${u + 1}` : u < 18 ? `column ${u - 8}` : `the ${BOX_NAMES[u - 18]} box`;
  const cellName = (i) => `row ${ROW[i] + 1}, column ${COL[i] + 1}`;
  const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const upper = (s) => s[0].toUpperCase() + s.slice(1);

  /** Title, explanation and button label for a step from Sudoku.nextHint. */
  function describe({ tech, cells: at, units, digits, viaNotes }) {
    const ds = list(digits);
    const d = digits[0];
    const u = units.map(unitName);
    const given = viaNotes ? 'Going by your notes, ' : '';
    const say = (s) => (given ? given + s : upper(s));
    switch (tech) {
      case 'wrong':
        return ['Wrong number', `The ${d} in ${cellName(at[0])} is not right. Erase it before going on.`, 'Erase it'];
      case 'hiddenSingle':
        return ['Hidden single', say(`in ${u[0]}, ${d} fits only in ${cellName(at[0])}.`), `Fill in ${d}`];
      case 'nakedSingle':
        return [
          'Naked single',
          viaNotes
            ? `Going by your notes, ${d} is the only digit left for ${cellName(at[0])}.`
            : `${upper(cellName(at[0]))} can only be ${d}: its row, column and box already hold every other digit.`,
          `Fill in ${d}`,
        ];
      case 'locked':
        return [
          units[0] >= 18 ? 'Pointing' : 'Claiming',
          say(`in ${u[0]}, ${d} fits only inside ${u[1]}. So ${d} can’t go anywhere else in ${u[1]}.`),
          'Update notes',
        ];
      case 'nakedSubset':
        return [
          at.length === 2 ? 'Naked pair' : 'Naked triple',
          say(`${at.length === 2 ? 'two' : 'three'} cells in ${u[0]} can only hold ${ds}. They use up those digits, so no other cell there can have them.`),
          'Update notes',
        ];
      case 'hiddenPair':
        return ['Hidden pair', say(`in ${u[0]}, ${ds} fit only in the same two cells. So those cells can’t hold anything else.`), 'Update notes'];
      case 'xWing':
        return [
          'X-wing',
          say(`in ${u[0]} and ${u[1]}, ${d} fits only in ${u[2]} and ${u[3]}. Those rows and columns share it, so no other cell in ${u[2]} or ${u[3]} can be ${d}.`),
          'Update notes',
        ];
      default:
        return [
          'No simple step',
          `This needs a harder technique than the app can explain. It can still give you the number for ${cellName(at[0])}.`,
          'Reveal number',
        ];
    }
  }

  /** Shade per cell while a hint is open: 1 = row/column/box, 2 = pattern, 3 = loses candidates. */
  function hintShades(step) {
    const shades = new Array(81).fill(0);
    if (!step) return shades;
    for (const u of step.units) for (const i of UNITS[u]) shades[i] = 1;
    if (step.elim) for (const [i] of step.elim) shades[i] = 3;
    for (const i of step.cells) shades[i] = 2;
    return shades;
  }

  let lastHintKey = ''; // reopening a hint on an unchanged board counts once
  function hint() {
    if (!state.playing || state.paused || state.step) return;
    const step = Sudoku.nextHint(state.values, state.notes, state.solution);
    if (!step) return;
    const key = `${state.values}|${state.notes}`;
    if (key !== lastHintKey) state.hintsUsed++;
    lastHintKey = key;
    state.step = step;
    if (!step.elim) state.selected = step.cells[0];

    const [title, text, action] = describe(step);
    $('hintTitle').textContent = title;
    $('hintText').textContent = text;
    $('hintApply').textContent = action;
    showHintPanel(true);
    render();
    $('hintApply').focus({ preventScroll: true });
  }

  function showHintPanel(open) {
    $('hintPanel').hidden = !open;
    boardEl.classList.toggle('hinting', open);
    numbersEl.inert = open;
    $('tools').inert = open;
  }

  /** Hides the hint and its shading. */
  function closeHint() {
    if (!state.step) return;
    state.step = null;
    showHintPanel(false);
    render();
  }

  function dismissHint() {
    closeHint();
    $('hintBtn').focus({ preventScroll: true });
  }

  function applyHint() {
    const step = state.step;
    if (!step || !state.playing || state.paused) return;
    const i = step.cells[0];
    if (step.place) {
      placeDigit(i, step.place[1], true);
      flashCell(i);
    } else if (step.elim) {
      commit(step.elim.map(([j]) => j), () => {
        // Cells without notes get their remaining candidates.
        for (const [j, m] of step.elim) state.notes[j] = (state.notes[j] || step.cand[j]) & ~m;
      });
    } else {
      commit([i], () => {
        state.values[i] = 0;
      });
    }
    dismissHint();
    checkFinished();
  }

  function select(i) {
    if (!state.playing || state.paused) return;
    closeHint();
    state.selected = i;
    render();
  }

  function moveSelection(dr, dc) {
    let i = state.selected < 0 ? 40 : state.selected;
    const r = (ROW[i] + dr + 9) % 9;
    const c = (COL[i] + dc + 9) % 9;
    select(r * 9 + c);
  }

  function checkFinished() {
    if (state.values.includes(0)) return;
    const correct = state.values.every((v, i) => v === state.solution[i]);
    if (!correct) {
      toast('Board full, but something is not right');
      return;
    }
    state.playing = false;
    syncTimer();
    state.selected = -1;
    render();
    boardEl.classList.add('solved');
    const hints = state.hintsUsed;
    $('winText').textContent =
      `${LEVEL_NAMES[state.level]} · ${formatTime(elapsedSeconds())}` +
      (hints ? ` · ${hints} hint${hints > 1 ? 's' : ''}` : ' · no hints');
    setTimeout(() => winDialog.showModal(), 700);
  }

  // --- Timer --------------------------------------------------------------------------
  const formatTime = (s) => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(sec).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };

  // Time is measured with timestamps; the timeout only refreshes the display once a
  // second, and nothing is scheduled while the clock is stopped.
  const clock = { ms: 0, startedAt: null, timeout: 0 };
  const elapsedMs = () => clock.ms + (clock.startedAt === null ? 0 : performance.now() - clock.startedAt);
  const elapsedSeconds = () => Math.floor(elapsedMs() / 1000);

  function tick() {
    timerEl.textContent = formatTime(elapsedSeconds());
    clock.timeout = setTimeout(tick, 1000 - (elapsedMs() % 1000) + 5); // just past the next second
  }

  /** Starts or stops the clock to match the state of the game and page. */
  function syncTimer() {
    const run = state.playing && !state.paused && !document.hidden && !newDialog.open;
    if (run === (clock.startedAt !== null)) return;
    if (run) {
      clock.startedAt = performance.now();
      tick();
    } else {
      clock.ms = elapsedMs();
      clock.startedAt = null;
      clearTimeout(clock.timeout);
    }
  }
  document.addEventListener('visibilitychange', syncTimer);

  function resetTimer() {
    clearTimeout(clock.timeout);
    clock.ms = 0;
    clock.startedAt = null;
    timerEl.textContent = formatTime(0);
  }

  function setPaused(p) {
    if (!state.playing) return;
    if (p) closeHint();
    state.paused = p;
    syncTimer();
    timerBtn.classList.toggle('paused', p);
    timerBtn.setAttribute('aria-label', p ? 'Resume' : 'Pause');
    $('pauseOverlay').hidden = !p;
  }

  // --- Game setup ------------------------------------------------------------------------
  function newGame(level) {
    closeHint();
    resetTimer();
    lastHintKey = '';
    const { puzzle, solution } = Sudoku.generate(level);
    Object.assign(state, {
      level,
      solution,
      given: puzzle.map((v) => v !== 0),
      hint: new Array(81).fill(false),
      values: puzzle.slice(),
      notes: new Array(81).fill(0),
      selected: -1,
      history: [],
      playing: true,
      hintsUsed: 0,
    });
    setPaused(false);
    boardEl.classList.remove('solved');
    $('levelLabel').textContent = LEVEL_NAMES[level];
    render();
  }

  function openNewDialog() {
    const canCancel = state.playing;
    $('cancelNew').hidden = !canCancel;
    $('newSub').textContent = canCancel
      ? 'Your current game will be lost'
      : 'Choose a difficulty';
    newDialog.showModal();
    syncTimer();
  }

  newDialog.addEventListener('close', () => {
    const v = newDialog.returnValue;
    newDialog.returnValue = '';
    if (LEVEL_NAMES[v]) newGame(v);
    else if (!state.playing && !state.solution.length) openNewDialog();
    syncTimer();
  });
  newDialog.addEventListener('cancel', (e) => {
    if (!state.playing) e.preventDefault(); // first launch: must pick a level
  });
  winDialog.addEventListener('close', () => {
    if (winDialog.returnValue === 'new') openNewDialog();
    winDialog.returnValue = '';
  });

  // --- Wiring --------------------------------------------------------------------------
  $('newBtn').addEventListener('click', openNewDialog);
  $('undoBtn').addEventListener('click', undo);
  $('eraseBtn').addEventListener('click', erase);
  $('hintBtn').addEventListener('click', hint);
  $('hintApply').addEventListener('click', applyHint);
  $('hintClose').addEventListener('click', dismissHint);
  function togglePencil() {
    if (!state.playing || state.paused) return;
    closeHint();
    state.pencil = !state.pencil;
    toast(state.pencil ? 'Pencil on' : 'Pencil off');
    render();
  }
  pencilBtn.addEventListener('click', togglePencil);
  timerBtn.addEventListener('click', () => setPaused(!state.paused));
  $('resumeBtn').addEventListener('click', () => setPaused(false));

  document.addEventListener('keydown', (e) => {
    if (newDialog.open || winDialog.open) return;
    const k = e.key;
    if (k === ' ' && $('hintPanel').contains(e.target)) return; // Space presses the hint's buttons
    if (k >= '1' && k <= '9') input(Number(k));
    else if (k === 'Backspace' || k === 'Delete' || k === '0') erase();
    else if (k === 'ArrowUp') moveSelection(-1, 0);
    else if (k === 'ArrowDown') moveSelection(1, 0);
    else if (k === 'ArrowLeft') moveSelection(0, -1);
    else if (k === 'ArrowRight') moveSelection(0, 1);
    else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') undo();
    else if (k === 'p' || k === 'n') pencilBtn.click();
    else if (k === 'h') hint();
    else if (k === 'Escape' && state.step) dismissHint();
    else if (k === ' ') setPaused(!state.paused);
    else return;
    e.preventDefault();
  });

  // --- Theme: dark (OLED black) -> light -> auto (follow the phone) ----------------------
  const THEMES = {
    dark: { next: 'light', label: 'Theme: OLED dark', icon: '<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>' },
    light: {
      next: 'auto',
      label: 'Theme: light',
      icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    },
    auto: { next: 'dark', label: 'Theme: follow phone', icon: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 000-18z" fill="currentColor"/>' },
  };
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const themeBtn = $('themeBtn');

  function applyTheme(pref) {
    const dark = pref === 'dark' || (pref === 'auto' && darkQuery.matches);
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.themePref = pref;
    $('themeColor').content = dark ? '#000000' : '#f4f6fb';
    themeBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${THEMES[pref].icon}</svg>`;
    themeBtn.setAttribute('aria-label', THEMES[pref].label);
    themeBtn.title = THEMES[pref].label;
  }

  themeBtn.addEventListener('click', () => {
    const next = THEMES[document.documentElement.dataset.themePref || 'dark'].next;
    try {
      localStorage.setItem('sudoku.theme', next);
    } catch (e) {
      /* storage unavailable */
    }
    applyTheme(next);
    toast(THEMES[next].label);
  });
  darkQuery.addEventListener('change', () => applyTheme(document.documentElement.dataset.themePref || 'dark'));
  applyTheme(THEMES[document.documentElement.dataset.themePref] ? document.documentElement.dataset.themePref : 'dark');

  // --- Start ------------------------------------------------------------------------------
  render();
  openNewDialog();

  // Offline support
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
})();
