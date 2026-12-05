/* Sudoku app: UI, input, notes, undo, hints and timer. */
'use strict';

(() => {
  const { PEERS, ROW, COL, BOX } = Sudoku;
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
    eraser: false, // sticky eraser mode: tapping a cell erases it
    history: [],
    seconds: 0,
    paused: false,
    playing: false,
    hintsUsed: 0,
  };

  // --- Build the DOM once ------------------------------------------------------
  const cells = [];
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
    const notes = document.createElement('div');
    notes.className = 'notes';
    const noteEls = [];
    for (let d = 1; d <= 9; d++) {
      const n = document.createElement('span');
      notes.appendChild(n);
      noteEls.push(n);
    }
    el.append(value, notes);
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      select(i);
      if (state.eraser) erase();
    });
    boardEl.appendChild(el);
    cells.push({ el, value, noteEls });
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
    numBtns.push(b);
  }

  // --- Rendering ------------------------------------------------------------------
  function render() {
    const sel = state.selected;
    for (let i = 0; i < 81; i++) {
      const c = cells[i];
      const v = state.values[i];
      const cl = c.el.classList;
      c.value.textContent = v ? v : '';
      cl.toggle('given', state.given[i]);
      cl.toggle('hint', state.hint[i]);
      cl.toggle('selected', i === sel);
      cl.toggle(
        'related',
        sel >= 0 && i !== sel && (ROW[i] === ROW[sel] || COL[i] === COL[sel] || BOX[i] === BOX[sel])
      );
      const n = v ? 0 : state.notes[i];
      for (let d = 1; d <= 9; d++) {
        const ne = c.noteEls[d - 1];
        ne.textContent = n & bit(d) ? d : '';
      }
    }

    const counts = new Array(10).fill(0);
    for (const v of state.values) counts[v]++;
    for (let d = 1; d <= 9; d++) {
      const left = 9 - counts[d];
      numBtns[d - 1].querySelector('small').textContent = left;
      numBtns[d - 1].classList.toggle('done', left <= 0);
    }

    pencilBtn.setAttribute('aria-pressed', String(state.pencil));
    $('pencilBadge').textContent = state.pencil ? 'ON' : 'OFF';
    $('eraseBtn').setAttribute('aria-pressed', String(state.eraser));
    $('eraseBadge').hidden = !state.eraser;
    numbersEl.classList.toggle('pencil-on', state.pencil);
    $('undoBtn').disabled = state.history.length === 0;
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
  function placeDigit(i, d) {
    const touched = [i, ...PEERS[i].filter((p) => state.notes[p] & bit(d))];
    return commit(touched, () => {
      state.values[i] = d;
      state.notes[i] = 0;
      for (const p of PEERS[i]) state.notes[p] &= ~bit(d);
    });
  }

  function input(d) {
    if (!state.playing || state.paused) return;
    state.eraser = false; // picking a number leaves eraser mode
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

  function hint() {
    if (!state.playing || state.paused) return;
    let i = state.selected;
    if (i < 0 || locked(i) || state.values[i] === state.solution[i]) {
      // Prefer an empty cell with few candidates, else any wrong cell.
      const open = [];
      for (let j = 0; j < 81; j++) if (state.values[j] !== state.solution[j]) open.push(j);
      if (!open.length) return;
      const wrong = open.filter((j) => state.values[j]);
      i = wrong.length ? wrong[0] : open[Math.floor(Math.random() * open.length)];
    }
    const d = state.solution[i];
    const touched = [i, ...PEERS[i].filter((p) => state.notes[p] & bit(d))];
    commit(touched, () => {
      state.values[i] = d;
      state.notes[i] = 0;
      state.hint[i] = true;
      for (const p of PEERS[i]) state.notes[p] &= ~bit(d);
    });
    state.hintsUsed++;
    state.selected = i;
    flashCell(i);
    render();
    checkFinished();
  }

  function select(i) {
    if (!state.playing || state.paused) return;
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
    state.selected = -1;
    render();
    boardEl.classList.add('solved');
    const hints = state.hintsUsed;
    $('winText').textContent =
      `${LEVEL_NAMES[state.level]} · ${formatTime(state.seconds)}` +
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

  setInterval(() => {
    if (state.playing && !state.paused && !document.hidden && !newDialog.open) {
      state.seconds++;
      timerEl.textContent = formatTime(state.seconds);
    }
  }, 1000);

  function setPaused(p) {
    if (!state.playing) return;
    state.paused = p;
    timerBtn.classList.toggle('paused', p);
    timerBtn.setAttribute('aria-label', p ? 'Resume' : 'Pause');
    $('pauseOverlay').hidden = !p;
  }

  // --- Game setup ------------------------------------------------------------------------
  function newGame(level) {
    const { puzzle, solution } = Sudoku.generate(level);
    Object.assign(state, {
      level,
      solution,
      given: puzzle.map((v) => v !== 0),
      hint: new Array(81).fill(false),
      values: puzzle.slice(),
      notes: new Array(81).fill(0),
      selected: -1,
      eraser: false,
      history: [],
      seconds: 0,
      playing: true,
      hintsUsed: 0,
    });
    setPaused(false);
    boardEl.classList.remove('solved');
    $('levelLabel').textContent = LEVEL_NAMES[level];
    timerEl.textContent = formatTime(0);
    render();
  }

  function openNewDialog() {
    const canCancel = state.playing;
    $('cancelNew').hidden = !canCancel;
    $('newSub').textContent = canCancel
      ? 'Your current game will be lost'
      : 'Choose a difficulty';
    newDialog.showModal();
  }

  newDialog.addEventListener('close', () => {
    const v = newDialog.returnValue;
    newDialog.returnValue = '';
    if (LEVEL_NAMES[v]) newGame(v);
    else if (!state.playing && !state.solution.length) openNewDialog();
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
  function setEraser(on) {
    state.eraser = on;
    if (on) state.pencil = false;
    toast(on ? 'Eraser on: tap cells to erase' : 'Eraser off');
    render();
  }

  // Single tap erases the selected cell; double tap toggles eraser mode.
  let eraseTapTimer = 0;
  $('eraseBtn').addEventListener('click', () => {
    if (eraseTapTimer) {
      clearTimeout(eraseTapTimer);
      eraseTapTimer = 0;
      setEraser(!state.eraser);
      return;
    }
    eraseTapTimer = setTimeout(() => {
      eraseTapTimer = 0;
      erase();
    }, 280);
  });
  $('hintBtn').addEventListener('click', hint);
  pencilBtn.addEventListener('click', () => {
    state.pencil = !state.pencil;
    state.eraser = false;
    render();
  });
  timerBtn.addEventListener('click', () => setPaused(!state.paused));
  $('resumeBtn').addEventListener('click', () => setPaused(false));

  document.addEventListener('keydown', (e) => {
    if (newDialog.open || winDialog.open) return;
    const k = e.key;
    if (k >= '1' && k <= '9') input(Number(k));
    else if (k === 'Backspace' || k === 'Delete' || k === '0') erase();
    else if (k === 'ArrowUp') moveSelection(-1, 0);
    else if (k === 'ArrowDown') moveSelection(1, 0);
    else if (k === 'ArrowLeft') moveSelection(0, -1);
    else if (k === 'ArrowRight') moveSelection(0, 1);
    else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') undo();
    else if (k === 'p' || k === 'n') pencilBtn.click();
    else if (k === 'e') setEraser(!state.eraser);
    else if (k === 'h') hint();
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
