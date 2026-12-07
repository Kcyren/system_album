// Keys: a piano keyboard with "only right notes", one-finger chords, chord
// buttons that always fit the key, and recording straight into the song.
import { audio, liveMaster, INSTRUMENTS, inScale, chordOn, NOTE_NAMES, SCALES, offline, makeOut, instrumentGroups, loadInstrument, isLoaded, spell } from './engine.js';
import { L, ic, setL } from './icons.js';
import { knob } from './knob.js';

const KEYMAP = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p', ';', "'"];
const EASY_KEYS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'"];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

export function keysView(app) {
  const { h, toast } = app;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('sa_keys') || '{}'); } catch { saved = {}; }
  const st = { inst: 'sf_grand', base: 48, onlyKey: true, chordMode: false, sustain: false, vol: 0.9, ...saved };
  const persist = () => { try { localStorage.setItem('sa_keys', JSON.stringify(st)); } catch { /* ignore */ } };

  let bus = null;
  const out = () => {
    const ctx = audio();
    if (!bus || bus.context !== ctx) { bus = ctx.createGain(); bus.connect(liveMaster()); }
    bus.gain.value = st.vol;
    return bus;
  };
  const held = new Map(); // id -> { voices, notes }
  let recording = null; // { events: [], open: Map, songStart }

  const notesFor = (m) => {
    if (!st.chordMode) return [m];
    const { key, scale } = app.settings;
    if (!inScale(m, key, scale)) return [m, m + 4, m + 7];
    const steps = SCALES[scale];
    const pc = (((m - key) % 12) + 12) % 12;
    const deg = steps.indexOf(pc);
    const ch = chordOn(deg, key, scale, 0);
    const shift = m - ch[0];
    return ch.map((n) => n + shift);
  };
  function noteOn(id, notes, vel = 0.8) {
    if (held.has(id)) return;
    const ctx = audio();
    const t = ctx.currentTime;
    const inst = INSTRUMENTS[st.inst] || INSTRUMENTS.piano;
    const voices = notes.map((m) => inst.on(ctx, out(), t, m, vel));
    held.set(id, { voices, notes });
    app.emit?.({ type: 'note', id, notes, vel, inst: st.inst, vol: st.vol, t }); // lets the Song record what you play
    for (const m of notes) {
      kbd.querySelector(`[data-m="${m}"]`)?.classList.add('down');
      if (recording) recording.open.set(`${id}|${m}`, { m, t0: t, v: vel });
    }
  }
  function noteOff(id) {
    const v = held.get(id);
    if (!v) return;
    held.delete(id);
    const ctx = audio();
    const t = ctx.currentTime + (st.sustain ? 1.2 : 0);
    v.voices.forEach((x) => x.stop(t));
    app.emit?.({ type: 'off', id, t });
    for (const m of v.notes) {
      kbd.querySelector(`[data-m="${m}"]`)?.classList.remove('down');
      const open = recording?.open.get(`${id}|${m}`);
      if (open) { recording.events.push({ m, t0: open.t0, t1: t }); recording.open.delete(`${id}|${m}`); }
    }
  }

  // ---- keyboard drawing (2 octaves + 1 note)
  const kbd = h('div', { class: 'ms-kbd' });
  function drawKeys() {
    const { key, scale } = app.settings;
    const whites = [];
    const blacks = [];
    let wi = 0;
    for (let m = st.base; m <= st.base + 24; m += 1) {
      const black = [1, 3, 6, 8, 10].includes(m % 12);
      const ok = inScale(m, key, scale);
      const off = st.onlyKey && !ok;
      const label = spell(m % 12, key, scale);
      const kb = keyLabelFor(m);
      const el = h('button', {
        type: 'button', class: `ms-key ${black ? 'black' : 'white'}${ok ? ' inkey' : ''}${off ? ' off' : ''}${(m - key) % 12 === 0 ? ' root' : ''}`,
        'data-m': String(m), disabled: off, 'aria-label': `${label}${Math.floor(m / 12) - 1}`,
        style: black ? `left:calc(${wi} * var(--kw) - var(--kw) * .3)` : '',
      }, black ? null : h('span', {}, label), kb ? h('kbd', {}, kb.toUpperCase()) : null);
      const id = `p${m}`;
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.releasePointerCapture?.(e.pointerId); noteOn(id, notesFor(m)); });
      el.addEventListener('pointerenter', (e) => { if (e.buttons) noteOn(id, notesFor(m)); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, () => noteOff(id));
      if (black) blacks.push(el);
      else { whites.push(el); wi += 1; }
    }
    kbd.style.setProperty('--whites', String(whites.length));
    kbd.replaceChildren(...whites, ...blacks);
  }
  // computer key -> note
  function noteForKey(k) {
    const { key, scale } = app.settings;
    if (st.onlyKey) {
      const i = EASY_KEYS.indexOf(k);
      if (i < 0) return null;
      const steps = SCALES[scale];
      let rootM = st.base + ((key - st.base % 12 + 12) % 12);
      if (rootM > st.base + 11) rootM -= 12;
      return rootM + steps[i % 7] + 12 * Math.floor(i / 7);
    }
    const i = KEYMAP.indexOf(k);
    return i < 0 ? null : st.base + i;
  }
  function keyLabelFor(m) {
    for (const k of st.onlyKey ? EASY_KEYS : KEYMAP) if (noteForKey(k) === m) return k;
    return null;
  }

  // ---- chord buttons (always in key)
  const chordsEl = h('div', { class: 'ms-chordpads' });
  function drawChords() {
    const { key, scale } = app.settings;
    chordsEl.replaceChildren(...ROMAN.map((r, d) => {
      const ch = chordOn(d, key, scale, 48);
      const third = ch[1] - ch[0];
      const fifth = ch[2] - ch[0];
      const quality = fifth === 6 ? 'dim' : third === 3 ? 'm' : '';
      const name = `${spell(ch[0] % 12, key, scale)}${quality}`;
      const id = `c${d}`;
      const b = h('button', { type: 'button', class: 'ms-chordpad', 'aria-label': `Chord ${name}` }, h('b', {}, name), h('small', {}, `${r}${quality === 'm' ? ' (sad)' : quality === 'dim' ? ' (tense)' : ' (happy)'} · ${d + 1}`));
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.classList.add('down'); noteOn(id, [ch[0] - 12, ...ch]); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { b.classList.remove('down'); noteOff(id); });
      return b;
    }));
  }

  // ---- recording into the song
  const recBtn = h('button', { class: 'btn ms-rec', type: 'button' }, L('record', 'Record into song'));
  async function toggleRec() {
    if (recording) return finishRec();
    const live = app.song.play(app.song.position());
    recording = { events: [], open: new Map(), live };
    setL(recBtn, 'stop', 'Stop recording');
    recBtn.classList.add('recording');
    toast(app.song.songEnd() ? 'Song is playing — play along! Press Stop when done.' : 'Recording — play something! Press Stop when done.');
  }
  async function finishRec() {
    const r = recording;
    recording = null;
    for (const id of [...held.keys()]) noteOff(id);
    for (const [, o] of r.open) r.events.push({ m: o.m, t0: o.t0, t1: audio().currentTime });
    app.song.stop();
    setL(recBtn, 'record', 'Record into song');
    recBtn.classList.remove('recording');
    if (!r.events.length) return toast('No notes were played.');
    const first = Math.min(...r.events.map((e) => e.t0));
    const inst = INSTRUMENTS[st.inst] || INSTRUMENTS.piano;
    const songT = r.live ? r.live.pos0 + (first - r.live.t0) - 0.02 : app.song.position();
    // saved as notes, so any wrong note can be fixed later in the piano roll
    const notes = r.events.map((e) => ({ m: e.m, t: e.t0 - first, d: Math.max(0.05, e.t1 - e.t0), v: e.v ?? 0.8 }));
    await app.song.addNotes({ notes, inst: st.inst, at: Math.max(0, songT), name: inst.name, kind: 'keys' });
    toast('Added to your song. Tap the clip → “Edit notes” to fix any note.');
  }
  recBtn.addEventListener('click', toggleRec);

  // ---- controls
  const instSel = h('select', { 'aria-label': 'Instrument' }, ...Object.entries(instrumentGroups()).map(([group, list]) => h('optgroup', { label: group }, ...list.map(([id, name]) => h('option', { value: id }, name)))));
  instSel.value = INSTRUMENTS[st.inst] ? st.inst : 'sf_grand';
  const lcdName = h('b', {});
  const lcdInfo = h('span', {});
  // real recorded instruments download once (1–2 MB), then stay in this browser
  async function prepareInst() {
    const inst = INSTRUMENTS[st.inst];
    lcdName.textContent = inst?.name || '';
    if (!inst?.sampled || isLoaded(inst.sampled)) { lcdInfo.textContent = app.keyLabel(); return; }
    lcdInfo.textContent = 'Loading sound… 0%';
    try {
      await loadInstrument(inst.sampled, (p) => { if (INSTRUMENTS[st.inst] === inst) lcdInfo.textContent = `Loading sound… ${Math.round(p * 100)}%`; });
      if (INSTRUMENTS[st.inst] === inst) lcdInfo.textContent = app.keyLabel();
    } catch {
      lcdInfo.textContent = 'Couldn’t download this sound (offline?) — using the built-in piano';
    }
  }
  instSel.addEventListener('change', () => { st.inst = instSel.value; persist(); prepareInst(); });
  const check = (k, label, title) => {
    const c = h('input', { type: 'checkbox' });
    c.checked = Boolean(st[k]);
    c.addEventListener('change', () => { st[k] = c.checked; persist(); drawKeys(); });
    return h('label', { class: 'check', title }, c, label);
  };
  const octave = (d) => { st.base = Math.min(72, Math.max(24, st.base + d * 12)); persist(); drawKeys(); octOut.textContent = `Octave ${Math.floor(st.base / 12) - 1}`; };
  const octOut = h('span', { class: 'muted small' }, `Octave ${Math.floor(st.base / 12) - 1}`);
  const vol = h('input', { type: 'range', min: '0', max: '1.5', step: '0.05', value: String(st.vol), 'aria-label': 'Volume' });
  vol.addEventListener('input', () => { st.vol = Number(vol.value); persist(); out(); });
  const keyNote = h('span', { class: 'ms-keynote' });
  const refresh = () => { keyNote.textContent = `Key: ${app.keyLabel()}`; drawKeys(); drawChords(); drawMelody(); prepareInst?.(); };
  app.onChange((p) => { if ('key' in p || 'scale' in p) refresh(); });

  const keysPanel = h('div', { class: 'panel' },
      h('div', { class: 'ms-transport' }, h('label', {}, L('piano', 'Sound'), instSel), keyNote,
        h('span', { class: 'ms-zoom' }, h('button', { class: 'btn small', type: 'button', onclick: () => octave(-1), title: 'Lower (Z)' }, L('left', 'Lower')), octOut, h('button', { class: 'btn small', type: 'button', onclick: () => octave(1), title: 'Higher (X)' }, L('right', 'Higher'))),
        knob(vol, { label: 'Volume', reset: 1, size: 40, format: (v) => (v <= 0 ? 'Off' : String(Math.round((v / 1.5) * 100))), help: 'How loud the keyboard plays (and records). 0 = off, 67 = normal, 100 = loudest. Double-click to go back to normal.' })),
      h('div', { class: 'ms-transport' },
        check('onlyKey', 'Only notes in key (no wrong notes)', 'Switches off the keys that don’t fit the song key'),
        check('chordMode', 'One-finger chords', 'Every key plays a full chord that fits the key'),
        check('sustain', 'Sustain (let notes ring)', 'Like holding the piano pedal'),
        recBtn),
      h('div', { class: 'ms-keybed' },
        h('div', { class: 'ms-keybed-top' }, h('div', { class: 'ms-lcd' }, lcdName, lcdInfo), h('div', { class: 'ms-knobs', 'aria-hidden': 'true' }, ...Array.from({ length: 4 }, () => h('i')))),
        kbd),
      h('p', { class: 'hint' }, 'Glowing keys fit the song key (the brightest is the home note). Computer keys: A S D F G H J K L ; play the notes in order (with “Only notes in key” off: the usual piano layout A W S E D…). Z / X change octave.'));
  const chordsPanel = h('div', { class: 'panel' },
      h('h3', {}, 'Chord buttons'),
      h('p', { class: 'muted small' }, 'These always fit your song. Try 1 → 5 → 6 → 4, or 6 → 4 → 1 → 5 (numbers 1–7 on the keyboard play them too).'),
      chordsEl);
  // ---- melody pattern: a bar grid like the Beat maker, for the piano (or any sound).
  // Rows are the notes of the song key (2 octaves, high at the top), columns are 16ths.
  // Squares next to each other in a row join into one longer note.
  const STEPS = 16;
  const ROWS = 15;
  const mpat = st.mpat && Array.isArray(st.mpat.rows) ? st.mpat : (st.mpat = { bars: 1, rows: Array.from({ length: ROWS }, () => Array(STEPS).fill(0)) });
  const mTotal = () => STEPS * mpat.bars;
  let mPage = 0;
  let mFollow = true;
  let mseq = null;
  let withBeatOnce = true;
  let mraf = 0;
  const saveM = () => { persist(); app.changed?.(); };
  const rowNote = (r) => { // r = 0 is the bottom row (home note)
    const { key, scale } = app.settings;
    const steps = SCALES[scale];
    return 48 + key + steps[r % 7] + 12 * Math.floor(r / 7);
  };
  const stepSec = () => 60 / app.settings.bpm / 4;
  // the notes of one step: start a note where a run of squares begins, as long as the run
  function stepNotes(abs) {
    const s = abs % mTotal();
    const out = [];
    mpat.rows.forEach((row, r) => {
      if (!row[s] || (s > 0 && row[s - 1])) return;
      let len = 1;
      while (s + len < mTotal() && row[s + len]) len += 1;
      for (const m of notesFor(rowNote(r))) out.push({ m, len, v: row[s] >= 1 ? 0.85 : 0.55 });
    });
    return out;
  }
  function mStart() {
    if (mseq) return;
    const ctx = audio();
    const bus2 = ctx.createGain();
    bus2.connect(out());
    mseq = { abs: 0, next: ctx.currentTime + 0.08, queue: [], bus: bus2, timer: 0 };
    const inst = () => INSTRUMENTS[st.inst] || INSTRUMENTS.piano;
    const schedule = () => {
      while (mseq && mseq.next < ctx.currentTime + 0.12) {
        for (const n of stepNotes(mseq.abs)) inst().on(ctx, mseq.bus, mseq.next, n.m, n.v).stop(mseq.next + n.len * stepSec() * 0.95);
        mseq.queue.push({ t: mseq.next, abs: mseq.abs });
        mseq.next += stepSec();
        mseq.abs += 1;
      }
    };
    schedule();
    mseq.timer = setInterval(schedule, 25);
    if (withBeat.checked && withBeatOnce) { const b = app.view('beats').api; if (!b.playing()) b.toggle(); }
    withBeatOnce = true;
    setL(mPlay, 'stop', 'Stop');
    const draw = () => {
      if (!mseq) return;
      const nowT = ctx.currentTime;
      while (mseq.queue.length > 1 && mseq.queue[1].t <= nowT) mseq.queue.shift();
      const cur = mseq.queue[0];
      if (cur && cur.t <= nowT) {
        const at = cur.abs % mTotal();
        const pg = Math.floor(at / STEPS);
        if (mFollow && pg !== mPage && mpat.bars > 1) { mPage = pg; drawMelody(); }
        mGrid.querySelectorAll('.on-step').forEach((e) => e.classList.remove('on-step'));
        if (pg === mPage) mGrid.querySelectorAll(`[data-step="${at % STEPS}"]`).forEach((e) => e.classList.add('on-step'));
      }
      mraf = requestAnimationFrame(draw);
    };
    mraf = requestAnimationFrame(draw);
  }
  function mStop() {
    if (!mseq) return;
    clearInterval(mseq.timer);
    const old = mseq;
    old.bus.gain.setTargetAtTime(0, audio().currentTime, 0.03);
    setTimeout(() => old.bus.disconnect(), 400);
    mseq = null;
    cancelAnimationFrame(mraf);
    mGrid.querySelectorAll('.on-step').forEach((e) => e.classList.remove('on-step'));
    setL(mPlay, 'play', 'Play pattern');
    if (withBeat.checked) { const b = app.peek('beats')?.api; if (b?.playing()) b.toggle(); }
  }
  const mPlay = h('button', { class: 'btn primary', type: 'button', onclick: () => (mseq ? mStop() : mStart()) }, L('play', 'Play pattern'));
  const withBeat = h('input', { type: 'checkbox' });
  withBeat.checked = st.withBeat !== false;
  withBeat.addEventListener('change', () => { st.withBeat = withBeat.checked; persist(); });
  const mGrid = h('div', { class: 'ms-seq ms-mseq' });
  const mBars = h('div', { class: 'ms-barpages' });
  function drawMelody() {
    for (const row of mpat.rows) while (row.length < mTotal()) row.push(0);
    mPage = Math.min(mPage, mpat.bars - 1);
    const { key, scale } = app.settings;
    mBars.replaceChildren(...[
      h('span', { class: 'muted small' }, `Pattern: ${mpat.bars} bar${mpat.bars > 1 ? 's' : ''}`),
      h('span', { class: 'ms-banks' }, ...Array.from({ length: mpat.bars }, (_, b) => h('button', { type: 'button', class: `ms-bank${b === mPage ? ' on' : ''}`, onclick: () => { mPage = b; mFollow = false; drawMelody(); } }, `Bar ${b + 1}`))),
      mpat.bars < 8 ? h('button', { type: 'button', class: 'btn small', title: 'The new bar starts as a copy of this one', onclick: () => { for (const row of mpat.rows) row.splice(mTotal(), 0, ...row.slice(mPage * STEPS, mPage * STEPS + STEPS)); mpat.bars += 1; mPage = mpat.bars - 1; saveM(); drawMelody(); } }, L('plus', 'Add bar')) : null,
      mpat.bars > 1 ? h('button', { type: 'button', class: 'btn small', onclick: () => { for (const row of mpat.rows) row.splice(mPage * STEPS, STEPS); mpat.bars -= 1; saveM(); drawMelody(); } }, L('minus', 'Remove bar')) : null,
    ].filter(Boolean));
    const rows = [];
    for (let r = ROWS - 1; r >= 0; r -= 1) {
      const m = rowNote(r);
      const row = mpat.rows[r];
      const root = r % 7 === 0;
      const cells = row.slice(mPage * STEPS, mPage * STEPS + STEPS).map((v, s0) => {
        const s = mPage * STEPS + s0;
        const joinL = v && s0 > 0 && row[s - 1];
        const joinR = v && s0 < STEPS - 1 && row[s + 1];
        return h('button', {
          type: 'button', class: `ms-cell${v >= 1 ? ' full' : v > 0 ? ' soft' : ''}${s0 % 4 === 0 ? ' beat' : ''}${joinL ? ' join-l' : ''}${joinR ? ' join-r' : ''}`, 'data-step': String(s0),
          style: `--c:${root ? '#ff6bd6' : '#5fd0c9'}`, 'aria-label': `${spell(m % 12, key, scale)} bar ${mPage + 1} step ${s0 + 1}${v ? ' on' : ''}`,
          onclick: () => {
            row[s] = v === 0 ? 1 : v === 1 ? 0.55 : 0;
            saveM();
            drawMelody();
            if (row[s]) { const ctx = audio(); for (const n of notesFor(m)) (INSTRUMENTS[st.inst] || INSTRUMENTS.piano).on(ctx, out(), ctx.currentTime, n, 0.8).stop(ctx.currentTime + 0.3); }
          },
        });
      });
      rows.push(h('div', { class: `ms-seq-row${root ? ' root' : ''}` },
        h('div', { class: 'ms-seq-head ms-mhead' }, h('b', {}, `${spell(m % 12, key, scale)}${Math.floor(m / 12) - 1}`), root ? h('small', {}, 'home') : null),
        h('div', { class: 'ms-seq-cells' }, ...cells)));
    }
    mGrid.replaceChildren(...rows);
  }
  // a random melody that fits the key: mostly steps, lands on home notes
  function mSurprise() {
    const rhythm = [0, 3, 6, 8, 10, 12, 14];
    let r = [0, 2, 4][Math.floor(Math.random() * 3)];
    for (const row of mpat.rows) row.fill(0);
    for (let b = 0; b < mpat.bars; b += 1) {
      for (const st0 of rhythm) {
        if (Math.random() < 0.25) continue;
        r = Math.max(0, Math.min(ROWS - 1, r + [-2, -1, -1, 0, 1, 1, 2][Math.floor(Math.random() * 7)]));
        const len = Math.random() < 0.3 ? 2 : 1;
        for (let k = 0; k < len; k += 1) mpat.rows[r][b * STEPS + st0 + k] = 1;
      }
      if (b === mpat.bars - 1) { for (const row of mpat.rows) row.fill(0, b * STEPS + 12, b * STEPS + 16); mpat.rows[[0, 7][Math.floor(Math.random() * 2)]].fill(1, b * STEPS + 12, b * STEPS + 16); }
    }
    saveM();
    drawMelody();
  }
  const mLen = h('select', { 'aria-label': 'How many bars to add' }, ...[1, 2, 4, 8, 16, 32].map((n) => h('option', { value: String(n) }, `${n} bar${n > 1 ? 's' : ''}`)));
  mLen.value = '8';
  async function mAddToSong(e) {
    const want = Math.max(Number(mLen.value), mpat.bars);
    const notes = [];
    for (let abs = 0; abs < want * STEPS; abs += 1) for (const n of stepNotes(abs)) notes.push({ m: n.m, t: abs * stepSec(), d: Math.min(n.len, want * STEPS - abs) * stepSec() * 0.95, v: n.v });
    if (!notes.length) return toast('Tap some squares first.');
    e.target.disabled = true;
    try {
      mStop();
      const bar = stepSec() * STEPS;
      await app.song.addNotes({ notes, inst: st.inst, at: Math.round(app.song.position() / bar) * bar, name: `${(INSTRUMENTS[st.inst] || INSTRUMENTS.piano).name} pattern`, kind: 'keys', bars: want });
      toast('Melody added to your song — tap the clip → “Edit notes” to change any note.');
      app.go('song');
    } finally { e.target.disabled = false; }
  }
  const patPanel = h('div', { class: 'panel' },
    h('div', { class: 'ms-transport' }, h('h3', {}, L('grid', 'Melody pattern')), mPlay,
      h('button', { class: 'btn small', type: 'button', onclick: mSurprise, title: 'A random melody that fits the key' }, L('dice', 'Surprise me')),
      h('button', { class: 'btn small', type: 'button', onclick: () => { for (const row of mpat.rows) row.fill(0); saveM(); drawMelody(); } }, 'Clear'),
      h('label', { class: 'check', title: 'Start the Beat maker together with the pattern' }, withBeat, 'Play with the beat')),
    h('p', { class: 'hint' }, 'Like the Beat maker, but for notes: each row is a note in the song key (pink = home note), each square a 16th. Squares side by side become one long note. It plays with the Sound picked above; with “One-finger chords” on, every square plays a chord.'),
    mBars,
    mGrid,
    h('div', { class: 'ms-export' }, h('label', {}, 'Length ', mLen), h('button', { class: 'btn primary', type: 'button', onclick: mAddToSong }, L('plus', 'Add to song'))));
  const el = h('div', { class: 'ms-keys' }, keysPanel, chordsPanel, patPanel);
  refresh();
  return {
    el,
    key(e) {
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) return;
      const m = /^[1-7]$/.test(k) || k === 'z' || k === 'x' ? null : noteForKey(k);
      if (m === null && !/^[1-7zx]$/.test(k)) return;
      e.preventDefault();
      if (e.repeat) return;
      if (k === 'z') return octave(-1);
      if (k === 'x') return octave(1);
      if (/^[1-7]$/.test(k)) {
        const d = Number(k) - 1;
        const ch = chordOn(d, app.settings.key, app.settings.scale, 48);
        chordsEl.children[d]?.classList.add('down');
        return noteOn(`k${k}`, [ch[0] - 12, ...ch]);
      }
      if (m !== null) noteOn(`k${k}`, notesFor(m));
    },
    keyUp(e) {
      const k = e.key.toLowerCase();
      if (/^[1-7]$/.test(k)) chordsEl.children[Number(k) - 1]?.classList.remove('down');
      noteOff(`k${k}`);
    },
    hide() { for (const id of [...held.keys()]) noteOff(id); if (recording) finishRec(); mStop(); },
    show() { el.replaceChildren(keysPanel, chordsPanel, patPanel); prepareInst(); }, // parts may have been lent to the Song's dock
    api: { inst: () => st.inst, parts: { keysPanel, chordsPanel, patPanel }, setMelody({ bars, rows }) { mStop(); mpat.bars = bars; mpat.rows = rows.map((r) => r.slice()); mPage = 0; saveM(); drawMelody(); }, playMelody() { mStop(); withBeatOnce = false; mStart(); }, stopMelody: () => mStop(), instName: () => (INSTRUMENTS[st.inst] || INSTRUMENTS.piano).name, prepare: prepareInst, noteOn, noteOff, setVolume: (v) => { st.vol = v; persist(); out(); }, setSustain: (on) => { st.sustain = on; } },
  };
}
