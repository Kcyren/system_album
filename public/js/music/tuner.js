// Voice tuner: shows the note you sing, how sharp/flat you are, whether it
// fits the song key, and a pitch trail. Reference notes to sing along with.
import { audio, liveMaster, detectPitch, ftom, mtof, noteName, inScale, snapToScale, SCALES, INSTRUMENTS } from './engine.js';
import { micPanel } from './app.js';
import { L, ic, setL } from './icons.js';

export function tunerView(app) {
  const { h } = app;
  const big = h('div', { class: 'ms-tuner-note' }, '—');
  const sub = h('div', { class: 'ms-tuner-sub' }, 'Turn the mic on and sing or hum one long note.');
  const needle = h('i');
  const meter = h('div', { class: 'ms-tuner-meter' }, h('span', {}, 'flat'), h('b'), h('span', {}, 'sharp'), needle);
  const badge = h('span', { class: 'ms-tuner-badge' });
  const trail = h('canvas', { class: 'ms-tuner-trail', 'aria-label': 'Your pitch over the last few seconds. Lines show the notes of the song key.' });
  const mic = micPanel(app, { compact: true });
  const history = [];
  let raf = 0;
  let smooth = 0;

  function drawTrail() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = trail.clientWidth || 600;
    const hh = trail.clientHeight || 160;
    trail.width = Math.round(w * dpr);
    trail.height = Math.round(hh * dpr);
    const g = trail.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#070a16';
    g.fillRect(0, 0, w, hh);
    const voiced = history.filter((p) => p);
    const centre = voiced.length ? voiced.reduce((a, b) => a + b, 0) / voiced.length : 60;
    const lo = Math.round(centre) - 7;
    const hi = Math.round(centre) + 7;
    const y = (m) => hh - ((m - lo) / (hi - lo)) * hh;
    g.font = '600 10px DM Sans, sans-serif';
    for (let m = lo; m <= hi; m += 1) {
      const ok = inScale(m, app.settings.key, app.settings.scale);
      g.fillStyle = ok ? '#ffffff22' : '#ffffff08';
      g.fillRect(0, Math.round(y(m)), w, 1);
      if (ok) { g.fillStyle = '#8f9cb9'; g.fillText(noteName(m), 4, y(m) - 3); }
    }
    g.strokeStyle = '#7ee0a1';
    g.lineWidth = 2.5;
    g.beginPath();
    let pen = false;
    history.forEach((p, i) => {
      const x = (i / 300) * w;
      if (!p) { pen = false; return; }
      if (pen) g.lineTo(x, y(p)); else g.moveTo(x, y(p));
      pen = true;
    });
    g.stroke();
  }

  function loop() {
    const d = app.mic.samples();
    let f = 0;
    if (d) f = detectPitch(d, audio().sampleRate);
    if (f > 60 && f < 1200) {
      const m = ftom(f);
      smooth = smooth && Math.abs(smooth - m) < 1 ? smooth * 0.7 + m * 0.3 : m;
      const nearest = Math.round(smooth);
      const cents = Math.round((smooth - nearest) * 100);
      big.textContent = noteName(nearest);
      sub.textContent = `${f.toFixed(1)} Hz · ${cents > 0 ? '+' : ''}${cents} cents`;
      needle.style.left = `${50 + cents}%`;
      meter.classList.toggle('good', Math.abs(cents) <= 10);
      const ok = inScale(nearest, app.settings.key, app.settings.scale);
      badge.textContent = ok ? `Fits ${app.keyLabel()}` : `Not in ${app.keyLabel()} — closest: ${noteName(snapToScale(smooth, app.settings.key, app.settings.scale))}`;
      badge.className = `ms-tuner-badge ${ok ? 'ok' : 'bad'}`;
      history.push(smooth);
    } else history.push(0);
    while (history.length > 300) history.shift();
    drawTrail();
    raf = requestAnimationFrame(loop);
  }

  // reference notes of the key, to sing along with
  const refs = h('div', { class: 'ms-chips' });
  function drawRefs() {
    const { key, scale } = app.settings;
    const root = 48 + key;
    refs.replaceChildren(...[...SCALES[scale], 12].map((s) => {
      const m = root + s;
      return h('button', {
        type: 'button', class: 'ms-chip',
        onclick: () => { const ctx = audio(); INSTRUMENTS.organ.on(ctx, liveMaster(), ctx.currentTime, m, 0.7).stop(ctx.currentTime + 1.5); },
      }, `${noteName(m)} · ${mtof(m).toFixed(0)} Hz`);
    }));
  }
  app.onChange((p) => { if ('key' in p || 'scale' in p) drawRefs(); });
  drawRefs();

  const el = h('div', { class: 'ms-tuner' },
    h('div', { class: 'panel' },
      mic,
      h('div', { class: 'ms-tuner-main' }, big, sub, meter, badge),
      trail,
      h('p', { class: 'hint' }, 'The needle in the middle (green) means you’re right on the note. The lines in the trail are the notes of your song key — try to land on them. Auto-tune does this for you after recording.')),
    h('div', { class: 'panel' }, h('h3', {}, 'Sing-along notes'), h('p', { class: 'muted small' }, 'Tap a note, then sing it back and watch the tuner. Great warm-up before recording.'), refs),
  );
  return {
    el,
    show() { mic.refresh(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); },
    hide() { cancelAnimationFrame(raf); },
  };
}
