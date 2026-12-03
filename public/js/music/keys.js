// Keys: a piano keyboard with "only right notes", one-finger chords, chord
// buttons that always fit the key, and recording straight into the song.
import { audio, liveMaster, INSTRUMENTS, inScale, chordOn, NOTE_NAMES, SCALES, offline, makeOut, instrumentGroups, loadInstrument, isLoaded, spell } from './engine.js';
import { L, ic, setL } from './icons.js';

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
    const last = Math.max(...r.events.map((e) => e.t1));
    const ctx = offline(last - first + 2.5);
    const o = makeOut(ctx);
    const g = ctx.createGain();
    g.gain.value = st.vol;
    g.connect(o);
    const inst = INSTRUMENTS[st.inst] || INSTRUMENTS.piano;
    for (const e of r.events) inst.on(ctx, g, e.t0 - first + 0.02, e.m, e.v ?? 0.8).stop(e.t1 - first + 0.02);
    const buf = await ctx.startRendering();
    const songT = r.live ? r.live.pos0 + (first - r.live.t0) - 0.02 : app.song.position();
    app.song.addBuffer(buf, { name: inst.name, kind: 'keys', at: Math.max(0, songT) });
    toast('Added to your song.');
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
  const refresh = () => { keyNote.textContent = `Key: ${app.keyLabel()}`; drawKeys(); drawChords(); prepareInst?.(); };
  app.onChange((p) => { if ('key' in p || 'scale' in p) refresh(); });

  const keysPanel = h('div', { class: 'panel' },
      h('div', { class: 'ms-transport' }, h('label', {}, L('piano', 'Sound'), instSel), keyNote,
        h('span', { class: 'ms-zoom' }, h('button', { class: 'btn small', type: 'button', onclick: () => octave(-1), title: 'Lower (Z)' }, L('left', 'Lower')), octOut, h('button', { class: 'btn small', type: 'button', onclick: () => octave(1), title: 'Higher (X)' }, L('right', 'Higher'))),
        h('label', { class: 'ms-slider' }, 'Volume', vol)),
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
  const el = h('div', { class: 'ms-keys' }, keysPanel, chordsPanel);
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
    hide() { for (const id of [...held.keys()]) noteOff(id); if (recording) finishRec(); },
    show() { el.replaceChildren(keysPanel, chordsPanel); prepareInst(); }, // parts may have been lent to the Song's dock
    api: { parts: { keysPanel, chordsPanel }, prepare: prepareInst, noteOn, noteOff, setVolume: (v) => { st.vol = v; persist(); out(); }, setSustain: (on) => { st.sustain = on; } },
  };
}
