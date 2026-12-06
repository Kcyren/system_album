// DJ: a two-deck controller. Each deck has a spinning record (drag it to scratch),
// waveform, tempo (BPM) + key, play / cue, 4 hot cues, beat loops, a tempo fader and
// Sync. The mixer in the middle has gain, 3-band EQ with kills, filter and echo knobs,
// channel faders with level meters, a crossfader, master and "Record mix".
// Every section has a "!" button that explains what it does.
import { audio, liveMaster, analyseSong, wavePeaks, recorderNode, encodeWav, NOTE_NAMES } from './engine.js';
import { L, ic, setL } from './icons.js';

const fmt = (t) => `${Math.floor(Math.max(0, t) / 60)}:${String(Math.floor(Math.max(0, t) % 60)).padStart(2, '0')}`;
const HOT_COLORS = ['#ff5d73', '#5b86ff', '#7ee0a1', '#ffd36b'];
const SEC_PER_TURN = 1.8; // a 33⅓ rpm record: one turn = 1.8 s of music

// ---- "!" explanations
const HELP = {
  load: 'Put a song on this deck: a file from your computer / phone, or “My song” (what you are making in the Song tab). The studio finds its tempo (BPM) and key. If the BPM looks wrong, type the right one — SYNC needs it. You can also drag a file onto the deck.',
  wave: 'Top: the song scrolling past the white line (= now). Thin lines are beats, thick lines are bars, so you can see when two songs line up. Drag it left / right to move. Bottom: the whole song — click anywhere to jump there. Orange line = cue, coloured marks = hot cues, green = loop.',
  platter: 'The record spins while the deck plays. Drag it round like a real turntable to scratch or to move the song a little; when you let go it carries on. The light ring shows how far into the song you are.',
  transport: 'PLAY starts / pauses (keys: A for deck A, L for deck B). CUE: while stopped it remembers this spot; while playing it jumps back there and stops — use it to find the start of a song. SYNC makes this deck the same tempo as the other deck and lines up the beats. ‹ › nudge it a moment slower / faster to line up beats by ear.',
  hot: 'Four bookmarks. Tap an empty pad to save the spot that is playing now; tap a lit pad to jump there instantly. To remove one: press and hold it, tap the small ×, or switch on “Delete cues” and tap it.',
  loop: 'Repeats the next 1, 2, 4, 8 or 16 beats over and over — for build-ups, or to make an intro longer while you get the next song ready. Tap the same number again to let the song play on.',
  tempo: 'Makes this song faster (up) or slower (down), up to 16 %, so its beats match the other deck. The readout shows the new BPM. Double-click the fader to go back to normal speed.',
  eq: 'GAIN sets how loud the song comes in. HIGH / MID / LOW turn the treble (hi-hats), the middle (vocals) and the bass up or down. KILL cuts that part completely. Classic mix: bring the new song in with its LOW killed, then swap the bass on the drop.',
  fx: 'FILTER: turn left for a muffled, underwater sound (low-pass), right for a thin, radio sound (high-pass); straight up = off. ECHO: an echo in time with the beat — turn it up on the last word or beat before a change.',
  fader: 'Channel fader: the volume of this deck. The lights next to it show its level — keep it out of the red.',
  xf: 'Crossfader: slide left to hear deck A, right for deck B, the middle plays both. Slide it slowly across to blend from one song into the next. Double-click = middle.',
  master: 'Master: the volume of the whole mix. RECORD MIX records everything you play; afterwards add it to your song or download it as a WAV.',
};

// ---- small parts: info bubble, knob, LED meter
let tipEl = null;
function info(h, key) {
  const b = h('button', { type: 'button', class: 'dj-help', 'aria-label': 'What is this?', title: 'What is this?' }, '!');
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (tipEl?.dataset.key === key && tipEl.isConnected) { tipEl.remove(); return; }
    tipEl?.remove();
    tipEl = h('div', { class: 'dj-tip', role: 'tooltip', 'data-key': key }, HELP[key],
      h('button', { type: 'button', class: 'dj-tip-x', 'aria-label': 'Close', onclick: () => tipEl.remove() }, ic('x')));
    document.body.append(tipEl);
    const r = b.getBoundingClientRect();
    const w = Math.min(320, innerWidth - 16);
    tipEl.style.width = `${w}px`;
    tipEl.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    const below = r.bottom + 8 + tipEl.offsetHeight < innerHeight;
    tipEl.style.top = `${below ? r.bottom + 8 + scrollY : r.top - tipEl.offsetHeight - 8 + scrollY}px`;
    tipEl.classList.toggle('up', !below);
  });
  return b;
}
const closeTip = (e) => { if (tipEl && !tipEl.contains(e.target)) tipEl.remove(); };
document.addEventListener('pointerdown', closeTip);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') tipEl?.remove(); });

// a rotary knob: drag up / down (or use the mouse wheel / arrow keys), double-click = reset
function knob(h, { label, min, max, step = 0.01, value, def = value, onInput, title, color = '#9db4ff', bipolar = false, size = 'm' }) {
  let v = value;
  const cap = h('span', { class: 'dj-knob-cap' }, h('i', { class: 'dj-knob-dot' }));
  const el = h('div', { class: `dj-knob3d ${size}${bipolar ? ' bi' : ''}`, role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': String(min), 'aria-valuemax': String(max), title: `${title || label} (drag up / down · double-click: reset)`, style: `--kc:${color}` },
    h('span', { class: 'dj-knob-ring' }), cap);
  const wrap = h('label', { class: 'dj-knobwrap' }, el, h('span', { class: 'dj-knob-label' }, label));
  const show = () => {
    const p = (v - min) / (max - min);
    el.style.setProperty('--p', p.toFixed(4));
    el.style.setProperty('--a', `${-135 + p * 270}deg`);
    // centre-zero knobs (EQ, filter): the light grows left or right from the top
    const off = (p - 0.5) * 270;
    el.style.setProperty('--s', `${Math.min(0, off)}deg`);
    el.style.setProperty('--w', `${Math.abs(off)}deg`);
    el.setAttribute('aria-valuenow', String(Math.round(v * 100) / 100));
  };
  const set = (nv) => {
    nv = Math.min(max, Math.max(min, Math.round(nv / step) * step));
    if (Math.abs(nv - v) < 1e-9) return;
    v = nv;
    show();
    onInput(v);
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.focus();
    const y0 = e.clientY;
    const v0 = v;
    const mv = (ev) => set(v0 + ((y0 - ev.clientY) / (ev.shiftKey ? 600 : 160)) * (max - min));
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  el.addEventListener('wheel', (e) => { e.preventDefault(); set(v - Math.sign(e.deltaY) * (max - min) / 40); }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'ArrowUp' || k === 'ArrowRight') set(v + (max - min) / 40);
    else if (k === 'ArrowDown' || k === 'ArrowLeft') set(v - (max - min) / 40);
    else if (k === 'Home') set(def);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  el.addEventListener('dblclick', () => set(def));
  show();
  wrap.setValue = (nv) => { v = nv; show(); };
  return wrap;
}
function ledMeter(h) {
  return h('i', { class: 'dj-led', 'aria-hidden': 'true' }, ...Array.from({ length: 12 }, (_, i) => h('b', { class: i >= 10 ? 'r' : i >= 7 ? 'y' : 'g' })));
}

// read the cover picture out of an MP3 (ID3v2 "APIC") so the record shows the real artwork
async function coverOf(file) {
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return null; // "ID3"
    const ver = head[3];
    const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
    const tag = new Uint8Array(await file.slice(10, 10 + Math.min(size, 8e6)).arrayBuffer());
    let p = 0;
    while (p + 10 < tag.length) {
      const id = String.fromCharCode(tag[p], tag[p + 1], tag[p + 2], tag[p + 3]);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const fs = ver >= 4 ? ((tag[p + 4] & 0x7f) << 21) | ((tag[p + 5] & 0x7f) << 14) | ((tag[p + 6] & 0x7f) << 7) | (tag[p + 7] & 0x7f)
        : (tag[p + 4] << 24) | (tag[p + 5] << 16) | (tag[p + 6] << 8) | tag[p + 7];
      if (fs <= 0) break;
      if (id === 'APIC') {
        const f = tag.subarray(p + 10, p + 10 + fs);
        const enc = f[0];
        let i = 1;
        let mime = '';
        while (i < f.length && f[i]) mime += String.fromCharCode(f[i++]);
        i += 2; // end of mime + picture type
        if (enc === 1 || enc === 2) { while (i + 1 < f.length && (f[i] || f[i + 1])) i += 2; i += 2; } else { while (i < f.length && f[i]) i += 1; i += 1; }
        const blob = new Blob([f.subarray(i)], { type: /png/i.test(mime) ? 'image/png' : 'image/jpeg' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
        return img;
      }
      p += 10 + fs;
    }
  } catch { /* no cover */ }
  return null;
}

export function djView(app) {
  const { h, toast } = app;
  let nodes = null; // built on first use (audio needs a click first)
  const graph = () => {
    if (nodes) return nodes;
    const ctx = audio();
    const out = ctx.createGain();
    out.gain.value = 0.9;
    out.connect(liveMaster());
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    out.connect(an);
    nodes = { ctx, out, an };
    for (const d of decks) d.build(ctx, out);
    applyXf();
    return nodes;
  };

  // ------------------------------------------------------------ one deck
  function deck(id, color) {
    const d = {
      id, color, buffer: null, peaks: null, name: '', bpm: 0, key: '', cover: null,
      rate: 1, playing: false, offset: 0, startedAt: 0, src: null, loop: null, cue: 0, hot: [null, null, null, null],
      n: null, delMode: false,
    };
    d.build = (ctx, out) => {
      const trim = ctx.createGain();
      const lo = ctx.createBiquadFilter(); lo.type = 'lowshelf'; lo.frequency.value = 220;
      const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.7;
      const hi = ctx.createBiquadFilter(); hi.type = 'highshelf'; hi.frequency.value = 4000;
      const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 22000; filt.Q.value = 0.9;
      const fader = ctx.createGain();
      const xf = ctx.createGain();
      const echo = ctx.createDelay(2);
      const fb = ctx.createGain(); fb.gain.value = 0.45;
      const send = ctx.createGain(); send.gain.value = 0;
      const an = ctx.createAnalyser(); an.fftSize = 512;
      trim.connect(lo).connect(mid).connect(hi).connect(filt).connect(fader).connect(xf).connect(out);
      fader.connect(an);
      filt.connect(send).connect(echo).connect(fb).connect(echo);
      echo.connect(xf);
      d.n = { trim, lo, mid, hi, filt, fader, xf, echo, fb, send, an };
      d.applyAll();
    };
    d.pos = () => {
      if (!d.playing) return d.offset;
      let p = d.offset + (nodes.ctx.currentTime - d.startedAt) * d.rate;
      if (d.loop && p > d.loop.b) p = d.loop.a + ((p - d.loop.a) % (d.loop.b - d.loop.a));
      return Math.min(p, d.buffer?.duration || 0);
    };
    d.start = () => {
      if (!d.buffer) return;
      const { ctx } = graph();
      if (d.offset >= d.buffer.duration - 0.05) d.offset = 0;
      const s = ctx.createBufferSource();
      s.buffer = d.buffer;
      s.playbackRate.value = d.rate;
      if (d.loop) { s.loop = true; s.loopStart = d.loop.a; s.loopEnd = d.loop.b; }
      s.connect(d.n.trim);
      s.start(0, d.offset);
      s.onended = () => { if (d.src === s) { d.offset = d.pos(); d.playing = false; d.src = null; d.draw(); } };
      d.src = s;
      d.startedAt = ctx.currentTime;
      d.playing = true;
      d.draw();
    };
    d.halt = () => {
      if (!d.playing) return;
      d.offset = d.pos();
      const s = d.src;
      d.src = null;
      d.playing = false;
      try { s.stop(); } catch { /* done */ }
      d.draw();
    };
    d.toggle = () => {
      if (!d.buffer) { toast(`Load a song on deck ${d.id} first.`); return; }
      if (d.playing) d.halt(); else d.start();
    };
    d.seek = (t) => { const was = d.playing; d.halt(); d.offset = Math.max(0, Math.min(t, (d.buffer?.duration || 0) - 0.05)); if (d.loop && (d.offset < d.loop.a || d.offset > d.loop.b)) d.loop = null; if (was) d.start(); d.draw(); };
    d.setRate = (r) => {
      if (d.playing) { d.offset = d.pos(); d.startedAt = nodes.ctx.currentTime; d.src.playbackRate.setValueAtTime(r, nodes.ctx.currentTime); }
      d.rate = r;
      d.ui.tempo.value = String(Math.round((r - 1) * 1000) / 10);
      d.ui.tempoOut.replaceChildren(h('b', {}, d.bpm ? (d.bpm * r).toFixed(1) : '—'), h('small', {}, `BPM · ${r >= 1 ? '+' : ''}${((r - 1) * 100).toFixed(1)}%`));
    };
    d.beat = () => 60 / (d.bpm || 120);
    d.setLoop = (beats) => {
      if (!d.buffer) return;
      if (d.loop?.beats === beats) { d.offset = d.pos(); d.loop = null; if (d.playing) { d.halt(); d.start(); } d.draw(); return; }
      const p = d.pos();
      const a = d.loop ? d.loop.a : p;
      d.loop = { a, b: Math.min(d.buffer.duration, a + beats * d.beat()), beats };
      d.offset = Math.max(a, Math.min(p, d.loop.b - 0.01));
      if (d.playing) { d.halt(); d.start(); }
      d.draw();
    };
    d.cueBtn = () => { if (!d.buffer) return; if (d.playing) { d.halt(); d.seek(d.cue); } else d.cue = d.pos(); d.draw(); };
    d.hotCue = (i, clear) => {
      if (!d.buffer) return;
      if (clear || (d.delMode && d.hot[i] !== null)) { d.hot[i] = null; toast(`Hot cue ${i + 1} removed.`); }
      else if (d.hot[i] === null) d.hot[i] = d.pos();
      else { d.seek(d.hot[i]); if (!d.playing) d.start(); }
      d.draw();
    };
    d.sync = () => {
      const o = decks.find((x) => x !== d);
      if (!d.bpm || !o.bpm) return toast('Both decks need a BPM to sync (type it in if it wasn’t found).');
      let target = o.bpm * o.rate;
      // match half / double time if closer
      for (const k of [0.5, 2]) if (Math.abs(target * k - d.bpm) < Math.abs(target - d.bpm)) target *= k;
      d.setRate(Math.max(0.5, Math.min(1.5, target / d.bpm)));
      // line up the beats: same place inside the beat as the other deck
      if (d.playing && o.playing) {
        const pa = (d.pos() / d.beat()) % 1;
        const pb = (o.pos() / o.beat()) % 1;
        let diff = pb - pa;
        if (diff > 0.5) diff -= 1;
        if (diff < -0.5) diff += 1;
        d.seek(d.pos() + diff * d.beat());
      }
      toast(`Deck ${d.id} synced to ${(d.bpm * d.rate).toFixed(1)} BPM.`);
    };
    d.nudge = (dir) => {
      if (!d.playing) return;
      const r = d.rate;
      d.setRate(r * (1 + 0.04 * dir));
      setTimeout(() => d.setRate(r), 250);
    };
    // knob/fader values (kept when the audio graph is rebuilt)
    d.v = { trim: 1, lo: 0, mid: 0, hi: 0, kill: { lo: false, mid: false, hi: false }, filter: 0, vol: 0.9, echo: 0 };
    d.applyAll = () => {
      if (!d.n) return;
      const { ctx } = nodes;
      const tc = (p, v) => p.setTargetAtTime(v, ctx.currentTime, 0.015);
      tc(d.n.trim.gain, d.v.trim);
      tc(d.n.lo.gain, d.v.kill.lo ? -40 : d.v.lo);
      tc(d.n.mid.gain, d.v.kill.mid ? -40 : d.v.mid);
      tc(d.n.hi.gain, d.v.kill.hi ? -40 : d.v.hi);
      const f = d.v.filter;
      if (f < -0.02) { d.n.filt.type = 'lowpass'; tc(d.n.filt.frequency, 20000 * (100 / 20000) ** -f); }
      else if (f > 0.02) { d.n.filt.type = 'highpass'; tc(d.n.filt.frequency, 20 * (6000 / 20) ** f); }
      else { d.n.filt.type = 'lowpass'; tc(d.n.filt.frequency, 22000); }
      tc(d.n.fader.gain, d.v.vol);
      tc(d.n.send.gain, d.v.echo * 0.8);
      d.n.echo.delayTime.setTargetAtTime(Math.min(1.9, d.beat() * 0.75 / d.rate), ctx.currentTime, 0.05);
    };

    // ---- UI: header
    const fileIn = h('input', { type: 'file', accept: 'audio/*,video/mp4', hidden: true });
    fileIn.addEventListener('change', async () => { const f = fileIn.files[0]; fileIn.value = ''; if (f) await d.loadFile(f); });
    const title = h('b', { class: 'dj-title' }, 'No song loaded');
    const keyOut = h('span', { class: 'dj-chip' }, 'Key —');
    const bpmIn = h('input', { type: 'number', min: '50', max: '220', step: '0.1', placeholder: '—', 'aria-label': `Deck ${id} BPM`, title: 'Tempo of this song (fix it if it was guessed wrong)' });
    bpmIn.addEventListener('change', () => { d.bpm = Number(bpmIn.value) || 0; d.setRate(d.rate); d.applyAll(); d.draw(); });
    const timeOut = h('span', { class: 'dj-time' }, '0:00');
    const remainOut = h('span', { class: 'dj-remain' }, '-0:00');

    // ---- waveforms (with a clear empty state instead of a black box)
    const over = h('canvas', { class: 'dj-over', height: '44' });
    const zoom = h('canvas', { class: 'dj-zoom', height: '96' });
    const empty = h('div', { class: 'dj-empty' },
      h('span', { class: 'dj-empty-ic' }, ic('import')),
      h('b', {}, `Deck ${id} is empty`),
      h('span', {}, 'Drop a song here, or'),
      h('span', { class: 'dj-empty-btns' },
        h('button', { class: 'btn small primary', type: 'button', onclick: () => fileIn.click() }, L('folder', 'Load file')),
        h('button', { class: 'btn small', type: 'button', onclick: () => loadSong() }, L('music', 'My song'))));
    const waveBox = h('div', { class: 'dj-wavebox' }, zoom, over, empty);
    over.addEventListener('pointerdown', (e) => { if (!d.buffer) return; const r = over.getBoundingClientRect(); d.seek(((e.clientX - r.left) / r.width) * d.buffer.duration); });
    // drag the zoomed waveform like a record
    zoom.addEventListener('pointerdown', (e) => {
      if (!d.buffer) return;
      zoom.setPointerCapture(e.pointerId);
      const was = d.playing;
      d.halt();
      let x0 = e.clientX;
      const mv = (ev) => { d.offset = Math.max(0, Math.min(d.buffer.duration, d.offset - ((ev.clientX - x0) / zoom.clientWidth) * 8)); x0 = ev.clientX; d.draw(); };
      const up = () => { zoom.removeEventListener('pointermove', mv); if (was) d.start(); };
      zoom.addEventListener('pointermove', mv);
      zoom.addEventListener('pointerup', up, { once: true });
    });

    // ---- the record (platter): drawn once, then turned every frame
    const plat = h('canvas', { class: 'dj-platter', 'aria-label': `Deck ${id} record — drag to scratch`, role: 'img' });
    const arm = h('div', { class: 'dj-arm', 'aria-hidden': 'true' }, h('i', { class: 'dj-arm-base' }), h('i', { class: 'dj-arm-rod' }), h('i', { class: 'dj-arm-head' }));
    const ringEl = h('div', { class: 'dj-ring', 'aria-hidden': 'true' });
    const platWrap = h('div', { class: 'dj-platwrap' }, h('div', { class: 'dj-platbase' }), ringEl, plat, arm, h('span', { class: 'dj-strobe', 'aria-hidden': 'true' }));
    let disc = null; // pre-rendered record
    let discSize = 0;
    function makeDisc(size) {
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      const g = c.getContext('2d');
      const R = size / 2;
      g.translate(R, R);
      // vinyl with grooves
      const base = g.createRadialGradient(0, 0, R * 0.2, 0, 0, R);
      base.addColorStop(0, '#1a1a1d'); base.addColorStop(1, '#0b0b0d');
      g.fillStyle = base;
      g.beginPath(); g.arc(0, 0, R * 0.99, 0, Math.PI * 2); g.fill();
      for (let r = R * 0.38; r < R * 0.97; r += 1.4) {
        g.strokeStyle = `rgba(255,255,255,${0.025 + 0.03 * Math.abs(Math.sin(r * 0.9))})`;
        g.lineWidth = 0.6;
        g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
      }
      // track gaps (a real record has bands)
      for (const k of [0.52, 0.66, 0.8]) { g.strokeStyle = '#000'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, R * k, 0, Math.PI * 2); g.stroke(); }
      // label: the song's cover if it has one, otherwise the deck colour
      const LR = R * 0.34;
      g.save();
      g.beginPath(); g.arc(0, 0, LR, 0, Math.PI * 2); g.clip();
      if (d.cover) {
        const s = Math.max((LR * 2) / d.cover.width, (LR * 2) / d.cover.height);
        g.drawImage(d.cover, -d.cover.width * s / 2, -d.cover.height * s / 2, d.cover.width * s, d.cover.height * s);
      } else {
        const lab = g.createLinearGradient(-LR, -LR, LR, LR);
        lab.addColorStop(0, color); lab.addColorStop(1, '#0b0f1c');
        g.fillStyle = lab;
        g.fillRect(-LR, -LR, LR * 2, LR * 2);
        g.fillStyle = '#ffffffd0';
        g.textAlign = 'center';
        g.font = `700 ${Math.round(LR * 0.2)}px Space Grotesk, sans-serif`;
        const name = (d.name || `DECK ${id}`).slice(0, 18);
        g.fillText(name, 0, -LR * 0.38);
        g.font = `600 ${Math.round(LR * 0.15)}px DM Sans, sans-serif`;
        g.fillStyle = '#ffffff99';
        g.fillText(d.bpm ? `${d.bpm} BPM` : '33⅓ RPM', 0, LR * 0.55);
      }
      g.restore();
      g.strokeStyle = '#00000080'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, LR, 0, Math.PI * 2); g.stroke();
      // spindle
      g.fillStyle = '#d8dbe2'; g.beginPath(); g.arc(0, 0, R * 0.035, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#8a8f99'; g.beginPath(); g.arc(0, 0, R * 0.018, 0, Math.PI * 2); g.fill();
      return c;
    }
    d.refreshDisc = () => { disc = null; };
    function drawPlatter() {
      const css = Math.max(120, Math.round(plat.clientWidth || 240));
      const dpr = Math.min(2, devicePixelRatio || 1);
      const size = Math.round(css * dpr);
      if (plat.width !== size) { plat.width = size; plat.height = size; }
      if (!disc || discSize !== size) { disc = makeDisc(size); discSize = size; }
      const g = plat.getContext('2d');
      const R = size / 2;
      g.clearRect(0, 0, size, size);
      const turn = d.buffer ? (d.pos() / SEC_PER_TURN) * Math.PI * 2 : 0;
      g.save();
      g.translate(R, R);
      g.rotate(turn);
      g.drawImage(disc, -R, -R);
      g.restore();
      // light that doesn't turn with the record (that's what makes it look real)
      const sheen = g.createConicGradient ? g.createConicGradient(-0.6, R, R) : null;
      if (sheen) {
        sheen.addColorStop(0, 'rgba(255,255,255,0)'); sheen.addColorStop(0.08, 'rgba(255,255,255,0.13)'); sheen.addColorStop(0.16, 'rgba(255,255,255,0)');
        sheen.addColorStop(0.5, 'rgba(255,255,255,0)'); sheen.addColorStop(0.58, 'rgba(255,255,255,0.09)'); sheen.addColorStop(0.66, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = sheen;
        g.beginPath(); g.arc(R, R, R * 0.98, 0, Math.PI * 2); g.arc(R, R, R * 0.35, 0, Math.PI * 2, true); g.fill('evenodd');
      }
      const p = d.buffer ? d.pos() / d.buffer.duration : 0;
      ringEl.style.setProperty('--p', p.toFixed(4));
      platWrap.classList.toggle('spin', d.playing);
      platWrap.classList.toggle('loaded', Boolean(d.buffer));
    }
    // drag the record: angle moved → time moved (one turn = 1.8 s)
    plat.addEventListener('pointerdown', (e) => {
      if (!d.buffer) { fileIn.click(); return; }
      e.preventDefault();
      plat.setPointerCapture(e.pointerId);
      const r = plat.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const ang = (ev) => Math.atan2(ev.clientY - cy, ev.clientX - cx);
      let a0 = ang(e);
      const was = d.playing;
      d.halt();
      platWrap.classList.add('touch');
      const mv = (ev) => {
        const a = ang(ev);
        let da = a - a0;
        if (da > Math.PI) da -= Math.PI * 2;
        if (da < -Math.PI) da += Math.PI * 2;
        a0 = a;
        d.offset = Math.max(0, Math.min(d.buffer.duration - 0.05, d.offset + (da / (Math.PI * 2)) * SEC_PER_TURN));
        scratchBlip(da);
        d.draw();
      };
      const up = () => { plat.removeEventListener('pointermove', mv); plat.removeEventListener('pointerup', up); plat.removeEventListener('pointercancel', up); platWrap.classList.remove('touch'); if (was) d.start(); };
      plat.addEventListener('pointermove', mv);
      plat.addEventListener('pointerup', up);
      plat.addEventListener('pointercancel', up);
    });
    // a tiny slice of sound while you scratch, so you hear where you are
    let lastBlip = 0;
    function scratchBlip(da) {
      const now = performance.now();
      if (now - lastBlip < 45 || !d.buffer || Math.abs(da) < 0.01) return;
      lastBlip = now;
      const { ctx } = graph();
      const s = ctx.createBufferSource();
      s.buffer = d.buffer;
      s.playbackRate.value = Math.min(3, Math.max(0.3, Math.abs(da) * 12));
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, ctx.currentTime);
      g.gain.linearRampToValueAtTime(0.9, ctx.currentTime + 0.005);
      g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.06);
      s.connect(g).connect(d.n.trim);
      s.start(0, d.offset, 0.07);
    }

    // ---- transport
    const playBtn = h('button', { class: 'dj-round dj-playbtn', type: 'button', onclick: () => { graph(); d.toggle(); }, title: 'Play / pause', 'aria-label': `Play deck ${id}` }, ic('play'));
    const cueBtn = h('button', { class: 'dj-round dj-cuebtn', type: 'button', onclick: () => { graph(); d.cueBtn(); }, title: 'Stopped: remember this spot. Playing: jump back to it and stop.' }, 'CUE');
    const syncBtn = h('button', { class: 'dj-rubber dj-sync', type: 'button', title: 'Match this deck’s tempo (and beat) to the other deck', onclick: () => d.sync() }, 'SYNC');
    const nudges = [[-1, 'left', 'Nudge back (a moment slower)'], [1, 'right', 'Nudge forward (a moment faster)']].map(([dir, iconName, t]) => h('button', { class: 'dj-rubber', type: 'button', title: t, 'aria-label': t, onclick: () => d.nudge(dir) }, ic(iconName)));

    // ---- hot cues: tap = save / jump · hold, × or "Delete cues" = remove
    const hotBtns = [0, 1, 2, 3].map((i) => {
      const x = h('span', { class: 'dj-hot-x', role: 'button', 'aria-label': `Delete hot cue ${i + 1}`, title: 'Delete this hot cue' }, '×');
      const b = h('button', { type: 'button', class: 'dj-pad', style: `--hc:${HOT_COLORS[i]}`, title: 'Hot cue: tap to save this spot, tap again to jump there. Hold (or tap ×) to delete.' }, h('span', {}, String(i + 1)), x);
      let hold = 0;
      let held = false;
      b.addEventListener('pointerdown', (e) => {
        if (e.target === x) return;
        held = false;
        clearTimeout(hold);
        if (d.hot[i] !== null) hold = setTimeout(() => { held = true; d.hotCue(i, true); b.classList.add('cleared'); setTimeout(() => b.classList.remove('cleared'), 300); }, 650);
      });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearTimeout(hold));
      b.addEventListener('click', (e) => {
        if (e.target === x) { e.stopPropagation(); d.hotCue(i, true); return; }
        if (held) { held = false; return; }
        graph();
        d.hotCue(i);
      });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); d.hotCue(i, true); });
      return b;
    });
    const delBtn = h('button', { type: 'button', class: 'dj-delmode', 'aria-pressed': 'false', title: 'When on, tapping a lit hot cue deletes it' }, ic('trash'), 'Delete cues');
    delBtn.addEventListener('click', () => { d.delMode = !d.delMode; delBtn.classList.toggle('on', d.delMode); delBtn.setAttribute('aria-pressed', String(d.delMode)); d.draw(); });
    const loopBtns = [1, 2, 4, 8, 16].map((n) => h('button', { type: 'button', class: 'dj-pad loop', title: `Loop ${n} beat${n > 1 ? 's' : ''} from here (tap again to release)`, onclick: () => { graph(); d.setLoop(n); } }, h('span', {}, String(n))));

    // ---- tempo (pitch) fader
    const tempo = h('input', { type: 'range', class: 'dj-pitch', min: '-16', max: '16', step: '0.1', value: '0', 'aria-label': `Deck ${id} tempo`, title: 'Tempo (double-click: back to normal)' });
    const tempoOut = h('output', { class: 'dj-tempo-out' });
    tempo.addEventListener('input', () => d.setRate(1 + Number(tempo.value) / 100));
    tempo.addEventListener('dblclick', () => d.setRate(1));
    d.ui = { tempo, tempoOut };
    d.setRate(1);

    // ---- mixer channel (lives in the middle section)
    const eqKnob = (key, label, title, min, max, def, bipolar) => knob(h, { label, min, max, value: d.v[key], def, bipolar, color, title, onInput: (v) => { d.v[key] = v; d.applyAll(); } });
    const kill = (band, label) => {
      const b = h('button', { type: 'button', class: 'dj-kill', title: `Kill: cut the ${label.toLowerCase()} completely`, 'aria-pressed': 'false' }, 'KILL');
      b.addEventListener('click', () => { d.v.kill[band] = !d.v.kill[band]; b.classList.toggle('on', d.v.kill[band]); b.setAttribute('aria-pressed', String(d.v.kill[band])); d.applyAll(); });
      return b;
    };
    const vol = h('input', { type: 'range', class: 'dj-chfader', min: '0', max: '1.2', step: '0.01', value: String(d.v.vol), 'aria-label': `Deck ${id} volume` });
    vol.addEventListener('input', () => { d.v.vol = Number(vol.value); d.applyAll(); });
    vol.addEventListener('dblclick', () => { d.v.vol = 0.9; vol.value = '0.9'; d.applyAll(); });
    const meter = ledMeter(h);
    d.channel = h('div', { class: `dj-ch dj-ch-${id.toLowerCase()}`, style: `--c:${color}` },
      h('div', { class: 'dj-ch-head' }, h('b', {}, id)),
      eqKnob('trim', 'GAIN', 'Input level', 0, 2, 1, false),
      h('div', { class: 'dj-eqk' }, eqKnob('hi', 'HIGH', 'Treble (hi-hats, air)', -24, 6, 0, true), kill('hi', 'High')),
      h('div', { class: 'dj-eqk' }, eqKnob('mid', 'MID', 'Middle (vocals, snare)', -24, 6, 0, true), kill('mid', 'Mid')),
      h('div', { class: 'dj-eqk' }, eqKnob('lo', 'LOW', 'Bass (kick, 808)', -24, 6, 0, true), kill('lo', 'Low')),
      knob(h, { label: 'FILTER', min: -1, max: 1, value: 0, def: 0, bipolar: true, color: '#5fd0c9', title: 'Left: muffled (low-pass) · right: thin (high-pass)', onInput: (v) => { d.v.filter = v; d.applyAll(); } }),
      knob(h, { label: 'ECHO', min: 0, max: 1, value: 0, def: 0, color: '#b07cff', title: 'Echo in time with the beat', onInput: (v) => { d.v.echo = v; d.applyAll(); } }),
      h('div', { class: 'dj-chfaderbox' }, vol, meter));

    d.loadBuffer = async (buffer, name, known = null, cover = null) => {
      d.halt();
      Object.assign(d, { buffer, name, offset: 0, cue: 0, loop: null, hot: [null, null, null, null], cover });
      d.peaks = wavePeaks(buffer, 100);
      title.textContent = name;
      keyOut.textContent = 'Finding key…';
      bpmIn.value = '';
      if (known) Object.assign(d, known); // your own song: its tempo and key are already known
      else try {
        const a = await analyseSong(buffer);
        d.bpm = a.bpm || 0;
        d.key = a.key !== undefined ? `${NOTE_NAMES[a.key]} ${a.scale}` : '';
      } catch { d.bpm = 0; d.key = ''; }
      bpmIn.value = d.bpm ? String(d.bpm) : '';
      keyOut.textContent = d.key ? `Key ${d.key}` : 'Key —';
      d.setRate(1);
      tempo.value = '0';
      d.refreshDisc();
      graph();
      d.applyAll();
      d.draw();
    };
    d.loadFile = async (f) => {
      title.textContent = 'Loading…';
      try {
        const [buf, cover] = await Promise.all([audio().decodeAudioData(await f.arrayBuffer()), coverOf(f)]);
        await d.loadBuffer(buf, f.name.replace(/\.[a-z0-9]{2,5}$/i, ''), null, cover);
      } catch { title.textContent = d.name || 'No song loaded'; toast('Couldn’t read that file. Try an MP3, WAV or M4A.'); }
    };
    const loadSong = async () => {
      if (!app.song?.songEnd()) return toast('Your Song is empty — make something in the Song tab first, or load a file.');
      title.textContent = 'Mixing your song…';
      try { const b = await app.song.renderMix(); if (b) await d.loadBuffer(b, app.song.title(), { bpm: app.settings.bpm, key: app.keyLabel() }); } catch (e) { toast(`Couldn’t load your song: ${e.message}`); title.textContent = d.name || 'No song loaded'; }
    };
    d.draw = () => {
      playBtn.classList.toggle('on', d.playing);
      playBtn.replaceChildren(ic(d.playing ? 'pause' : 'play'));
      cueBtn.classList.toggle('lit', Boolean(d.buffer) && !d.playing);
      hotBtns.forEach((b, i) => { b.classList.toggle('set', d.hot[i] !== null); b.classList.toggle('del', d.delMode && d.hot[i] !== null); });
      loopBtns.forEach((b) => b.classList.toggle('on', d.loop?.beats === Number(b.textContent)));
      empty.hidden = Boolean(d.buffer);
      waveBox.classList.toggle('has', Boolean(d.buffer));
      drawOver();
      if (!d.buffer) drawIdle();
    };
    // empty deck: a calm flat line and beat grid instead of a black box
    function drawIdle() {
      for (const c of [zoom, over]) {
        const w = Math.max(1, c.clientWidth);
        c.width = w;
        const g = c.getContext('2d');
        g.clearRect(0, 0, w, c.height);
        g.fillStyle = '#ffffff0c';
        for (let x = 0; x < w; x += 24) g.fillRect(x, 0, 1, c.height);
        g.fillStyle = `${color}55`;
        g.fillRect(0, c.height / 2, w, 1);
      }
    }
    function drawOver() {
      if (!d.peaks) return;
      const w = Math.max(1, over.clientWidth);
      over.width = w;
      const g = over.getContext('2d');
      const H = over.height;
      g.clearRect(0, 0, w, H);
      const { max, min } = d.peaks.ch[0];
      const n = max.length;
      g.fillStyle = `${color}aa`;
      for (let x = 0; x < w; x += 1) {
        const i0 = Math.floor((x / w) * n);
        const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * n));
        let u = 0; let l = 0;
        for (let i = i0; i < i1; i += 1) { if (max[i] > u) u = max[i]; if (min[i] < l) l = min[i]; }
        g.fillRect(x, H / 2 - u * H * 0.48, 1, Math.max(1, (u - l) * H * 0.48));
      }
      const dur = d.buffer.duration;
      const px = (t) => (t / dur) * w;
      g.fillStyle = '#00000066';
      g.fillRect(0, 0, px(d.pos()), H);
      if (d.loop) { g.fillStyle = '#36d07a50'; g.fillRect(px(d.loop.a), 0, Math.max(2, px(d.loop.b) - px(d.loop.a)), H); }
      g.fillStyle = '#ffb347';
      g.fillRect(px(d.cue), 0, 2, H);
      d.hot.forEach((t, i) => { if (t !== null) { g.fillStyle = HOT_COLORS[i]; g.fillRect(px(t) - 1, 0, 3, 12); } });
      g.fillStyle = '#fff';
      g.fillRect(px(d.pos()) - 1, 0, 2, H);
    }
    // zoomed, scrolling waveform (8 s window) with beat lines
    d.frame = () => {
      drawPlatter();
      if (!d.peaks) return;
      const w = Math.max(1, zoom.clientWidth);
      if (zoom.width !== w) zoom.width = w;
      const g = zoom.getContext('2d');
      const H = zoom.height;
      g.clearRect(0, 0, w, H);
      const p = d.pos();
      const span = 8;
      const t0 = p - span / 2;
      const { max, min, rms } = d.peaks.ch[0];
      const ps = d.peaks.perSec;
      if (d.bpm) {
        const b = d.beat();
        for (let k = Math.ceil(t0 / b); k * b < t0 + span; k += 1) { g.fillStyle = k % 4 === 0 ? '#ffffff30' : '#ffffff12'; g.fillRect(((k * b - t0) / span) * w, 0, k % 4 === 0 ? 2 : 1, H); }
      }
      for (let x = 0; x < w; x += 1) {
        const i = Math.floor((t0 + (x / w) * span) * ps);
        if (i < 0 || i >= max.length) continue;
        g.fillStyle = color;
        g.fillRect(x, H / 2 - max[i] * H * 0.48, 1, Math.max(1, (max[i] - min[i]) * H * 0.48));
        g.fillStyle = '#ffffffb0';
        g.fillRect(x, H / 2 - rms[i] * H * 0.48, 1, Math.max(1, rms[i] * 2 * H * 0.48));
      }
      const px = (t) => ((t - t0) / span) * w;
      if (d.cue >= t0 && d.cue <= t0 + span) { g.fillStyle = '#ffb347'; g.fillRect(px(d.cue) - 1, 0, 2, H); }
      d.hot.forEach((t, i) => { if (t !== null && t >= t0 && t <= t0 + span) { g.fillStyle = HOT_COLORS[i]; g.fillRect(px(t) - 1, 0, 3, H); } });
      g.fillStyle = '#fff';
      g.fillRect(w / 2 - 1, 0, 2, H);
      timeOut.textContent = fmt(p);
      remainOut.textContent = `-${fmt(d.buffer.duration - p)}`;
      if (d.playing) drawOver();
      if (d.n) setLed(meter, d.n.an);
    };
    // drop a file onto the deck
    const sectionHead = (label, key, ...extra) => h('div', { class: 'dj-sec-head' }, h('span', {}, label), ...extra, info(h, key));
    d.el = h('section', { class: `dj-deck dj-${id.toLowerCase()}`, style: `--c:${color}`, 'aria-label': `Deck ${id}` },
      h('div', { class: 'dj-head' },
        h('span', { class: 'dj-letter' }, id),
        h('div', { class: 'dj-names' }, title, h('div', { class: 'dj-sub' }, keyOut, h('label', { class: 'dj-chip' }, 'BPM', bpmIn))),
        h('div', { class: 'dj-clock' }, timeOut, remainOut),
        h('div', { class: 'dj-load' },
          h('button', { class: 'btn small', type: 'button', onclick: () => fileIn.click(), title: 'Load an MP3 / WAV / M4A' }, L('folder', 'Load')),
          h('button', { class: 'btn small', type: 'button', onclick: loadSong, title: 'Load the song you are making in the Song tab' }, L('music', 'My song')),
          info(h, 'load'), fileIn)),
      h('div', { class: 'dj-wavewrap' }, waveBox, info(h, 'wave')),
      h('div', { class: 'dj-body' },
        h('div', { class: 'dj-platcol' }, platWrap, h('div', { class: 'dj-platinfo' }, info(h, 'platter'))),
        h('div', { class: 'dj-pitchcol' }, h('span', { class: 'dj-pitch-lbl' }, 'TEMPO'), h('div', { class: 'dj-pitchbox' }, tempo), tempoOut, info(h, 'tempo'))),
      h('div', { class: 'dj-controls' },
        h('div', { class: 'dj-sec' }, sectionHead('Play', 'transport'), h('div', { class: 'dj-transport' }, cueBtn, playBtn, h('div', { class: 'dj-small' }, syncBtn, h('div', { class: 'dj-nudge' }, ...nudges)))),
        h('div', { class: 'dj-sec' }, sectionHead('Hot cues', 'hot', delBtn), h('div', { class: 'dj-pads' }, ...hotBtns)),
        h('div', { class: 'dj-sec' }, sectionHead('Loop (beats)', 'loop'), h('div', { class: 'dj-pads five' }, ...loopBtns))));
    d.el.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); d.el.classList.add('drop'); } });
    d.el.addEventListener('dragleave', (e) => { if (!d.el.contains(e.relatedTarget)) d.el.classList.remove('drop'); });
    d.el.addEventListener('drop', (e) => { e.preventDefault(); d.el.classList.remove('drop'); const f = [...e.dataTransfer.files].find((x) => /^(audio|video)\//.test(x.type)); if (f) d.loadFile(f); });
    return d;
  }

  const decks = [deck('A', '#5b86ff'), deck('B', '#ff5d73')];

  // ------------------------------------------------------------ mixer middle
  let xfv = 0.5;
  function applyXf() {
    if (!nodes) return;
    const t = nodes.ctx.currentTime;
    decks[0].n.xf.gain.setTargetAtTime(Math.cos((xfv * Math.PI) / 2), t, 0.01);
    decks[1].n.xf.gain.setTargetAtTime(Math.sin((xfv * Math.PI) / 2), t, 0.01);
  }
  const xf = h('input', { type: 'range', class: 'dj-xf', min: '0', max: '1', step: '0.005', value: '0.5', 'aria-label': 'Crossfader (A ← → B)', title: 'Crossfader (double-click: middle)' });
  xf.addEventListener('input', () => { xfv = Number(xf.value); applyXf(); });
  xf.addEventListener('dblclick', () => { xfv = 0.5; xf.value = '0.5'; applyXf(); });
  const masterKnob = knob(h, { label: 'MASTER', min: 0, max: 1.2, value: 0.9, def: 0.9, color: '#e0e6f5', size: 'l', title: 'Volume of the whole mix', onInput: (v) => { graph().out.gain.setTargetAtTime(v, nodes.ctx.currentTime, 0.02); } });
  const masterMeterL = ledMeter(h);
  const meterBuf = new Float32Array(1024);
  function setLed(el, an) {
    const buf = meterBuf.subarray(0, an.fftSize);
    an.getFloatTimeDomainData(buf);
    let p = 0;
    for (let i = 0; i < buf.length; i += 1) { const v = Math.abs(buf[i]); if (v > p) p = v; }
    const db = 20 * Math.log10(p || 1e-6);
    const lit = Math.max(0, Math.min(12, Math.round(((db + 42) / 42) * 12)));
    const kids = el.children;
    for (let i = 0; i < kids.length; i += 1) kids[i].classList.toggle('on', i < lit);
  }

  // ---- record the mix (stereo) → song or download
  let recording = null;
  const recBtn = h('button', { class: 'dj-recbtn', type: 'button', title: 'Record everything you play here' }, h('i', { class: 'dj-recdot' }), h('span', {}, 'REC MIX'));
  const recOut = h('div', { class: 'dj-recout', role: 'status' });
  recBtn.addEventListener('click', async () => {
    const { ctx, out } = graph();
    if (recording) {
      const r = recording;
      recording = null;
      r.nodes.forEach((n) => n.port.postMessage('stop'));
      await new Promise((res) => setTimeout(res, 200));
      r.split.disconnect();
      r.nodes.forEach((n) => n.disconnect());
      recBtn.classList.remove('recording');
      recBtn.lastChild.textContent = 'REC MIX';
      const chans = r.chunks.map((list) => { const len = list.reduce((n, c) => n + c.d.reduce((m, a) => m + a.length, 0), 0); const x = new Float32Array(len); let o = 0; for (const c of list) for (const a of c.d) { x.set(a, o); o += a.length; } return x; });
      const len = Math.min(...chans.map((c) => c.length));
      if (len < ctx.sampleRate) { recOut.textContent = 'Too short.'; return; }
      const buf = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: ctx.sampleRate });
      chans.forEach((c, i) => buf.copyToChannel(c.subarray(0, len), i));
      recOut.replaceChildren(h('span', {}, `Mix recorded (${fmt(buf.duration)}).`),
        h('button', { class: 'btn small primary', type: 'button', onclick: () => { decks.forEach((d) => d.halt()); app.song.addBuffer(buf, { name: 'DJ mix', kind: 'audio' }); toast('DJ mix added to your song.'); app.go('song'); } }, L('plus', 'Add to song')),
        h('button', { class: 'btn small', type: 'button', onclick: () => { const a = h('a', { href: URL.createObjectURL(encodeWav(buf)), download: 'DJ mix.wav' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); } }, L('download', 'WAV')));
      return;
    }
    let recNodes;
    try { recNodes = [await recorderNode(ctx), await recorderNode(ctx)]; } catch { toast('This browser can’t record here. Try Chrome or Edge.'); return; }
    const split = ctx.createChannelSplitter(2);
    out.connect(split);
    const chunks = [[], []];
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sink.connect(ctx.destination);
    recNodes.forEach((n, i) => { n.port.onmessage = (e) => chunks[i].push(e.data); split.connect(n, i); n.connect(sink); });
    recording = { nodes: recNodes, split, chunks };
    recBtn.classList.add('recording');
    recBtn.lastChild.textContent = 'STOP REC';
    recOut.textContent = 'Recording your mix…';
  });

  const middle = h('section', { class: 'dj-mixer', 'aria-label': 'DJ mixer' },
    h('div', { class: 'dj-mixer-top' }, h('b', {}, 'MIXER'), info(h, 'eq')),
    h('div', { class: 'dj-chs' }, decks[0].channel,
      h('div', { class: 'dj-master' }, masterKnob, h('div', { class: 'dj-chfaderbox master' }, masterMeterL), info(h, 'master'), recBtn),
      decks[1].channel),
    h('div', { class: 'dj-mixer-help' }, h('span', {}, 'FILTER · ECHO'), info(h, 'fx'), h('span', {}, 'FADERS'), info(h, 'fader')),
    h('div', { class: 'dj-xfbox' }, h('b', {}, 'A'), xf, h('b', {}, 'B'), info(h, 'xf')),
    recOut);

  let raf = 0;
  const loop = () => {
    for (const d of decks) d.frame();
    if (nodes) setLed(masterMeterL, nodes.an);
    if (el.isConnected) raf = requestAnimationFrame(loop);
  };
  const el = h('div', { class: 'dj' },
    h('div', { class: 'panel dj-intro' }, h('h2', {}, L('headphones', 'DJ')),
      h('p', { class: 'muted' }, 'Load a song on each deck, press Play on A, start B, press SYNC on B so the beats match, then slide the crossfader from A to B. Not sure what a control does? Press its ', h('span', { class: 'dj-help inline' }, '!'), ' button.')),
    h('div', { class: 'dj-rig' }, decks[0].el, middle, decks[1].el));
  return {
    el,
    show() { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); decks.forEach((d) => d.draw()); },
    hide() { tipEl?.remove(); /* decks keep playing when you look at another tab, like a real set */ },
    key(e) {
      const k = e.key.toLowerCase();
      if (e.repeat) return;
      if (k === 'a') { graph(); decks[0].toggle(); } else if (k === 'l') { graph(); decks[1].toggle(); } else return;
      e.preventDefault();
    },
    stopAll() { decks.forEach((d) => d.halt()); if (recording) recBtn.click(); },
  };
}
