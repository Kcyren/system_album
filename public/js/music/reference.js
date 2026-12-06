// Reference track A/B: load a professional song you like, then flip between
// A (your mix) and B (the reference) while the song plays — at the same volume,
// so you hear the real difference. It also measures loudness (LUFS) and compares
// bass / mids / highs, with plain-language tips. The reference is never exported.
import { audio, liveMaster, measureLoudness, bandBalance, BANDS } from './engine.js';
import { L } from './icons.js';

const fmtDb = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`;

export function referencePanel(app, { renderMix }) {
  const { h, toast } = app;
  const st = { buf: null, name: '', ref: null, mix: null, b: false, match: true, offset: 0, src: null, gain: null };
  const el = h('div', { class: 'ref panel', hidden: true, role: 'region', 'aria-label': 'Reference track A/B' });
  const fileIn = h('input', { type: 'file', accept: 'audio/*', hidden: true });
  const nameOut = h('b', { class: 'ref-name' }, 'No reference loaded');
  const status = h('span', { class: 'muted small', role: 'status' });
  const canvas = h('canvas', { class: 'ref-chart', height: '150', 'aria-label': 'Bass, mids and highs: your mix compared with the reference' });
  const tips = h('ul', { class: 'ref-tips' });
  const lufsA = h('output', { class: 'ref-lufs' }, '—');
  const lufsB = h('output', { class: 'ref-lufs' }, '—');
  const abA = h('button', { type: 'button', class: 'ref-key on', 'aria-pressed': 'true', title: 'Hear your mix' }, h('small', {}, 'A'), h('b', {}, 'My mix'));
  const abB = h('button', { type: 'button', class: 'ref-key', 'aria-pressed': 'false', title: 'Hear the reference song' }, h('small', {}, 'B'), h('b', {}, 'Reference'));
  const matchBox = h('input', { type: 'checkbox', checked: true });
  const offsetIn = h('input', { type: 'number', min: '0', step: '0.5', value: '0', 'aria-label': 'Reference starts at (seconds)' });

  // loudness-matched level of the reference (so "louder" doesn't fool your ears)
  const refLevel = () => {
    if (!st.match || !st.ref) return 1;
    const target = st.mix ? st.mix.lufs : -16; // your un-mastered mix is usually around -16
    return Math.min(1.5, 10 ** ((target - st.ref.lufs) / 20));
  };
  const setAB = (b) => {
    if (b && !st.buf) { toast('Load a reference song first.'); return; }
    st.b = b;
    abA.classList.toggle('on', !b); abA.setAttribute('aria-pressed', String(!b));
    abB.classList.toggle('on', b); abB.setAttribute('aria-pressed', String(b));
    app.song.setListenRef(b);
    if (st.gain) st.gain.gain.setTargetAtTime(b ? refLevel() : 0, audio().currentTime, 0.01);
    if (!app.song.isPlaying()) toast(b ? 'B: the reference plays when you press Play.' : 'A: your mix.');
  };
  abA.addEventListener('click', () => setAB(false));
  abB.addEventListener('click', () => setAB(true));
  matchBox.addEventListener('change', () => { st.match = matchBox.checked; if (st.gain && st.b) st.gain.gain.setTargetAtTime(refLevel(), audio().currentTime, 0.02); });
  offsetIn.addEventListener('change', () => { st.offset = Math.max(0, Number(offsetIn.value) || 0); });

  // follows the song's transport: the reference plays from the same moment
  app.song.addPlayHook({
    play(from, when) {
      this.stop();
      if (!st.buf) return;
      const ctx = audio();
      const g = ctx.createGain();
      g.gain.value = st.b ? refLevel() : 0;
      g.connect(liveMaster());
      const s = ctx.createBufferSource();
      s.buffer = st.buf;
      s.loop = true;
      s.connect(g);
      const at = (Math.max(0, from) + st.offset) % st.buf.duration;
      s.start(Math.max(ctx.currentTime, when + Math.max(0, -from)), at);
      st.src = s;
      st.gain = g;
    },
    stop() {
      try { st.src?.stop(); } catch { /* done */ }
      st.gain?.disconnect();
      st.src = null;
      st.gain = null;
    },
  });

  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0];
    fileIn.value = '';
    if (!f) return;
    status.textContent = 'Opening…';
    try {
      st.buf = await audio().decodeAudioData(await f.arrayBuffer());
      st.name = f.name.replace(/\.[a-z0-9]{2,5}$/i, '');
      nameOut.textContent = st.name;
      status.textContent = 'Measuring the reference…';
      const [lo, bands] = await Promise.all([measureLoudness(st.buf), bandBalance(st.buf)]);
      st.ref = { ...lo, bands };
      status.textContent = '';
      draw();
      toast('Reference loaded. Press Play, then switch A / B. Press “Analyse my mix” for loudness and tone tips.');
    } catch { status.textContent = 'Couldn’t read that file. Try an MP3, WAV or M4A.'; }
  });

  async function analyseMix(btn) {
    btn.disabled = true;
    status.textContent = 'Mixing your song to measure it…';
    try {
      const buf = await renderMix(false);
      if (!buf) return;
      status.textContent = 'Measuring your mix…';
      const [lo, bands] = await Promise.all([measureLoudness(buf), bandBalance(buf)]);
      st.mix = { ...lo, bands };
      status.textContent = '';
      if (st.gain && st.b) st.gain.gain.setTargetAtTime(refLevel(), audio().currentTime, 0.02);
      draw();
    } catch (e) { status.textContent = `Couldn’t analyse: ${e.message}`; } finally { btn.disabled = false; }
  }

  function draw() {
    lufsA.textContent = st.mix ? `${st.mix.lufs.toFixed(1)} LUFS` : '—';
    lufsB.textContent = st.ref ? `${st.ref.lufs.toFixed(1)} LUFS` : '—';
    const w = Math.max(240, canvas.clientWidth || 520);
    canvas.width = w;
    const H = canvas.height;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, H);
    const padL = 34;
    const padB = 22;
    const y = (db) => 8 + ((12 - Math.max(-24, Math.min(12, db))) / 36) * (H - padB - 8);
    const x = (i) => padL + (i / (BANDS.length - 1)) * (w - padL - 12);
    g.font = '600 10px DM Sans, sans-serif';
    g.fillStyle = '#7d8bab';
    for (const db of [12, 0, -12, -24]) { g.fillRect(padL, y(db), w - padL - 12, 1); g.fillText(`${db > 0 ? '+' : ''}${db}`, 4, y(db) + 3); }
    BANDS.forEach((f, i) => g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x(i) - 8, H - 6));
    const line = (bands, color) => {
      g.strokeStyle = color;
      g.lineWidth = 2.5;
      g.beginPath();
      bands.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
      g.stroke();
      g.fillStyle = color;
      bands.forEach((v, i) => { g.beginPath(); g.arc(x(i), y(v), 3, 0, Math.PI * 2); g.fill(); });
    };
    if (st.ref) line(st.ref.bands, '#ff5d73');
    if (st.mix) line(st.mix.bands, '#5b86ff');
    // tips in plain words
    const list = [];
    if (st.ref && st.mix) {
      const part = (a, b) => (st.mix.bands.slice(a, b).reduce((s, v) => s + v, 0) - st.ref.bands.slice(a, b).reduce((s, v) => s + v, 0)) / (b - a);
      const words = [['bass (kick, 808)', part(0, 3)], ['low-mids (warmth / mud)', part(3, 5)], ['mids (voice, snare)', part(5, 7)], ['highs (air, hi-hats)', part(7, 10)]];
      for (const [name, d] of words) {
        if (d > 2.5) list.push(`Your mix has about ${d.toFixed(0)} dB more ${name} than the reference — turn it down a little (Mixer → Low / Mid / High).`);
        else if (d < -2.5) list.push(`Your mix has about ${(-d).toFixed(0)} dB less ${name} than the reference — bring it up a little.`);
      }
      if (!list.length) list.push('Your tone is close to the reference — nice balance.');
      list.push(`Loudness: your mix plays at ${st.mix.lufs.toFixed(1)} LUFS, the reference at ${st.ref.lufs.toFixed(1)} LUFS. That gap is normal before mastering — “Master my song” on export brings it to about -14 LUFS (streaming loudness).`);
      if (st.mix.peak > -0.3) list.push(`Your mix peaks at ${fmtDb(st.mix.peak)} dB — lower the master fader a little so it never clips.`);
    } else if (st.ref) list.push('Now press “Analyse my mix” to compare.');
    else list.push('Load a song you want yours to sound like (same style). Then flip between A and B while it plays.');
    tips.replaceChildren(...list.map((t) => h('li', {}, t)));
  }

  el.append(
    h('div', { class: 'ch-head' }, h('b', {}, L('headphones', 'Reference track (A/B)')),
      h('button', { type: 'button', class: 'btn small', title: 'Close', onclick: () => { el.hidden = true; setAB(false); } }, L('x'))),
    h('div', { class: 'ref-top' },
      h('button', { type: 'button', class: 'btn small primary', onclick: () => fileIn.click() }, L('import', 'Load a reference song')), fileIn, nameOut,
      h('button', { type: 'button', class: 'btn small', onclick: (e) => analyseMix(e.currentTarget) }, L('search', 'Analyse my mix'))),
    h('div', { class: 'ref-deck' },
      h('div', { class: 'ref-ab', role: 'group', 'aria-label': 'Listen to' }, abA, abB),
      h('div', { class: 'ref-meters' },
        h('div', { class: 'ref-meter a' }, h('small', {}, 'A · My mix'), lufsA),
        h('div', { class: 'ref-meter b' }, h('small', {}, 'B · Reference'), lufsB)),
      h('div', { class: 'ref-opts' },
        h('label', { class: 'check', title: 'Plays the reference at the same loudness as your mix, so you compare the sound, not the volume' }, matchBox, 'Same loudness (fair compare)'),
        h('label', {}, 'Reference starts at', offsetIn, 's'))),
    canvas,
    h('div', { class: 'ref-legend' }, h('span', { class: 'a' }, 'My mix'), h('span', { class: 'b' }, 'Reference'), h('small', { class: 'muted' }, 'Tone balance per band (dB, relative). Lines close together = similar sound.')),
    tips, status);
  return {
    el,
    toggle() { el.hidden = !el.hidden; if (!el.hidden) { draw(); requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); } else setAB(false); },
  };
}
