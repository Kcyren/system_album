// Chord helper + arpeggiator: pick a mood, get chord progressions that fit the song
// key, choose how they're played (held, stabs, or an arpeggio), hear it, and drop it
// on the timeline as an editable notes clip (fix any note later in the piano roll).
import { SCALES, spell, instrumentGroups, INSTRUMENTS } from './engine.js';
import { L } from './icons.js';

// degrees are scale steps of the song key (0 = home chord). One chord per bar.
export const MOODS = {
  happy: { name: 'Happy', list: [['Pop anthem', [0, 4, 5, 3]], ['Feel-good', [0, 3, 4, 3]], ['50s / doo-wop', [0, 5, 3, 4]], ['Uplifting', [3, 0, 4, 5]]] },
  sad: { name: 'Sad', list: [['Heartbreak', [5, 3, 0, 4]], ['Lonely', [0, 5, 2, 6]], ['Rainy day', [0, 3, 5, 4]], ['Tears', [5, 4, 3, 4]]] },
  hype: { name: 'Hype / trap', list: [['Trap dark', [0, 0, 5, 4]], ['Drill', [0, 6, 5, 6]], ['Club', [0, 5, 6, 0]], ['Anthem', [5, 6, 0, 0]]] },
  chill: { name: 'Chill / lo-fi', list: [['Lo-fi jazz', [1, 4, 0, 5], true], ['Sunset', [3, 2, 1, 0], true], ['Dreamy', [3, 4, 2, 5], true], ['Coffee shop', [0, 3, 1, 4], true]] },
  dark: { name: 'Dark', list: [['Villain', [0, 5, 3, 4]], ['Haunted', [0, 1, 4, 0]], ['Night drive', [0, 6, 5, 4]], ['Tension', [0, 0, 1, 1]]] },
  epic: { name: 'Epic', list: [['Movie trailer', [5, 6, 0, 0]], ['Hero', [0, 5, 2, 6]], ['Rise up', [3, 4, 5, 5]], ['Victory', [0, 4, 5, 2]]] },
  rnb: { name: 'R&B / soul', list: [['Slow jam', [3, 2, 5, 4], true], ['Neo-soul', [1, 2, 3, 4], true], ['Late night', [5, 1, 4, 0], true], ['Smooth', [0, 5, 1, 4], true]] },
};

export const PATTERNS = {
  block: { name: 'Held chords', hint: 'Whole chord for the whole bar' },
  stabs: { name: 'Rhythm stabs', hint: 'Short chord hits with a groove' },
  pulse: { name: 'Pulse (8ths)', hint: 'Steady chord hits, pop / EDM' },
  up: { name: 'Arp up', hint: 'Notes one by one, low to high' },
  down: { name: 'Arp down', hint: 'High to low' },
  updown: { name: 'Arp up-down', hint: 'Up then back down' },
  broken: { name: 'Broken (1-5-3-5)', hint: 'Piano ballad style' },
  random: { name: 'Arp random', hint: 'Random order (always the same)' },
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
// the chord on a scale degree: notes (midi), name (Am7) and roman numeral (vi7)
export function chordInfo(deg, key, scale, { seventh = false, base = 48 } = {}) {
  const steps = SCALES[scale] || SCALES.minor;
  const note = (d) => base + key + steps[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const notes = [note(deg), note(deg + 2), note(deg + 4)];
  if (seventh) notes.push(note(deg + 6));
  const third = notes[1] - notes[0];
  const fifth = notes[2] - notes[0];
  const quality = fifth === 6 ? 'dim' : third === 3 ? 'min' : 'maj';
  const root = spell(notes[0] % 12, key, scale);
  const maj7 = seventh && notes[3] - notes[0] === 11;
  let suffix = quality === 'min' ? 'm' : quality === 'dim' ? '°' : '';
  if (seventh) suffix = quality === 'dim' ? 'm7♭5' : quality === 'min' ? (maj7 ? 'm(maj7)' : 'm7') : maj7 ? 'maj7' : '7';
  const name = `${root}${suffix}`;
  const r = ROMAN[((deg % 7) + 7) % 7];
  const roman = `${quality === 'maj' ? r : r.toLowerCase()}${quality === 'dim' ? '°' : ''}${seventh ? '7' : ''}`;
  return { notes, name, roman, quality };
}

// smooth voice-leading: each chord moves as little as possible from the one before
function voiceLead(chords) {
  const out = [];
  let prev = null;
  for (const ch of chords) {
    if (!prev) { out.push(ch); prev = ch; continue; }
    const centre = prev.reduce((a, b) => a + b, 0) / prev.length;
    const v = ch.map((m) => { let n = m; while (n - centre > 6) n -= 12; while (centre - n > 6) n += 12; return n; }).sort((a, b) => a - b);
    out.push(v);
    prev = v;
  }
  return out;
}

const hash = (i) => { const x = Math.sin((i + 1) * 91.17) * 1e4; return x - Math.floor(x); };

// notes { m, t, d, v } for `bars` bars (the progression repeats)
export function progressionNotes(degrees, { key, scale, bpm, bars = 4, pattern = 'block', rate = 4, octaves = 1, seventh = false, bass = false, chordBeats = 4 }) {
  const beat = 60 / bpm;
  const bar = beat * 4;
  const perBar = Math.max(1, Math.round(4 / chordBeats));
  const count = bars * perBar;
  const chords = voiceLead(Array.from({ length: count }, (_, i) => chordInfo(degrees[i % degrees.length], key, scale, { seventh }).notes));
  const notes = [];
  const bassNotes = [];
  const len = chordBeats * beat;
  chords.forEach((ch, ci) => {
    const t0 = ci * len;
    let root = ch[0];
    while (root > 43) root -= 12;
    while (root < 31) root += 12;
    if (bass) bassNotes.push({ m: root, t: t0, d: len * 0.95, v: 0.85 });
    if (pattern === 'block') { for (const m of ch) notes.push({ m, t: t0, d: len * 0.98, v: 0.72 }); return; }
    if (pattern === 'stabs' || pattern === 'pulse') {
      const hits = pattern === 'stabs' ? [0, 0.75, 1.5, 2.5, 3.25] : [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5];
      for (const b of hits) if (b < chordBeats) for (const m of ch) notes.push({ m, t: t0 + b * beat, d: beat * (pattern === 'stabs' ? 0.3 : 0.4), v: b === 0 ? 0.8 : 0.62 });
      return;
    }
    // arpeggios
    const pool = [];
    for (let o = 0; o < octaves; o += 1) for (const m of ch) pool.push(m + 12 * o);
    pool.push(ch[0] + 12 * octaves);
    let order;
    if (pattern === 'down') order = [...pool].reverse();
    else if (pattern === 'updown') order = [...pool, ...pool.slice(1, -1).reverse()];
    else if (pattern === 'broken') order = [ch[0], ch[2], ch[1], ch[2]];
    else order = pool;
    const step = beat / rate; // rate: notes per beat (2 = 8ths, 3 = triplets, 4 = 16ths)
    const n = Math.round(len / step);
    for (let k = 0; k < n; k += 1) {
      const m = pattern === 'random' ? pool[Math.floor(hash(ci * 64 + k) * pool.length)] : order[k % order.length];
      notes.push({ m, t: t0 + k * step, d: step * 0.9, v: k % rate === 0 ? 0.8 : 0.62 });
    }
  });
  return { notes, bassNotes, bars: Math.ceil((count * len) / bar - 1e-6) };
}

// ------------------------------------------------------------------ panel
export function chordHelper(app, { add, preview, stopPreview }) {
  const { h, toast } = app;
  const st = { mood: 'happy', prog: 0, pattern: 'block', rate: 4, octaves: 1, seventh: false, bass: false, bars: 8, chordBeats: 4, inst: 'sf_rhodes' };
  try { Object.assign(st, JSON.parse(localStorage.getItem('sa_chordhelper') || '{}')); } catch { /* ignore */ }
  if (!MOODS[st.mood]) st.mood = 'happy';
  const persist = () => { try { localStorage.setItem('sa_chordhelper', JSON.stringify(st)); } catch { /* ignore */ } };
  const body = h('div', { class: 'ch-body' });
  const el = h('div', { class: 'ch panel', hidden: true, role: 'region', 'aria-label': 'Chord helper' });
  const current = () => {
    const [name, degrees, jazzy] = MOODS[st.mood].list[st.prog] || MOODS[st.mood].list[0];
    return { name, degrees, seventh: st.seventh || Boolean(jazzy) };
  };
  const build = () => {
    const c = current();
    return progressionNotes(c.degrees, { key: app.settings.key, scale: app.settings.scale, bpm: app.settings.bpm, bars: st.bars, pattern: st.pattern, rate: st.rate, octaves: st.octaves, seventh: c.seventh, bass: st.bass, chordBeats: st.chordBeats });
  };
  const chip = (on, label, title, fn) => h('button', { type: 'button', class: `ms-chip${on ? ' on' : ''}`, 'aria-pressed': String(on), title, onclick: fn }, label);
  function render() {
    const moodChips = Object.entries(MOODS).map(([id, m]) => chip(st.mood === id, m.name, '', () => { st.mood = id; st.prog = 0; persist(); render(); }));
    const cards = MOODS[st.mood].list.map(([name, degrees, jazzy], i) => {
      const caps = degrees.map((d) => {
        const ci = chordInfo(d, app.settings.key, app.settings.scale, { seventh: st.seventh || Boolean(jazzy) });
        return h('span', { class: `ch-cap ${ci.quality}` }, h('b', {}, ci.name), h('small', {}, ci.roman));
      });
      return h('button', {
        type: 'button', class: `ch-card${st.prog === i ? ' on' : ''}`, 'aria-pressed': String(st.prog === i),
        onclick: () => { st.prog = i; persist(); render(); listen(); },
      }, h('span', { class: 'ch-card-name' }, name), h('span', { class: 'ch-caps' }, ...caps));
    });
    const patChips = Object.entries(PATTERNS).map(([id, p]) => chip(st.pattern === id, p.name, p.hint, () => { st.pattern = id; persist(); render(); }));
    const isArp = ['up', 'down', 'updown', 'broken', 'random'].includes(st.pattern);
    const sel = (value, opts, label, onPick) => {
      const s = h('select', { 'aria-label': label }, ...opts.map(([v, t]) => h('option', { value: String(v) }, t)));
      s.value = String(value);
      s.addEventListener('change', () => { onPick(s.value); persist(); render(); });
      return h('label', {}, label, s);
    };
    const instSel = h('select', { 'aria-label': 'Sound' }, ...Object.entries(instrumentGroups()).map(([g, list]) => h('optgroup', { label: g }, ...list.map(([id, name]) => h('option', { value: id }, name)))));
    instSel.value = INSTRUMENTS[st.inst] ? st.inst : 'sf_rhodes';
    instSel.addEventListener('change', () => { st.inst = instSel.value; persist(); });
    const check = (key, label, title) => {
      const c = h('input', { type: 'checkbox' });
      c.checked = Boolean(st[key]);
      c.addEventListener('change', () => { st[key] = c.checked; persist(); render(); });
      return h('label', { class: 'check', title }, c, label);
    };
    body.replaceChildren(
      h('div', { class: 'ch-row' }, h('span', { class: 'ch-lbl' }, 'Mood'), h('div', { class: 'ms-chips' }, ...moodChips)),
      h('p', { class: 'hint' }, 'Chords in ', h('b', {}, app.keyLabel()), ' — they always fit the song key. Tap a progression to hear it. Happy moods shine in major keys, sad / dark ones in minor.'),
      h('div', { class: 'ch-cards' }, ...cards),
      h('div', { class: 'ch-row' }, h('span', { class: 'ch-lbl' }, 'Play it as'), h('div', { class: 'ms-chips' }, ...patChips)),
      h('div', { class: 'ch-row ch-opts' },
        h('label', {}, 'Sound', instSel),
        isArp ? sel(st.rate, [[2, '1/8 notes'], [3, '1/8 triplets'], [4, '1/16 notes']], 'Speed', (v) => { st.rate = Number(v); }) : null,
        isArp && st.pattern !== 'broken' ? sel(st.octaves, [[1, '1 octave'], [2, '2 octaves']], 'Range', (v) => { st.octaves = Number(v); }) : null,
        sel(st.chordBeats, [[4, '1 chord per bar'], [2, '2 chords per bar']], 'Change', (v) => { st.chordBeats = Number(v); }),
        sel(st.bars, [[4, '4 bars'], [8, '8 bars'], [16, '16 bars']], 'Length', (v) => { st.bars = Number(v); }),
        check('seventh', '7th chords (jazzier)', 'Add the 7th to every chord'),
        check('bass', 'Add a bass line', 'The root of each chord on a bass, as its own clip')),
      h('div', { class: 'ch-row' },
        h('button', { type: 'button', class: 'btn small', onclick: () => listen() }, L('play', 'Hear it')),
        h('button', { type: 'button', class: 'btn small', onclick: () => stopPreview() }, L('stop', 'Stop')),
        h('button', { type: 'button', class: 'btn small primary', onclick: () => addIt() }, L('plus', 'Add to song at the playhead'))),
    );
  }
  function listen() {
    const b = build();
    preview([...b.notes, ...b.bassNotes.map((n) => ({ ...n, inst: 'sf_fbass' }))], st.inst, Math.min(4, b.bars));
  }
  async function addIt() {
    stopPreview();
    const b = build();
    const c = current();
    const label = c.degrees.map((d) => chordInfo(d, app.settings.key, app.settings.scale, { seventh: c.seventh }).name).join(' ');
    await add({ notes: b.notes, inst: st.inst, name: `${c.name} · ${label}`.slice(0, 40), bars: b.bars });
    if (b.bassNotes.length) await add({ notes: b.bassNotes, inst: 'sf_fbass', name: `Bass · ${label}`.slice(0, 40), bars: b.bars });
    toast('Chords added. Tap the clip → Edit notes to change any note, or add Swing / Humanize there.');
  }
  app.onChange((p) => { if (!el.hidden && ('key' in p || 'scale' in p)) render(); });
  el.append(
    h('div', { class: 'ch-head' }, h('b', {}, L('piano', 'Chord helper + arpeggiator')),
      h('button', { type: 'button', class: 'btn small', title: 'Close', onclick: () => { el.hidden = true; stopPreview(); } }, L('x'))),
    body);
  return {
    el,
    toggle() { el.hidden = !el.hidden; if (!el.hidden) { render(); requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); } else stopPreview(); },
  };
}
