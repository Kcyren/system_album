// Karaoke practice: sing over your song and see how close you are to the melody.
// The guide is a voice track (its pitch is read from the recording) or a melody clip
// (its notes). While the song plays, the mic's pitch is compared with the guide every
// frame: within a quarter note-step = great, within half = good. Octaves don't count
// against you (sing it lower or higher, it still scores). Score per lyric line, or per
// section when the lyrics aren't timed.
import { audio, detectPitch, pitchContour, NOTE_NAMES } from './engine.js';
import { L, ic } from './icons.js';
import { knob } from './knob.js';

const STEP = 0.02; // guide resolution (s)
const ftom = (f) => 69 + 12 * Math.log2(f / 440);
// distance between two notes ignoring octaves, -6..6 semitones
const fold = (d) => ((((d + 6) % 12) + 12) % 12) - 6;

export function practicePanel(app) {
  const { h, toast } = app;
  let guide = null; // { id, midi: Float32Array (NaN = no note), len }
  let run = null; // the running practice
  let lastResult = null;

  const pickTrack = h('select', { 'aria-label': 'Guide: the track to sing along with' });
  const guideVol = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: '0.15', 'aria-label': 'Guide vocal volume while you sing' });
  const startBtn = h('button', { class: 'btn primary', type: 'button' }, L('mic', 'Start singing'));
  const status = h('span', { class: 'muted small', role: 'status' });
  const scoreBig = h('b', { class: 'kp-score' }, '–');
  const scoreSub = h('small', { class: 'kp-sub' }, 'your score');
  const lineNow = h('div', { class: 'kp-line' });
  const cv = h('canvas', { class: 'kp-canvas', width: '960', height: '240', 'aria-label': 'Pitch: the guide melody and your voice' });
  const results = h('div', { class: 'kp-results' });

  function fillTracks() {
    const list = app.song.allTracks().filter((t) => t.audio && t.kind === 'voice' || t.notes);
    const keep = pickTrack.value;
    pickTrack.replaceChildren(...(list.length
      ? list.map((t) => h('option', { value: t.id }, `${t.name}${t.kind === 'voice' ? ' (your vocal)' : ' (melody notes)'}`))
      : [h('option', { value: '' }, 'Record a vocal or add a melody first')]));
    if (list.some((t) => t.id === keep)) pickTrack.value = keep;
    startBtn.disabled = !list.length;
  }

  // the guide melody on a 20 ms grid, in song time
  async function buildGuide(id) {
    const end = app.song.songEnd();
    const n = Math.ceil((end + 1) / STEP);
    const midi = new Float32Array(n).fill(NaN);
    for (const c of app.song.trackAudio(id)) {
      if (c.notes) {
        for (const note of c.notes) {
          const a = c.start + note.t - c.offset;
          const b = a + note.d;
          if (b <= c.start || a >= c.start + c.dur) continue;
          for (let i = Math.max(0, Math.floor(Math.max(a, c.start) / STEP)); i < Math.min(n, Math.ceil(Math.min(b, c.start + c.dur) / STEP)); i += 1) midi[i] = note.m;
        }
      } else if (c.buffer) {
        status.textContent = 'Reading the melody from your vocal…';
        const pc = await pitchContour(c.buffer, (p) => { status.textContent = `Reading the melody from your vocal… ${Math.round(p * 100)}%`; });
        for (let i = 0; i < n; i += 1) {
          const songT = i * STEP;
          if (songT < c.start || songT >= c.start + c.dur) continue;
          const bt = songT - c.start + c.offset; // time inside the recording
          const f = pc.f0[Math.round((bt - pc.start) / pc.step)];
          if (f > 0) midi[i] = ftom(f);
        }
      }
    }
    // smooth tiny gaps (a breath inside a note)
    for (let i = 1; i < n - 1; i += 1) if (Number.isNaN(midi[i]) && !Number.isNaN(midi[i - 1]) && !Number.isNaN(midi[i + 1])) midi[i] = (midi[i - 1] + midi[i + 1]) / 2;
    status.textContent = '';
    return { id, midi, len: n };
  }
  const guideAt = (t) => (guide && t >= 0 ? guide.midi[Math.round(t / STEP)] : NaN);

  // what the score is grouped by: timed lyric lines, else sections, else every 4 bars
  function groups() {
    const ly = app.song.lyrics();
    const lines = ly.text.split(/\r?\n/);
    const timed = lines.map((text, i) => ({ text: text.trim(), t: ly.times?.[i] })).filter((x) => x.text && Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
    if (timed.length) return timed.map((x, i) => ({ name: x.text, a: x.t, b: timed[i + 1]?.t ?? Infinity }));
    const secs = app.song.sections();
    if (secs.length) return secs.map((s) => ({ name: s.name, a: s.start, b: s.end }));
    const bar = (240 / app.settings.bpm);
    const out = [];
    for (let a = 0; a < app.song.songEnd(); a += bar * 4) out.push({ name: `Bars ${Math.round(a / bar) + 1}–${Math.round(a / bar) + 4}`, a, b: a + bar * 4 });
    return out;
  }

  async function start() {
    if (run) return stop();
    const id = pickTrack.value;
    if (!id) return toast('Record a vocal or add a melody first — that is the tune you practise.');
    if (!(await app.mic.ensure())) return;
    startBtn.disabled = true;
    try {
      if (!guide || guide.id !== id || guide.len < Math.ceil((app.song.songEnd() + 1) / STEP)) guide = await buildGuide(id);
    } finally { startBtn.disabled = false; }
    if (!guide.midi.some((v) => !Number.isNaN(v))) return toast('No melody found on that track — pick a track with singing or notes.');
    const ctx = audio();
    const an = ctx.createAnalyser();
    an.fftSize = 2048;
    app.mic.input.connect(an);
    const buf = new Float32Array(an.fftSize);
    // you hear the song a little late and the mic hears you a little late: compare fairly
    const lag = (ctx.outputLatency || ctx.baseLatency || 0) + (app.mic.inputLatency?.() || 0);
    const gs = groups().map((g) => ({ ...g, frames: 0, hits: 0, great: 0 }));
    app.song.setDuck(id, Number(guideVol.value));
    const from = Math.max(0, app.song.position());
    app.song.play(from);
    run = { an, buf, lag, gs, frames: 0, hits: 0, great: 0, trail: [], raf: 0, id, from };
    startBtn.replaceChildren(...L('stop', 'Stop & see my score'));
    startBtn.classList.add('recording');
    results.replaceChildren();
    loop();
  }
  function loop() {
    if (!run) return;
    run.raf = requestAnimationFrame(loop);
    if (!app.song.isPlaying()) { stop(); return; }
    const t = app.song.position() - run.lag;
    run.an.getFloatTimeDomainData(run.buf);
    const f = detectPitch(run.buf, audio().sampleRate);
    const sung = f > 0 ? ftom(f) : NaN;
    const want = guideAt(t);
    let grade = null;
    if (!Number.isNaN(want)) {
      const d = Number.isNaN(sung) ? Infinity : Math.abs(fold(sung - want));
      grade = d <= 0.25 ? 'great' : d <= 0.5 ? 'good' : 'off';
      run.frames += 1;
      if (grade !== 'off') run.hits += 1;
      if (grade === 'great') run.great += 1;
      const g = run.gs.find((x) => t >= x.a && t < x.b);
      if (g) { g.frames += 1; if (grade !== 'off') g.hits += 1; if (grade === 'great') g.great += 1; }
    }
    // show where you sang, moved to the guide's octave so it lines up on screen
    const shown = Number.isNaN(sung) ? NaN : Number.isNaN(want) ? sung : want + fold(sung - want);
    run.trail.push({ t, m: shown, grade });
    if (run.trail.length > 600) run.trail.shift();
    const pct = run.frames ? Math.round((100 * run.hits) / run.frames) : 0;
    scoreBig.textContent = run.frames ? `${pct}%` : '–';
    scoreSub.textContent = run.frames ? `${grade === 'great' ? 'Spot on!' : grade === 'good' ? 'Close' : grade === 'off' ? (Number.isNaN(sung) ? 'Sing now' : Math.sign(fold(sung - want)) > 0 ? 'A bit high' : 'A bit low') : 'Listen…'}` : 'Sing when the line comes';
    scoreSub.dataset.grade = grade || '';
    const cur = run.gs.find((x) => t >= x.a && t < x.b);
    lineNow.textContent = cur ? cur.name : '';
    draw(t);
  }
  function draw(now) {
    const g = cv.getContext('2d');
    const W = cv.width; const H = cv.height;
    g.fillStyle = '#070a16';
    g.fillRect(0, 0, W, H);
    const span = 6; // seconds on screen
    const t0 = now - span * 0.35;
    const x = (t) => ((t - t0) / span) * W;
    // vertical range around the guide nearby
    const near = [];
    for (let t = t0; t < t0 + span; t += STEP) { const m = guideAt(t); if (!Number.isNaN(m)) near.push(m); }
    const mid = near.length ? near.sort((a, b) => a - b)[Math.floor(near.length / 2)] : 60;
    const lo = mid - 9; const hi = mid + 9;
    const y = (m) => H - 14 - ((m - lo) / (hi - lo)) * (H - 28);
    // note lines + names
    g.font = '11px system-ui, sans-serif';
    for (let m = Math.ceil(lo); m <= hi; m += 1) {
      g.fillStyle = (m % 12) === 0 ? '#ffffff1e' : '#ffffff0a';
      g.fillRect(0, y(m), W, 1);
      if ((m % 12 + 12) % 12 === app.settings.key) { g.fillStyle = '#7d8bab'; g.fillText(NOTE_NAMES[app.settings.key], 4, y(m) - 2); }
    }
    // guide melody: thick bars
    g.fillStyle = '#5b86ff';
    for (let t = Math.max(0, t0); t < t0 + span; t += STEP) {
      const m = guideAt(t);
      if (Number.isNaN(m)) continue;
      g.globalAlpha = t < now ? 0.45 : 0.9;
      g.fillRect(x(t), y(m) - 5, Math.ceil((STEP / span) * W) + 1, 10);
    }
    g.globalAlpha = 1;
    // your voice
    for (const p of run?.trail || []) {
      if (Number.isNaN(p.m) || p.t < t0) continue;
      g.fillStyle = p.grade === 'great' ? '#36d07a' : p.grade === 'good' ? '#ffd36b' : p.grade === 'off' ? '#ff5d73' : '#9aa6c480';
      g.beginPath();
      g.arc(x(p.t), y(p.m), 3.2, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#ffffffcc';
    g.fillRect(x(now), 0, 2, H);
  }
  function stop() {
    if (!run) return;
    cancelAnimationFrame(run.raf);
    try { app.mic.input?.disconnect(run.an); } catch { /* gone */ }
    app.song.setDuck(run.id, null);
    if (app.song.isPlaying()) app.song.stop();
    const r = run;
    run = null;
    startBtn.replaceChildren(...L('mic', 'Start singing'));
    startBtn.classList.remove('recording');
    if (!r.frames) { scoreSub.textContent = 'No melody passed while you practised — start where the singing is.'; return; }
    lastResult = r;
    showResults(r);
  }
  function showResults(r) {
    const pct = Math.round((100 * r.hits) / r.frames);
    const stars = pct >= 85 ? 5 : pct >= 70 ? 4 : pct >= 55 ? 3 : pct >= 35 ? 2 : 1;
    scoreBig.textContent = `${pct}%`;
    scoreSub.textContent = `${'★'.repeat(stars)}${'☆'.repeat(5 - stars)} · ${Math.round((100 * r.great) / r.frames)}% spot on`;
    scoreSub.dataset.grade = '';
    const sung = r.gs.filter((g) => g.frames > 5);
    results.replaceChildren(
      h('h4', {}, 'Line by line'),
      h('ol', { class: 'kp-lines' }, ...sung.map((g) => {
        const p = Math.round((100 * g.hits) / g.frames);
        return h('li', { class: p >= 75 ? 'ok' : p >= 50 ? 'mid' : 'low' },
          h('span', { class: 'kp-bar', style: `--p:${p}%` }),
          h('span', { class: 'kp-name' }, g.name),
          h('b', {}, `${p}%`),
          h('button', { class: 'btn small', type: 'button', title: 'Sing this part again', onclick: () => { app.song.seek(Math.max(0, g.a - 1)); start(); } }, L('reset', 'Again')));
      })),
      sung.length ? h('p', { class: 'hint' }, `Work on the red lines first. Tip: listen once with the guide louder, then turn it down to 0 for real karaoke.`) : null);
  }

  const el = h('div', { class: 'panel kp', hidden: true },
    h('div', { class: 'kp-head' },
      h('b', {}, L('mic', 'Practice: karaoke score')),
      h('button', { class: 'btn small', type: 'button', 'aria-label': 'Close', onclick: () => toggle(false) }, ic('x'))),
    h('p', { class: 'hint' }, 'Sing along with your song — the blue bars are the melody, the dots are you: green = spot on, yellow = close, red = off. Octaves don’t count against you. Wear headphones so the mic only hears you.'),
    h('div', { class: 'kp-tools' },
      h('label', {}, 'Sing along with', pickTrack),
      knob(guideVol, { label: 'Guide vocal', reset: 0.15, size: 40, format: (v) => (v <= 0 ? 'Off' : `${Math.round(v * 100)}%`), help: 'How loud you hear the original vocal while you sing. Off = real karaoke: only the music. Turn it up if you need help remembering the melody.' }),
      startBtn, status),
    h('div', { class: 'kp-stage' }, h('div', { class: 'kp-scorebox' }, scoreBig, scoreSub, lineNow), cv),
    results);
  guideVol.addEventListener('input', () => { if (run) app.song.setDuck(run.id, Number(guideVol.value)); });
  pickTrack.addEventListener('change', () => { guide = null; });
  startBtn.addEventListener('click', start);
  function toggle(show = el.hidden) {
    el.hidden = !show;
    if (show) { fillTracks(); draw(app.song.position()); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } else stop();
  }
  return { el, toggle, stop, last: () => lastResult };
}
