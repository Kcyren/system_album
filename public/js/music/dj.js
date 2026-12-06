// DJ: two decks with a crossfader. Load any song (a file, or your song from the
// Song tab), see its waveform, tempo (BPM) and key, then mix: play/cue, 4 hot cues,
// beat loops, tempo + Sync, 3-band EQ with kills, a filter knob, echo, and
// "Record mix" to put the whole set into your song or download it.
import { audio, liveMaster, analyseSong, wavePeaks, recorderNode, encodeWav, NOTE_NAMES } from './engine.js';
import { L, ic, setL } from './icons.js';

const fmt = (t) => `${Math.floor(Math.max(0, t) / 60)}:${String(Math.floor(Math.max(0, t) % 60)).padStart(2, '0')}`;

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
      id, color, buffer: null, peaks: null, name: '', bpm: 0, key: '',
      rate: 1, playing: false, offset: 0, startedAt: 0, src: null, loop: null, cue: 0, hot: [null, null, null, null],
      n: null,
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
    d.toggle = () => (d.playing ? d.halt() : d.start());
    d.seek = (t) => { const was = d.playing; d.halt(); d.offset = Math.max(0, Math.min(t, (d.buffer?.duration || 0) - 0.05)); if (d.loop && (d.offset < d.loop.a || d.offset > d.loop.b)) d.loop = null; if (was) d.start(); d.draw(); };
    d.setRate = (r) => {
      if (d.playing) { d.offset = d.pos(); d.startedAt = nodes.ctx.currentTime; d.src.playbackRate.setValueAtTime(r, nodes.ctx.currentTime); }
      d.rate = r;
      d.ui.tempo.value = String(Math.round((r - 1) * 1000) / 10);
      d.ui.tempoOut.textContent = `${r >= 1 ? '+' : ''}${((r - 1) * 100).toFixed(1)}% · ${d.bpm ? (d.bpm * r).toFixed(1) : '—'} BPM`;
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
    d.cueBtn = () => { if (d.playing) { d.halt(); d.seek(d.cue); } else d.cue = d.pos(); d.draw(); };
    d.hotCue = (i, clear) => {
      if (clear) d.hot[i] = null;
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

    // ---- UI
    const fileIn = h('input', { type: 'file', accept: 'audio/*,video/mp4', hidden: true });
    fileIn.addEventListener('change', async () => { const f = fileIn.files[0]; fileIn.value = ''; if (f) await d.loadFile(f); });
    const title = h('b', { class: 'dj-title' }, 'Empty — load a song');
    const info = h('span', { class: 'dj-info' });
    const bpmIn = h('input', { type: 'number', min: '50', max: '220', step: '0.1', 'aria-label': `Deck ${id} BPM`, title: 'Tempo of this song (fix it if it was guessed wrong)' });
    bpmIn.addEventListener('change', () => { d.bpm = Number(bpmIn.value) || 0; d.setRate(d.rate); d.applyAll(); d.draw(); });
    const timeOut = h('span', { class: 'dj-time' }, '0:00 / 0:00');
    const over = h('canvas', { class: 'dj-over', height: '56' });
    const zoom = h('canvas', { class: 'dj-zoom', height: '90' });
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
    const playBtn = h('button', { class: 'btn primary dj-play', type: 'button', onclick: () => { graph(); d.toggle(); }, title: 'Play / pause' }, L('play', 'Play'));
    const cue = h('button', { class: 'btn dj-cue', type: 'button', onclick: () => { graph(); d.cueBtn(); }, title: 'Stopped: set the cue point here. Playing: jump back to the cue point and stop.' }, 'CUE');
    const hotBtns = [0, 1, 2, 3].map((i) => {
      const b = h('button', { type: 'button', class: 'dj-hot', title: 'Hot cue: click to save this spot, click again to jump there. Right-click to clear.' }, String(i + 1));
      b.addEventListener('click', () => { graph(); d.hotCue(i); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); d.hotCue(i, true); });
      return b;
    });
    const loopBtns = [1, 2, 4, 8, 16].map((n) => h('button', { type: 'button', class: 'dj-loop', title: `Loop ${n} beat${n > 1 ? 's' : ''} from here (click again to release)`, onclick: () => { graph(); d.setLoop(n); } }, String(n)));
    const tempo = h('input', { type: 'range', class: 'dj-tempo', min: '-16', max: '16', step: '0.1', value: '0', 'aria-label': `Deck ${id} tempo`, title: 'Tempo (double-click: back to normal)' });
    const tempoOut = h('output', { class: 'dj-tempo-out' });
    tempo.addEventListener('input', () => d.setRate(1 + Number(tempo.value) / 100));
    tempo.addEventListener('dblclick', () => d.setRate(1));
    const knob = (key, label, min, max, step, title) => {
      const r = h('input', { type: 'range', min, max, step, value: String(d.v[key]), 'aria-label': `Deck ${id} ${label}`, title: `${title} (double-click: reset)` });
      const def = d.v[key];
      r.addEventListener('input', () => { d.v[key] = Number(r.value); d.applyAll(); });
      r.addEventListener('dblclick', () => { d.v[key] = def; r.value = String(def); d.applyAll(); });
      return h('label', { class: 'dj-knob' }, h('span', {}, label), r);
    };
    const kill = (band, label) => {
      const b = h('button', { type: 'button', class: 'dj-kill', title: `Kill: cut the ${label.toLowerCase()} completely`, 'aria-pressed': 'false' }, 'kill');
      b.addEventListener('click', () => { d.v.kill[band] = !d.v.kill[band]; b.classList.toggle('on', d.v.kill[band]); b.setAttribute('aria-pressed', String(d.v.kill[band])); d.applyAll(); });
      return h('div', { class: 'dj-eqrow' }, knob(band, label, '-24', '6', '0.5', `${label} boost / cut`), b);
    };
    const vol = h('input', { type: 'range', class: 'ms-fader dj-vol', min: '0', max: '1.2', step: '0.01', value: String(d.v.vol), 'aria-label': `Deck ${id} volume` });
    vol.addEventListener('input', () => { d.v.vol = Number(vol.value); d.applyAll(); });
    const meter = h('i', { class: 'ms-vmeter' });
    d.ui = { tempo, tempoOut };
    d.setRate(1);
    d.loadBuffer = async (buffer, name, known = null) => {
      d.halt();
      Object.assign(d, { buffer, name, offset: 0, cue: 0, loop: null, hot: [null, null, null, null] });
      d.peaks = wavePeaks(buffer, 100);
      title.textContent = name;
      info.textContent = 'Finding tempo & key…';
      if (known) Object.assign(d, known); // your own song: its tempo and key are already known
      else try {
        const a = await analyseSong(buffer);
        d.bpm = a.bpm || 0;
        d.key = a.key !== undefined ? `${NOTE_NAMES[a.key]} ${a.scale}` : '';
      } catch { d.bpm = 0; d.key = ''; }
      bpmIn.value = d.bpm ? String(d.bpm) : '';
      info.textContent = d.key ? `Key ${d.key}` : '';
      d.setRate(1);
      tempo.value = '0';
      graph();
      d.applyAll();
      d.draw();
    };
    d.loadFile = async (f) => {
      title.textContent = 'Loading…';
      try { await d.loadBuffer(await audio().decodeAudioData(await f.arrayBuffer()), f.name.replace(/\.[a-z0-9]{2,5}$/i, '')); } catch { title.textContent = 'Empty — load a song'; toast('Couldn’t read that file. Try an MP3, WAV or M4A.'); }
    };
    const loadSong = async () => {
      if (!app.song?.songEnd()) return toast('Your Song is empty — make something in the Song tab first, or load a file.');
      title.textContent = 'Mixing your song…';
      try { const b = await app.song.renderMix(); if (b) await d.loadBuffer(b, app.song.title(), { bpm: app.settings.bpm, key: app.keyLabel() }); } catch (e) { toast(`Couldn’t load your song: ${e.message}`); title.textContent = 'Empty — load a song'; }
    };
    d.draw = () => {
      playBtn.classList.toggle('on', d.playing);
      setL(playBtn, d.playing ? 'pause' : 'play', d.playing ? 'Pause' : 'Play');
      hotBtns.forEach((b, i) => b.classList.toggle('set', d.hot[i] !== null));
      loopBtns.forEach((b) => b.classList.toggle('on', d.loop?.beats === Number(b.textContent)));
      drawOver();
    };
    function drawOver() {
      const w = Math.max(1, over.clientWidth);
      over.width = w;
      const g = over.getContext('2d');
      const H = over.height;
      g.clearRect(0, 0, w, H);
      if (!d.peaks) return;
      const { max, min } = d.peaks.ch[0];
      const n = max.length;
      g.fillStyle = `${color}99`;
      for (let x = 0; x < w; x += 1) {
        const i0 = Math.floor((x / w) * n);
        const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * n));
        let u = 0; let l = 0;
        for (let i = i0; i < i1; i += 1) { if (max[i] > u) u = max[i]; if (min[i] < l) l = min[i]; }
        g.fillRect(x, H / 2 - u * H * 0.48, 1, Math.max(1, (u - l) * H * 0.48));
      }
      const dur = d.buffer.duration;
      const px = (t) => (t / dur) * w;
      g.fillStyle = '#ffffff22';
      g.fillRect(0, 0, px(d.pos()), H);
      if (d.loop) { g.fillStyle = '#36d07a40'; g.fillRect(px(d.loop.a), 0, Math.max(2, px(d.loop.b) - px(d.loop.a)), H); }
      g.fillStyle = '#ffb347';
      g.fillRect(px(d.cue), 0, 2, H);
      d.hot.forEach((t, i) => { if (t !== null) { g.fillStyle = ['#ff5d73', '#5b86ff', '#7ee0a1', '#ffd36b'][i]; g.fillRect(px(t), 0, 2, 10); } });
      g.fillStyle = '#fff';
      g.fillRect(px(d.pos()) - 1, 0, 2, H);
    }
    // zoomed, scrolling waveform (8 s window) with beat lines
    d.frame = () => {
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
        g.fillStyle = '#ffffff18';
        const b = d.beat();
        for (let k = Math.ceil(t0 / b); k * b < t0 + span; k += 1) g.fillRect(((k * b - t0) / span) * w, 0, k % 4 === 0 ? 2 : 1, H);
      }
      for (let x = 0; x < w; x += 1) {
        const i = Math.floor((t0 + (x / w) * span) * ps);
        if (i < 0 || i >= max.length) continue;
        g.fillStyle = color;
        g.fillRect(x, H / 2 - max[i] * H * 0.48, 1, Math.max(1, (max[i] - min[i]) * H * 0.48));
        g.fillStyle = '#ffffffa0';
        g.fillRect(x, H / 2 - rms[i] * H * 0.48, 1, Math.max(1, rms[i] * 2 * H * 0.48));
      }
      g.fillStyle = '#fff';
      g.fillRect(w / 2 - 1, 0, 2, H);
      timeOut.textContent = `${fmt(p)} / ${fmt(d.buffer.duration)}  (-${fmt(d.buffer.duration - p)})`;
      if (d.playing) drawOver();
      if (d.n) setMeter(meter, d.n.an);
    };
    d.el = h('section', { class: `dj-deck dj-${id.toLowerCase()}`, style: `--c:${color}`, 'aria-label': `Deck ${id}` },
      h('div', { class: 'dj-head' }, h('span', { class: 'dj-letter' }, id), h('div', { class: 'dj-names' }, title, h('div', { class: 'dj-sub' }, info, h('label', {}, 'BPM ', bpmIn))),
        h('div', { class: 'dj-load' },
          h('button', { class: 'btn small', type: 'button', onclick: () => fileIn.click(), title: 'Load an MP3 / WAV / M4A' }, L('folder', 'Load file')),
          h('button', { class: 'btn small', type: 'button', onclick: loadSong, title: 'Load the song you are making in the Song tab' }, L('music', 'My song')),
          fileIn)),
      zoom, over, timeOut,
      h('div', { class: 'dj-row' }, cue, playBtn,
        h('button', { class: 'btn small', type: 'button', title: 'Match this deck’s tempo (and beat) to the other deck', onclick: () => d.sync() }, 'SYNC'),
        h('button', { class: 'btn small', type: 'button', title: 'Nudge back (slow down a moment)', onclick: () => d.nudge(-1) }, L('left')),
        h('button', { class: 'btn small', type: 'button', title: 'Nudge forward (speed up a moment)', onclick: () => d.nudge(1) }, L('right'))),
      h('div', { class: 'dj-row' }, h('span', { class: 'dj-lbl' }, 'Hot cues'), ...hotBtns),
      h('div', { class: 'dj-row' }, h('span', { class: 'dj-lbl' }, 'Loop (beats)'), ...loopBtns),
      h('div', { class: 'dj-row dj-tempo-row' }, h('span', { class: 'dj-lbl' }, 'Tempo'), tempo, tempoOut),
      h('div', { class: 'dj-strip' },
        h('div', { class: 'dj-eq' }, knob('trim', 'Gain', '0', '2', '0.01', 'Input gain'), kill('hi', 'High'), kill('mid', 'Mid'), kill('lo', 'Low'),
          knob('filter', 'Filter', '-1', '1', '0.01', 'Left: low-pass (muffled) · right: high-pass (thin)'), knob('echo', 'Echo', '0', '1', '0.01', 'Echo in time with the beat')),
        h('div', { class: 'ms-mx-fader' }, vol, meter)));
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
  const masterVol = h('input', { type: 'range', class: 'ms-fader', min: '0', max: '1.2', step: '0.01', value: '0.9', 'aria-label': 'DJ master volume' });
  masterVol.addEventListener('input', () => { graph().out.gain.setTargetAtTime(Number(masterVol.value), nodes.ctx.currentTime, 0.02); });
  const masterMeter = h('i', { class: 'ms-vmeter' });
  const meterBuf = new Float32Array(1024);
  function setMeter(el, an) {
    const d = meterBuf.subarray(0, an.fftSize);
    an.getFloatTimeDomainData(d);
    let p = 0;
    for (let i = 0; i < d.length; i += 1) { const v = Math.abs(d[i]); if (v > p) p = v; }
    const db = 20 * Math.log10(p || 1e-6);
    el.style.setProperty('--lvl', `${Math.max(0, Math.min(100, ((db + 48) / 48) * 100))}%`);
    el.classList.toggle('clip', p > 0.99);
  }

  // ---- record the mix (stereo) → song or download
  let recording = null;
  const recBtn = h('button', { class: 'btn ms-rec', type: 'button', title: 'Record everything you play here' }, L('record', 'Record mix'));
  const recOut = h('span', { class: 'muted small', role: 'status' });
  recBtn.addEventListener('click', async () => {
    const { ctx, out } = graph();
    if (recording) {
      const r = recording;
      recording = null;
      r.nodes.forEach((n) => n.port.postMessage('stop'));
      await new Promise((res) => setTimeout(res, 200));
      r.split.disconnect();
      r.nodes.forEach((n) => n.disconnect());
      setL(recBtn, 'record', 'Record mix');
      recBtn.classList.remove('recording');
      const chans = r.chunks.map((list) => { const len = list.reduce((n, c) => n + c.d.reduce((m, a) => m + a.length, 0), 0); const x = new Float32Array(len); let o = 0; for (const c of list) for (const a of c.d) { x.set(a, o); o += a.length; } return x; });
      const len = Math.min(...chans.map((c) => c.length));
      if (len < ctx.sampleRate) { recOut.textContent = 'Too short.'; return; }
      const buf = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: ctx.sampleRate });
      chans.forEach((c, i) => buf.copyToChannel(c.subarray(0, len), i));
      recOut.replaceChildren(`Mix recorded (${fmt(buf.duration)}). `,
        h('button', { class: 'btn small primary', type: 'button', onclick: () => { decks.forEach((d) => d.halt()); app.song.addBuffer(buf, { name: 'DJ mix', kind: 'audio' }); toast('DJ mix added to your song.'); app.go('song'); } }, L('plus', 'Add to song')),
        ' ',
        h('button', { class: 'btn small', type: 'button', onclick: () => { const a = h('a', { href: URL.createObjectURL(encodeWav(buf)), download: 'DJ mix.wav' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); } }, L('download', 'Download WAV')));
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
    setL(recBtn, 'stop', 'Stop recording');
    recBtn.classList.add('recording');
    recOut.textContent = 'Recording your mix…';
  });

  const middle = h('section', { class: 'dj-mid', 'aria-label': 'DJ mixer' },
    h('div', { class: 'dj-mid-meters' }, h('div', { class: 'ms-mx-fader' }, masterVol, masterMeter), h('small', {}, 'Master')),
    h('div', { class: 'dj-xf-wrap' }, h('b', {}, 'A'), xf, h('b', {}, 'B')),
    recBtn, recOut);

  let raf = 0;
  const loop = () => {
    for (const d of decks) d.frame();
    if (nodes) setMeter(masterMeter, nodes.an);
    if (el.isConnected) raf = requestAnimationFrame(loop);
  };
  const el = h('div', { class: 'dj' },
    h('div', { class: 'panel dj-intro' }, h('h2', {}, L('headphones', 'DJ')),
      h('p', { class: 'muted' }, 'Load a song on each deck (a file, or “My song” from the Song tab). Press Play on A, start B, press SYNC on B so the beats match, then slide the crossfader from A to B. Kill the low on one deck while you bring the other in, use the filter and loops for build-ups, and Record mix to keep your set.')),
    h('div', { class: 'dj-grid' }, decks[0].el, middle, decks[1].el));
  return {
    el,
    show() { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); decks.forEach((d) => d.draw()); },
    hide() { /* decks keep playing when you look at another tab, like a real set */ },
    key(e) {
      const k = e.key.toLowerCase();
      if (e.repeat) return;
      if (k === 'a') { graph(); decks[0].toggle(); } else if (k === 'l') { graph(); decks[1].toggle(); } else return;
      e.preventDefault();
    },
    stopAll() { decks.forEach((d) => d.halt()); if (recording) recBtn.click(); },
  };
}
