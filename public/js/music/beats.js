// Beat maker: 16 drum pads + a 16-step sequencer with ready-made beats,
// chord loops in the song key, your own pad sounds, and "Add to song".
import {
  audio, liveMaster, PADS, PAD_KEYS, playPad, offline, makeOut, chordOn, PROGRESSIONS, INSTRUMENTS,
  store, load, bufferToStore, bufferFromStore, cleanVoice, NOTE_NAMES, recorderNode, loadInstrument, KITS, loadKit, loadPadBank, grooveStep,
} from './engine.js';
import { launchpadPanel } from './launchpad.js';
import { L, ic, setL } from './icons.js';
import { knob } from './knob.js';

const STEPS = 16;
export const ROW_PADS = [0, 1, 2, 3, 4, 5, 6, 10];
const P = (s) => [...s.replace(/\s/g, '')].slice(0, STEPS).map((c) => (c === 'x' ? 1 : c === 'o' ? 0.55 : 0));

// Ready-made beats. Rows: kick, snare, clap, hat, open hat, 808, rim, shaker.
export const PRESETS = {
  trap: { name: 'Trap', bpm: 140, swing: 0, chords: 'dark', rows: ['x......x..x.....', '................', '........x.......', 'x.x.x.x.x.xxx.x.', '................', 'x......x..x.....', '................', '................'] },
  boombap: { name: 'Boom bap (90s hip-hop)', bpm: 90, swing: 0.22, chords: 'emotional', rows: ['x.......x.x.....', '....x.......x...', '................', 'x.x.x.x.x.x.x.x.', '..............x.', '................', '................', '................'] },
  drill: { name: 'Drill', bpm: 142, swing: 0, chords: 'dark', rows: ['x.....x.........', '................', '........x.......', 'x..x..x.x..x.x..', '................', 'x.....x...x..x..', '...x.......x....', '................'] },
  afro: { name: 'Afrobeats', bpm: 106, swing: 0.1, chords: 'classic', rows: ['x...x...x...x...', '................', '....x.......x...', '.x.x.x.x.x.x.x.x', '................', 'x.......x.x.....', '..x..x....x..x..', 'xoxoxoxoxoxoxoxo'] },
  lofi: { name: 'Lo-fi chill', bpm: 80, swing: 0.3, chords: 'dreamy', rows: ['x.....x...x.....', '....x.......x...', '................', 'x.x.x.x.x.x.x.x.', '................', '................', '.......x........', '..o...o...o...o.'] },
  dembow: { name: 'Reggaeton / dembow', bpm: 95, swing: 0, chords: 'classic', rows: ['x...x...x...x...', '...x..x....x..x.', '................', 'x.x.x.x.x.x.x.x.', '................', 'x...x...x...x...', '................', 'oooooooooooooooo'] },
  pop: { name: 'Pop / dance', bpm: 120, swing: 0, chords: 'classic', rows: ['x...x...x...x...', '................', '....x.......x...', 'oooooooooooooooo', '..x...x...x...x.', '................', '................', '................'] },
  rnb: { name: 'R&B slow jam', bpm: 72, swing: 0.18, chords: 'emotional', rows: ['x......x..x.....', '................', '....x.......x...', 'x.x.x.xxx.x.x.x.', '................', 'x.........x.....', '...........x....', '................'] },
  empty: { name: 'Empty (start from scratch)', bpm: null, swing: 0, chords: 'off', rows: Array(8).fill('................') },
};

export function beatsView(app) {
  const { h, toast } = app;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('sa_beat') || 'null'); } catch { saved = null; }
  const fromPreset = (id) => ({ bars: 1, preset: id, swing: PRESETS[id].swing, chords: PRESETS[id].chords, rows: ROW_PADS.map((pad, i) => ({ pad, steps: P(PRESETS[id].rows[i]), mute: false })), drumVol: 0.9, chordVol: 0.6, chordSound: 'pad' });
  let pat = saved?.rows?.length ? saved : fromPreset('boombap');
  pat.bars = pat.bars || 1;
  const total = () => STEPS * pat.bars;
  let page = 0; // which bar the grid shows
  let follow = true;
  const savePat = () => { try { localStorage.setItem('sa_beat', JSON.stringify(pat)); } catch { /* ignore */ } app.changed?.(); };

  // your own sounds on pads (kept in this browser)
  (async () => {
    for (let i = 0; i < PADS.length; i += 1) {
      const b = bufferFromStore(await load(`pad:${i}`));
      if (b) app.customPads.set(i, b);
    }
    drawPads();
  })();

  const barSec = () => (60 / app.settings.bpm) * 4;
  const chordAt = (bar) => {
    const prog = PROGRESSIONS[pat.chords]?.degrees || [];
    return prog.length ? chordOn(prog[bar % prog.length], app.settings.key, app.settings.scale, 48) : null;
  };
  const bassNote = (bar) => {
    const ch = chordAt(bar);
    let n = ch ? ch[0] : 36 + app.settings.key;
    while (n > 40) n -= 12;
    while (n < 28) n += 12;
    return n;
  };

  // ---- one step of the beat (used live and for rendering)
  function playStep(ctx, drums, chords, t, abs) {
    const local = abs % total();
    const bar = Math.floor(abs / STEPS);
    pat.rows.forEach((row, ri) => {
      const v = row.steps[local];
      if (!v || row.mute) return;
      const gr = grooveStep(abs, ri, pat.human || 0);
      playPad(ctx, drums, t + gr.dt, row.pad, app.customPads, { vel: v * gr.k, note: bassNote(bar), chord: chordAt(bar) || undefined, len: 60 / app.settings.bpm });
    });
    if (local % STEPS === 0) {
      const ch = chordAt(bar);
      if (ch) {
        const inst = INSTRUMENTS[pat.chordSound] || INSTRUMENTS.pad;
        for (const m of ch) inst.on(ctx, chords, t, m, 0.7).stop(t + barSec() * 0.97);
      }
    }
  }
  const stepLen = (abs) => (60 / app.settings.bpm / 4) * (abs % 2 === 0 ? 1 + pat.swing : 1 - pat.swing);

  // ---- live sequencer
  let seq = null;
  let raf = 0;
  const liveBus = () => {
    const ctx = audio();
    if (!liveBus.nodes || liveBus.nodes.ctx !== ctx) {
      const drums = ctx.createGain();
      const chords = ctx.createGain();
      drums.connect(liveMaster());
      chords.connect(liveMaster());
      liveBus.nodes = { ctx, drums, chords };
    }
    liveBus.nodes.drums.gain.value = pat.drumVol;
    liveBus.nodes.chords.gain.value = pat.chordVol;
    return liveBus.nodes;
  };
  function start() {
    if (seq) return;
    const ctx = audio();
    const { drums, chords } = liveBus();
    // a private bus so Stop silences long chords right away
    const d = ctx.createGain();
    const c = ctx.createGain();
    d.connect(drums);
    c.connect(chords);
    seq = { abs: 0, next: ctx.currentTime + 0.08, queue: [], d, c, timer: 0 };
    const schedule = () => {
      while (seq && seq.next < ctx.currentTime + 0.12) {
        playStep(ctx, seq.d, seq.c, seq.next, seq.abs);
        seq.queue.push({ t: seq.next, abs: seq.abs });
        seq.next += stepLen(seq.abs);
        seq.abs += 1;
      }
    };
    schedule();
    seq.timer = setInterval(schedule, 25);
    setL(playBtn, 'stop', 'Stop');
    app.lp?.refresh();
    const draw = () => {
      if (!seq) return;
      const nowT = ctx.currentTime;
      while (seq.queue.length > 1 && seq.queue[1].t <= nowT) seq.queue.shift();
      const cur = seq.queue[0];
      if (cur && cur.t <= nowT) {
        const at = cur.abs % total();
        const curPage = Math.floor(at / STEPS);
        if (follow && curPage !== page && pat.bars > 1) { page = curPage; drawGrid(); }
        grid.querySelectorAll('.on-step').forEach((e) => e.classList.remove('on-step'));
        if (curPage === page) grid.querySelectorAll(`[data-step="${at % STEPS}"]`).forEach((e) => e.classList.add('on-step'));
        barOut.textContent = `Playing bar ${curPage + 1} of ${pat.bars}`;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
  }
  function stop() {
    if (!seq) return;
    clearInterval(seq.timer);
    const ctx = audio();
    seq.d.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    seq.c.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    const old = seq;
    setTimeout(() => { old.d.disconnect(); old.c.disconnect(); }, 400);
    seq = null;
    cancelAnimationFrame(raf);
    grid.querySelectorAll('.on-step').forEach((e) => e.classList.remove('on-step'));
    setL(playBtn, 'play', 'Play beat');
    app.lp?.refresh();
    barOut.textContent = '';
  }

  // ---- pads
  let bank = 0; // 0 = bank A (drums), 16 = bank B (FX & musical hits)
  const bankBtns = [['A', 0, 'Bank A — drum kit'], ['B', 16, 'Bank B — FX, 808 slides, stabs, strums'], ['C', 32, 'Bank C — more kicks, snares, hats & percussion'], ['D', 48, 'Bank D — your chops (Song → a clip → Chop to pads)'], ['E', 64, 'Bank E — real instrument hits (taiko, timpani, orchestra hit, steel drum…)'], ['F', 80, 'Bank F — real drum hits from many recorded kits']].map(([label, base, title]) => h('button', {
    type: 'button', class: `ms-bank${base === 0 ? ' on' : ''}`, title,
    onclick: () => {
      bank = base;
      bankBtns.forEach((b, n) => b.classList.toggle('on', n === base / 16));
      if (base === 16) { loadInstrument('grand').catch(() => {}); loadInstrument('brass').catch(() => {}); }
      if (base >= 64) {
        kitNote.textContent = 'Loading real sounds…';
        loadPadBank(base).then((r) => { kitNote.textContent = r.some((x) => x.status === 'rejected') ? 'Some sounds couldn’t download (offline?) — built-in ones play instead.' : ''; });
      }
      if (editing !== null) editing = bank;
      drawPads();
      drawPadEdit();
    },
  }, `Bank ${label}`));
  let editMode = false;
  let editing = null;
  let tapIn = false;
  const padsEl = h('div', { class: 'ms-pads' });
  const padEdit = h('div', { class: 'ms-padedit', hidden: true });
  function hitPad(i, vel = 1) {
    const ctx = audio();
    const nowBar = seq?.queue[0] ? Math.floor(seq.queue[0].abs / STEPS) : 0;
    const opts = { vel, note: bassNote(nowBar), chord: chordAt(nowBar) || undefined };
    playPad(ctx, liveBus().drums, ctx.currentTime, i, app.customPads, opts);
    app.emit?.({ type: 'pad', i, opts, t: ctx.currentTime }); // lets the Song record what you play
    const b = padsEl.children[i - bank];
    b?.classList.remove('hit');
    void b?.offsetWidth;
    b?.classList.add('hit');
    if (tapIn && seq) {
      const row = pat.rows.find((r) => r.pad === i);
      if (!row) { toast(`“${PADS[i].name}” isn’t a row in the beat — change a row’s sound to it first.`); return; }
      // put the hit on the nearest step (perfect timing)
      const tNow = ctx.currentTime;
      const near = seq.queue.reduce((best, q) => (Math.abs(q.t - tNow) < Math.abs(best.t - tNow) ? q : best), seq.queue[0]);
      if (near) { row.steps[near.abs % total()] = 1; savePat(); drawGrid(); }
    }
  }
  function drawPads() {
    padsEl.replaceChildren(...PADS.slice(bank, bank + 16).map((p, j) => {
      const i = j + bank;
      const b = h('button', { type: 'button', class: `ms-pad${app.customPads.has(i) ? ' own' : ''}${editing === i ? ' editing' : ''}`, style: `--c:${p.color}`, 'aria-label': `${p.name} pad (key ${PAD_KEYS[j].toUpperCase()})` },
        h('b', {}, p.name), h('kbd', {}, PAD_KEYS[j].toUpperCase()));
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (editMode) { editing = i; drawPads(); drawPadEdit(); }
        hitPad(i);
      });
      return b;
    }));
  }
  async function recordPad(i, btn) {
    if (!(await app.mic.ensure())) return;
    const ctx = audio();
    const node = await recorderNode(ctx).catch(() => null);
    if (!node) return toast('Recording isn’t supported in this browser.');
    const chunks = [];
    node.port.onmessage = (e) => chunks.push(e.data);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    app.mic.input.connect(node);
    node.connect(sink).connect(ctx.destination);
    btn.disabled = true;
    for (const n of [3, 2, 1]) { btn.textContent = `Get ready… ${n}`; await new Promise((r) => setTimeout(r, 450)); }
    btn.textContent = 'Recording (2 s)…';
    chunks.length = 0;
    await new Promise((r) => setTimeout(r, 2000));
    node.port.postMessage('stop');
    await new Promise((r) => setTimeout(r, 120));
    try { app.mic.input.disconnect(node); } catch { /* gone */ }
    node.disconnect();
    btn.disabled = false;
    setL(btn, 'mic', 'Record 2 s from mic');
    const all = chunks.flatMap((c) => c.d);
    const total = all.reduce((n, a) => n + a.length, 0);
    const data = new Float32Array(total);
    let o = 0;
    for (const a of all) { data.set(a, o); o += a.length; }
    // start where the sound starts
    let peak = 0;
    for (const v of data) peak = Math.max(peak, Math.abs(v));
    if (peak < 0.02) return toast('That was very quiet — try again closer to the mic.');
    let first = data.findIndex((v) => Math.abs(v) > peak * 0.12);
    first = Math.max(0, first - Math.round(ctx.sampleRate * 0.005));
    const buf = new AudioBuffer({ length: total - first, numberOfChannels: 1, sampleRate: ctx.sampleRate });
    buf.copyToChannel(data.subarray(first), 0);
    setPad(i, cleanVoice(buf));
  }
  function setPad(i, buf) {
    if (buf) { app.customPads.set(i, buf); store(`pad:${i}`, bufferToStore(buf)); } else { app.customPads.delete(i); store(`pad:${i}`, undefined); }
    drawPads();
    drawPadEdit();
    hitPad(i);
    app.lp?.refresh();
  }
  function drawPadEdit() {
    padEdit.hidden = !editMode || editing === null;
    if (padEdit.hidden) return;
    const i = editing;
    const file = h('input', { type: 'file', accept: 'audio/*', hidden: true });
    file.addEventListener('change', async () => {
      const f = file.files[0];
      if (!f) return;
      try {
        let buf = await audio().decodeAudioData(await f.arrayBuffer());
        if (buf.duration > 8) { // pads are for short sounds: keep the first 8 s
          const cut = new AudioBuffer({ length: Math.round(8 * buf.sampleRate), numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
          for (let c = 0; c < buf.numberOfChannels; c += 1) cut.copyToChannel(buf.getChannelData(c).subarray(0, cut.length), c);
          buf = cut;
          toast('Long sound: kept the first 8 seconds.');
        }
        setPad(i, buf);
      } catch { toast('Couldn’t read that file. Try a WAV or MP3.'); }
    });
    const recBtn = h('button', { class: 'btn small', type: 'button' }, L('mic', 'Record 2 s from mic'));
    recBtn.addEventListener('click', () => recordPad(i, recBtn));
    padEdit.replaceChildren(...[
      h('b', {}, `Pad ${PAD_KEYS[i % 16].toUpperCase()}: ${PADS[i].name}${app.customPads.has(i) ? ' (your sound)' : ''}`),
      h('button', { class: 'btn small primary', type: 'button', onclick: () => file.click() }, L('folder', 'Load a sound file')),
      recBtn,
      app.customPads.has(i) ? h('button', { class: 'btn small', type: 'button', onclick: () => setPad(i, null) }, L('reset', 'Back to built-in sound')) : null,
      h('button', { class: 'btn small', type: 'button', onclick: () => hitPad(i) }, L('play', 'Test')),
      h('span', { class: 'hint' }, 'Short sounds work best: a shout, an ad-lib (“yeah!”, “skrrt”), a clap, a sample from a song.'),
      file,
    ].filter(Boolean));
  }

  // ---- sequencer grid
  const grid = h('div', { class: 'ms-seq' });
  function drawGrid() {
    for (const row of pat.rows) while (row.steps.length < total()) row.steps.push(0);
    page = Math.min(page, pat.bars - 1);
    drawBars();
    grid.replaceChildren(...pat.rows.map((row, r) => {
      const pick = soundPicker(`Row ${r + 1} sound`);
      pick.value = String(row.pad);
      pick.addEventListener('change', () => { row.pad = Number(pick.value); savePat(); drawGrid(); hitPad(row.pad); });
      const mute = h('button', { type: 'button', class: `ms-tbtn${row.mute ? ' on' : ''}`, title: row.mute ? 'This row is muted — click to hear it again' : 'Mute this row (silence it)', 'aria-label': 'Mute this row', onclick: () => { row.mute = !row.mute; savePat(); drawGrid(); } }, ic(row.mute ? 'mute' : 'volume'));
      const remove = h('button', { type: 'button', class: 'ms-tbtn', title: 'Remove this row', 'aria-label': 'Remove this row', onclick: () => { if (pat.rows.length > 1) { pat.rows.splice(r, 1); savePat(); drawGrid(); } } }, ic('x'));
      const cells = row.steps.slice(page * STEPS, page * STEPS + STEPS).map((v, s0) => {
        const s = page * STEPS + s0;
        return h('button', {
          type: 'button', class: `ms-cell${v >= 1 ? ' full' : v > 0 ? ' soft' : ''}${s0 % 4 === 0 ? ' beat' : ''}`, 'data-step': String(s0),
          style: `--c:${PADS[row.pad].color}`, 'aria-label': `${PADS[row.pad].name} bar ${page + 1} step ${s0 + 1}${v ? ' on' : ''}`,
          onclick: () => { row.steps[s] = v === 0 ? 1 : v === 1 ? 0.55 : 0; savePat(); drawGrid(); if (row.steps[s]) hitPad(row.pad); },
        });
      });
      app.lp?.refresh();
      return h('div', { class: 'ms-seq-row' }, h('div', { class: 'ms-seq-head' }, mute, pick, remove), h('div', { class: 'ms-seq-cells' }, ...cells));
    }), pat.rows.length < 16
      ? h('button', { type: 'button', class: 'btn small ms-addrow', onclick: () => { pat.rows.push({ pad: 1, steps: Array(total()).fill(0), mute: false }); savePat(); drawGrid(); } }, L('plus', 'Add a sound row'))
      : '');
  }
  // one dropdown of every sound, grouped by type
  function soundPicker(label) {
    const groups = {};
    PADS.forEach((p, i) => (groups[p.cat || 'Other'] ||= []).push([i, app.customPads.has(i) ? `${p.name} (your sound)` : p.name]));
    return h('select', { 'aria-label': label }, ...Object.entries(groups).map(([g, list]) => h('optgroup', { label: g }, ...list.map(([i, n]) => h('option', { value: String(i) }, n)))));
  }
  // pattern length: 1–8 bars, one page per bar
  const barsEl = h('div', { class: 'ms-barpages' });
  function addBar() {
    const n = total();
    for (const row of pat.rows) {
      const copy = row.steps.slice(page * STEPS, page * STEPS + STEPS); // starts as a copy, so you only change a little
      row.steps = [...row.steps.slice(0, n), ...copy];
    }
    pat.bars += 1;
    page = pat.bars - 1;
    savePat();
    drawGrid();
  }
  function removeBar() {
    for (const row of pat.rows) row.steps.splice(page * STEPS, STEPS);
    pat.bars -= 1;
    savePat();
    drawGrid();
  }
  function drawBars() {
    const followBox = h('input', { type: 'checkbox' });
    followBox.checked = follow;
    followBox.addEventListener('change', () => { follow = followBox.checked; });
    barsEl.replaceChildren(...[
      h('span', { class: 'muted small' }, `Pattern: ${pat.bars} bar${pat.bars > 1 ? 's' : ''}`),
      h('span', { class: 'ms-banks' }, ...Array.from({ length: pat.bars }, (_, b) => h('button', {
        type: 'button', class: `ms-bank${b === page ? ' on' : ''}`, title: `Edit bar ${b + 1}`,
        onclick: () => { page = b; follow = false; drawGrid(); },
      }, `Bar ${b + 1}`))),
      pat.bars < 8 ? h('button', { type: 'button', class: 'btn small', title: 'Make the pattern longer — the new bar starts as a copy of this one', onclick: addBar }, L('plus', 'Add bar')) : null,
      pat.bars > 1 ? h('button', { type: 'button', class: 'btn small', title: 'Remove the bar you are looking at', onclick: removeBar }, L('minus', 'Remove bar')) : null,
      pat.bars > 1 ? h('label', { class: 'check' }, followBox, 'Follow while playing') : null,
    ].filter(Boolean));
  }

  function surprise() {
    const rnd = (p) => Math.random() < p;
    const rows = pat.rows;
    // same idea in every bar, with a little fill in the last bar
    const steps = (fn) => Array.from({ length: total() }, (_, s) => fn(s % STEPS, s >= total() - STEPS && pat.bars > 1));
    if (rows[0]) rows[0].steps = steps((s) => (s === 0 ? 1 : s % 2 === 0 && rnd(0.25) ? 1 : 0));
    if (rows[1]) rows[1].steps = steps((s) => (s === 4 || s === 12 ? 1 : rnd(0.05) ? 0.55 : 0));
    if (rows[2]) rows[2].steps = steps((s) => (s === 12 || (s === 4 && rnd(0.5)) ? 1 : 0));
    const roll = rnd(0.5);
    if (rows[3]) rows[3].steps = steps((s, last) => (s % 2 === 0 ? 1 : (roll || last) && s > 8 && rnd(0.5) ? 0.55 : 0));
    if (rows[4]) rows[4].steps = steps((s) => (s === 14 && rnd(0.6) ? 1 : 0));
    if (rows[5]) rows[5].steps = (rows[0]?.steps || []).map((v) => (v && rnd(0.8) ? 1 : 0));
    if (rows[6]) rows[6].steps = steps((s) => (s % 4 === 3 && rnd(0.3) ? 0.55 : 0));
    if (rows[7]) rows[7].steps = steps(() => (rnd(0.35) ? 0.55 : 0));
    const progs = Object.keys(PROGRESSIONS).filter((k) => k !== 'off');
    pat.chords = progs[Math.floor(Math.random() * progs.length)];
    chordSel.value = pat.chords;
    savePat();
    drawGrid();
    toast('New variation — keep pressing until you like one.');
  }

  // ---- render offline (for Add to song / download)
  async function renderBars(bars) {
    await Promise.allSettled(pat.rows.map((r) => PADS[r.pad]?.load?.()).filter(Boolean)); // real sounds in the file too
    const len = bars * barSec() + 2;
    const ctx = offline(len);
    const out = makeOut(ctx);
    const d = ctx.createGain();
    const c = ctx.createGain();
    d.gain.value = pat.drumVol;
    c.gain.value = pat.chordVol;
    d.connect(out);
    c.connect(out);
    let t = 0;
    for (let abs = 0; abs < bars * STEPS; abs += 1) {
      playStep(ctx, d, c, t, abs);
      t += stepLen(abs);
    }
    return ctx.startRendering();
  }

  // ---- controls
  const playBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => (seq ? stop() : start()) }, L('play', 'Play beat'));
  const barOut = h('span', { class: 'muted small' });
  const presetSel = h('select', { 'aria-label': 'Beat style' }, h('option', { value: '' }, 'Choose a ready beat…'), ...Object.entries(PRESETS).map(([id, p]) => h('option', { value: id }, `${p.name}${p.bpm ? ` · ${p.bpm} BPM` : ''}`)));
  presetSel.addEventListener('change', () => {
    const id = presetSel.value;
    if (!id) return;
    const keep = { drumVol: pat.drumVol, chordVol: pat.chordVol, chordSound: pat.chordSound };
    pat = { ...fromPreset(id), ...keep };
    if (PRESETS[id].bpm) app.set({ bpm: PRESETS[id].bpm });
    chordSel.value = pat.chords;
    swing.value = String(pat.swing);
    human.value = String(pat.human || 0);
    savePat();
    drawGrid();
    presetSel.value = '';
    if (!seq) start();
  });
  const chordSel = h('select', { 'aria-label': 'Chord loop' }, ...Object.entries(PROGRESSIONS).map(([id, p]) => h('option', { value: id }, p.name)));
  chordSel.value = pat.chords;
  chordSel.addEventListener('change', () => { pat.chords = chordSel.value; savePat(); });
  const chordSound = h('select', { 'aria-label': 'Chord sound' }, ...['sf_rhodes', 'sf_grand', 'sf_strings', 'sf_warmpad', 'sf_nylon', 'sf_choir', 'sf_vibes', 'pad', 'piano', 'epiano', 'organ', 'pluck', 'bell'].map((id) => h('option', { value: id }, INSTRUMENTS[id].name)));
  chordSound.value = pat.chordSound || 'pad';
  const loadChordSound = () => { const sid = INSTRUMENTS[pat.chordSound]?.sampled; if (sid) loadInstrument(sid).catch(() => toast('Couldn’t download that sound — using a built-in one.')); };
  chordSound.addEventListener('change', () => { pat.chordSound = chordSound.value; savePat(); loadChordSound(); });
  loadChordSound();
  const swing = h('input', { type: 'range', min: '0', max: '0.4', step: '0.02', value: String(pat.swing), 'aria-label': 'Swing / groove' });
  swing.addEventListener('input', () => { pat.swing = Number(swing.value); savePat(); });
  const human = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(pat.human || 0), 'aria-label': 'Humanize', title: 'Tiny timing and loudness differences on every hit, like a real drummer (0 = robot-perfect)' });
  human.addEventListener('input', () => { pat.human = Number(human.value); savePat(); });
  const vol = (key, label, reset, help) => {
    const r = h('input', { type: 'range', min: '0', max: '1.2', step: '0.05', value: String(pat[key] ?? 0.8), 'aria-label': label });
    r.addEventListener('input', () => { pat[key] = Number(r.value); savePat(); liveBus(); });
    return knob(r, { label, reset, size: 40, format: (v) => (v <= 0 ? 'Off' : String(Math.round((v / 1.2) * 100))), help });
  };
  const pctOf = (max) => (v) => `${Math.round((v / max) * 100)}%`;
  const barsSel = h('select', { 'aria-label': 'How many bars' }, ...[4, 8, 16, 32, 64].map((n) => h('option', { value: String(n) }, `${n} bars (${Math.round(n * barSec())} s)`)));
  barsSel.value = '16';
  app.onChange((p) => { if ('bpm' in p) [...barsSel.options].forEach((o) => { o.textContent = `${o.value} bars (${Math.round(Number(o.value) * barSec())} s)`; }); });
  const tapToggle = h('input', { type: 'checkbox' });
  tapToggle.addEventListener('change', () => { tapIn = tapToggle.checked; if (tapIn && !seq) start(); });
  const editToggle = h('button', { class: 'btn small', type: 'button' }, L('palette', 'Change sounds'));
  editToggle.addEventListener('click', () => {
    editMode = !editMode;
    editing = editMode ? bank : null;
    setL(editToggle, editMode ? 'check' : 'palette', editMode ? 'Done changing sounds' : 'Change sounds');
    editToggle.classList.toggle('primary', editMode);
    drawPads();
    drawPadEdit();
  });

  // drag this onto the Song timeline to drop the beat exactly there
  const dragChip = h('div', { class: 'ms-dragbeat', draggable: 'true', title: 'Drag onto the song timeline' }, ic('layers'), h('span', {}, 'Drag this beat into your song'));
  dragChip.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('application/x-sa-beat', barsSel.value);
    e.dataTransfer.setData('text/plain', 'beat');
    e.dataTransfer.effectAllowed = 'copy';
    app.dragging = 'beat';
  });
  dragChip.addEventListener('dragend', () => { app.dragging = null; });
  const seqPanel = h('div', { class: 'panel' },
      h('div', { class: 'ms-transport' }, playBtn, presetSel,
        h('button', { class: 'btn small', type: 'button', onclick: surprise, title: 'Make a random variation' }, L('dice', 'Surprise me')),
        h('button', { class: 'btn small', type: 'button', onclick: () => { pat.rows.forEach((r) => { r.steps = Array(total()).fill(0); }); savePat(); drawGrid(); } }, 'Clear'),
        barOut),
      h('p', { class: 'hint' }, 'Each row is one sound, each square a 16th of a bar (4 squares = 1 beat). Tap a square to add a hit, tap again for a softer hit, again to remove. Need it longer? “Add bar” (up to 8 bars, each one different), and “Song length” repeats it up to 64 bars (about 3 minutes). In Song you can also Duplicate or drag the beat as often as you like.'),
      barsEl,
      grid,
      h('div', { class: 'ms-beat-opts' },
        h('label', {}, L('piano', 'Chords'), chordSel, chordSound),
        h('div', { class: 'kn-row ms-beat-knobs' },
          knob(swing, { label: 'Swing', format: pctOf(0.4), size: 40, help: 'Makes the beat bounce. 0% = straight and stiff (pop, trap). Turn it up for a laid-back, shuffling groove (boom bap, lo-fi, R&B). Every second little step is played a bit late.' }),
          knob(human, { label: 'Humanize', format: pctOf(1), size: 40, help: 'Makes the drums sound played by a person instead of a robot: every hit is a tiny bit early / late and softer / louder. 0% = perfectly exact. 20–40% sounds natural.' }),
          vol('drumVol', 'Drums', 0.9, 'Volume of the drums in this beat. 0 = off, 75 = normal, 100 = loudest. Double-click to go back to normal.'),
          vol('chordVol', 'Chords', 0.6, 'Volume of the chord loop under the drums. 0 = off, 50 = normal, 100 = loudest. Pick the chords on the left; “Off” there = no chords at all.'))),
      h('div', { class: 'ms-export' },
        h('label', { title: 'Your pattern (1–8 bars) repeats until it fills this length' }, 'Song length ', barsSel),
        h('button', {
          class: 'btn primary', type: 'button',
          onclick: async (e) => {
            e.target.disabled = true;
            try {
              const buf = await renderBars(Number(barsSel.value));
              stop();
              const empty = !app.song.songEnd();
              app.song.addBuffer(buf, { name: `Beat ${NOTE_NAMES[app.settings.key]}${app.settings.scale === 'minor' ? 'm' : ''} ${app.settings.bpm}`, kind: 'beat', at: empty ? 0 : Math.round(app.song.position() / ((60 / app.settings.bpm) * 4)) * ((60 / app.settings.bpm) * 4) });
              toast('Beat added to your song. Now record over it!');
              app.go('song');
            } finally { e.target.disabled = false; }
          },
        }, L('plus', 'Add to song')),
        h('button', {
          class: 'btn', type: 'button',
          onclick: async (e) => {
            e.target.disabled = true;
            try {
              const { encodeWav } = await import('./engine.js');
              const wav = encodeWav(await renderBars(Number(barsSel.value)));
              const a = h('a', { href: URL.createObjectURL(wav), download: `beat-${app.settings.bpm}bpm.wav` });
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 30000);
            } finally { e.target.disabled = false; }
          },
        }, L('download', 'Download beat')),
        dragChip));
  // real recorded drum kit for kick / snare / hats / toms
  const kitSel = h('select', { 'aria-label': 'Drum kit', title: 'Real recorded drums for Kick, Snare, Hi-hat, Open hat and Toms. Downloaded once, then kept in this browser.' },
    ...Object.entries(KITS).map(([id, k]) => h('option', { value: id }, k.name)));
  kitSel.value = KITS[app.settings.kit] ? app.settings.kit : 'acoustic';
  const kitNote = h('span', { class: 'muted small', role: 'status' });
  kitSel.addEventListener('change', async () => {
    app.set({ kit: kitSel.value });
    kitNote.textContent = KITS[kitSel.value].dir ? 'Loading real drums…' : '';
    const ok = await loadKit(kitSel.value);
    kitNote.textContent = ok ? '' : 'Couldn’t download the kit — using the built-in drums.';
    if (ok) hitPad(0);
  });
  const padsPanel = h('div', { class: 'panel' },
      h('div', { class: 'ms-transport' }, h('h3', {}, L('grid', 'Pads')), h('span', { class: 'ms-banks' }, ...bankBtns), editToggle,
        h('label', { class: 'ms-kit' }, L('drum', 'Kit'), kitSel, kitNote),
        h('label', { class: 'check', title: 'While the beat plays, pads you hit are saved into the pattern, on time' }, tapToggle, 'Tap into the beat (saves your pad hits into the pattern)')),
      h('p', { class: 'hint' }, 'Tap the pads or use your keyboard: 1 2 3 4 / Q W E R / A S D F / Z X C V. 808 bass and Chord stab follow the song key.'),
      h('div', { class: 'ms-padrig' }, padsEl),
      padEdit);
  const lpPanel = h('div', { class: 'panel' }, launchpadPanel(app));
  const el = h('div', { class: 'ms-beats' }, seqPanel, padsPanel, lpPanel);
  drawGrid();
  drawPads();
  return {
    el,
    key(e) {
      const k = e.key.toLowerCase();
      if (e.repeat) return;
      const i = PAD_KEYS.indexOf(k) < 0 ? -1 : PAD_KEYS.indexOf(k) + bank;
      if (i >= 0 && !e.ctrlKey && !e.metaKey) { e.preventDefault(); hitPad(i); } else if (k === ' ') { e.preventDefault(); if (seq) stop(); else start(); }
    },
    hide: stop,
    show() { el.replaceChildren(seqPanel, padsPanel, lpPanel); }, // parts may have been lent to the Song's dock
    api: {
      getPattern: () => JSON.parse(JSON.stringify(pat)),
      setPattern(p) {
        if (!p?.rows?.length) return;
        stop();
        pat = { ...fromPreset('empty'), ...p };
        page = 0;
        try { localStorage.setItem('sa_beat', JSON.stringify(pat)); } catch { /* ignore */ }
        chordSel.value = pat.chords;
        swing.value = String(pat.swing);
        human.value = String(pat.human || 0);
        drawGrid();
      },
      parts: { seqPanel, padsPanel },
      loadPreset(id) {
        if (!PRESETS[id]) return;
        stop();
        const keep = { drumVol: pat.drumVol, chordVol: pat.chordVol, chordSound: pat.chordSound };
        pat = { ...fromPreset(id), ...keep, chords: 'off' }; // the template brings its own chords
        page = 0;
        chordSel.value = pat.chords;
        swing.value = String(pat.swing);
        human.value = String(pat.human || 0);
        savePat();
        drawGrid();
      },
      renderBeat: (bars) => renderBars(bars || Number(barsSel.value)),
      beatName: () => `Beat ${NOTE_NAMES[app.settings.key]}${app.settings.scale === 'minor' ? 'm' : ''} ${app.settings.bpm}`,
      key: (e) => { const j = PAD_KEYS.indexOf(e.key.toLowerCase()); const i = j < 0 ? -1 : j + bank; if (i >= 0 && !e.repeat && !e.ctrlKey && !e.metaKey) { e.preventDefault(); hitPad(i); return true; } return false; },
      pad: hitPad,
      set: (patch) => { Object.assign(pat, patch); savePat(); liveBus(); },
      toggle: () => (seq ? stop() : start()),
      playing: () => Boolean(seq),
      rows: () => pat.rows,
      mute: (r) => { if (pat.rows[r]) { pat.rows[r].mute = !pat.rows[r].mute; savePat(); drawGrid(); } },
    },
  };
}
