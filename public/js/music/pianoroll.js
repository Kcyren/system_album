// Piano roll: edit the notes of a melody (or drum) clip with the mouse / finger.
// Click empty space = add a note · drag a note = move it · drag its right edge = longer/shorter
// · click a note then Delete (or the trash button) = remove · Quantize = snap everything to the grid.
// Notes: { m: pitch (or pad number), t: start (s, from clip start), d: length (s), v: 0..1 }
import { PADS, NOTE_NAMES, inScale, INSTRUMENTS, instrumentGroups, audio, liveMaster, playPad } from './engine.js';
import { L, ic } from './icons.js';

export function pianoRoll(app, { clip, onChange, onClose, onPlay }) {
  const { h } = app;
  const isPads = clip.inst === 'pads';
  const beat = () => 60 / app.settings.bpm;
  let gridDiv = 4; // 4 = 16th notes
  let pxPerBeat = 90;
  const rowH = matchMedia('(max-width: 650px)').matches ? 22 : 16;
  const KEYW = isPads ? 108 : 52;
  let selected = null;
  const notes = clip.notes;

  // which rows to show
  const rows = () => {
    if (isPads) return PADS.map((p, i) => i); // Kick, Snare, Clap… at the top, like the pads
    const ms = notes.map((n) => n.m);
    const lo = Math.max(24, Math.min(48, ...ms) - 7);
    const hi = Math.min(100, Math.max(72, ...ms) + 7);
    return Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
  };
  let rowList = rows();
  const rowOf = (m) => rowList.indexOf(m);

  const canvas = h('canvas', { class: 'pr-canvas', 'aria-label': 'Notes. Click to add, drag to move, drag the right edge to change length.' });
  const scroller = h('div', { class: 'pr-scroll' }, canvas);
  const info = h('span', { class: 'muted small' });

  const snap = (sec) => { const g = beat() / gridDiv; return gridDiv ? Math.round(sec / g) * g : sec; };
  const size = () => {
    const beats = Math.ceil(clip.dur / beat()) + 1;
    return { w: KEYW + beats * pxPerBeat, hgt: rowList.length * rowH };
  };
  const X = (sec) => KEYW + (sec / beat()) * pxPerBeat;
  const T = (x) => ((x - KEYW) / pxPerBeat) * beat();

  function draw() {
    const { w, hgt } = size();
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${hgt}px`;
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0a0e1a';
    g.fillRect(0, 0, w, hgt);
    // rows
    rowList.forEach((m, r) => {
      const y = r * rowH;
      const black = !isPads && [1, 3, 6, 8, 10].includes(m % 12);
      const fits = !isPads && inScale(m, app.settings.key, app.settings.scale);
      g.fillStyle = isPads ? (r % 2 ? '#0d1222' : '#0b1020') : black ? '#080b15' : fits ? '#111a33' : '#0c1121';
      g.fillRect(KEYW, y, w - KEYW, rowH);
      g.fillStyle = '#ffffff0a';
      g.fillRect(KEYW, y + rowH - 1, w - KEYW, 1);
      // keys / names on the left
      g.fillStyle = isPads ? '#151b30' : black ? '#1b1e27' : '#e9ecf3';
      g.fillRect(0, y, KEYW - 2, rowH - 1);
      g.font = '600 10px DM Sans, sans-serif';
      g.textBaseline = 'middle';
      g.fillStyle = isPads ? PADS[m].color : black ? '#9aa3b8' : '#5b6378';
      const label = isPads ? PADS[m].name : (m % 12 === 0 || rowH >= 18) ? `${NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}` : '';
      g.fillText(label, 6, y + rowH / 2);
      if (fits && !black) { g.fillStyle = '#5b86ff'; g.fillRect(KEYW - 6, y + 3, 3, rowH - 7); }
    });
    // beats and bars
    const beats = Math.ceil(clip.dur / beat()) + 1;
    for (let b = 0; b <= beats * gridDiv; b += 1) {
      const x = KEYW + (b / gridDiv) * pxPerBeat;
      g.fillStyle = b % (4 * gridDiv) === 0 ? '#ffffff38' : b % gridDiv === 0 ? '#ffffff18' : '#ffffff08';
      g.fillRect(Math.round(x), 0, 1, hgt);
    }
    // end of clip
    g.fillStyle = '#00000066';
    g.fillRect(X(clip.dur), 0, w - X(clip.dur), hgt);
    // notes
    for (const n of notes) {
      const r = rowOf(n.m);
      if (r < 0) continue;
      const x = X(n.t);
      const nw = Math.max(4, (n.d / beat()) * pxPerBeat - 1);
      const color = isPads ? PADS[n.m].color : '#5b86ff';
      g.fillStyle = n === selected ? '#ffffff' : color;
      g.globalAlpha = 0.45 + 0.55 * (n.v ?? 0.8);
      g.beginPath();
      if (g.roundRect) g.roundRect(x + 1, r * rowH + 1, nw, rowH - 3, 3); else g.rect(x + 1, r * rowH + 1, nw, rowH - 3);
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = '#00000055';
      g.fillRect(x + nw - 3, r * rowH + 3, 2, rowH - 7); // resize grip
    }
    info.textContent = `${notes.length} note${notes.length === 1 ? '' : 's'}${selected ? ' · 1 selected (Delete to remove)' : ''}`;
  }

  // preview a note
  function hear(m, v = 0.8) {
    const ctx = audio();
    if (isPads) playPad(ctx, liveMaster(), ctx.currentTime, m, app.customPads, { vel: v });
    else (INSTRUMENTS[clip.inst] || INSTRUMENTS.piano).on(ctx, liveMaster(), ctx.currentTime, m, v).stop(ctx.currentTime + 0.35);
  }

  let changed = false;
  const touch = () => { changed = true; onChange?.(false); };
  const hit = (x, y) => {
    const r = Math.floor(y / rowH);
    for (let i = notes.length - 1; i >= 0; i -= 1) {
      const n = notes[i];
      if (rowOf(n.m) !== r) continue;
      const x0 = X(n.t);
      const x1 = X(n.t + n.d);
      if (x >= x0 && x <= x1 + 2) return { n, edge: x > x1 - 8 };
    }
    return null;
  };
  canvas.addEventListener('pointerdown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < KEYW) { const m = rowList[Math.floor(y / rowH)]; if (m !== undefined) hear(m); return; }
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* fine */ }
    onChange?.(true); // remember for undo
    let target = hit(x, y);
    let mode = target?.edge ? 'resize' : 'move';
    if (!target) {
      const m = rowList[Math.floor(y / rowH)];
      if (m === undefined) return;
      const t = Math.max(0, Math.min(clip.dur - 0.05, gridDiv ? Math.floor(T(x) / (beat() / gridDiv)) * (beat() / gridDiv) : T(x)));
      const n = { m, t, d: gridDiv ? beat() / gridDiv * (isPads ? 1 : 2) : beat() / 2, v: 0.85 };
      notes.push(n);
      target = { n };
      mode = 'resize';
      hear(m);
    } else hear(target.n.m, target.n.v);
    selected = target.n;
    const start = { x, y, t: selected.t, d: selected.d, m: selected.m };
    draw();
    const move = (ev) => {
      const cx = ev.clientX - rect.left;
      const cy = ev.clientY - rect.top;
      if (mode === 'resize') {
        const end = Math.max(selected.t + 0.03, snap(start.t + start.d + T(cx) - T(start.x)) || selected.t + 0.03);
        selected.d = Math.min(clip.dur - selected.t, end - selected.t);
      } else {
        selected.t = Math.max(0, Math.min(clip.dur - selected.d, snap(start.t + T(cx) - T(start.x))));
        const r = Math.floor(cy / rowH);
        const m = rowList[Math.max(0, Math.min(rowList.length - 1, r))];
        if (m !== selected.m) { selected.m = m; hear(m, selected.v); }
      }
      draw();
    };
    const up = () => {
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      touch();
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  });

  function removeSelected() {
    if (!selected) return;
    onChange?.(true);
    notes.splice(notes.indexOf(selected), 1);
    selected = null;
    draw();
    touch();
  }
  const key = (e) => {
    if (!panel.isConnected) { removeEventListener('keydown', key); return; }
    if (e.target.closest?.('input, select, textarea')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); e.stopPropagation(); removeSelected(); }
  };
  addEventListener('keydown', key, true);

  // controls
  const gridSel = h('select', { 'aria-label': 'Grid' }, ...[[1, '1/4 (beats)'], [2, '1/8'], [4, '1/16'], [8, '1/32'], [0, 'Off (free)']].map(([v, l]) => h('option', { value: String(v) }, l)));
  gridSel.value = '4';
  gridSel.addEventListener('change', () => { gridDiv = Number(gridSel.value); draw(); });
  const instSel = isPads ? null : h('select', { 'aria-label': 'Instrument' }, ...Object.entries(instrumentGroups()).map(([grp, list]) => h('optgroup', { label: grp }, ...list.map(([id, name]) => h('option', { value: id }, name)))));
  if (instSel) {
    instSel.value = clip.inst;
    instSel.addEventListener('change', () => { onChange?.(true); clip.inst = instSel.value; touch(); });
  }
  const quantize = () => {
    if (!gridDiv) return app.toast('Pick a grid first (e.g. 1/16).');
    onChange?.(true);
    const g = beat() / gridDiv;
    for (const n of notes) { n.t = Math.round(n.t / g) * g; n.d = Math.max(g, Math.round(n.d / g) * g); }
    draw();
    touch();
    app.toast('Notes snapped to the grid — perfectly on time.');
  };
  const transpose = (s) => {
    if (isPads) return;
    onChange?.(true);
    for (const n of notes) n.m = Math.max(24, Math.min(100, n.m + s));
    rowList = rows();
    draw();
    touch();
  };
  const zoom = (f) => { pxPerBeat = Math.max(30, Math.min(260, pxPerBeat * f)); draw(); };
  // groove: applied when the clip is rendered, so the notes you see stay on the grid
  const groove = (key, label, max, title) => {
    const r = h('input', { type: 'range', min: '0', max: String(max), step: '0.02', value: String(clip[key] || 0), 'aria-label': label });
    const out = h('output', {}, `${Math.round(((clip[key] || 0) / max) * 100)}%`);
    r.addEventListener('input', () => { out.textContent = `${Math.round((Number(r.value) / max) * 100)}%`; });
    r.addEventListener('change', () => { onChange?.(true); clip[key] = Number(r.value); touch(); });
    r.addEventListener('dblclick', () => { r.value = '0'; out.textContent = '0%'; onChange?.(true); clip[key] = 0; touch(); });
    return h('label', { class: 'pr-groove', title: `${title} (double-click: off)` }, label, r, out);
  };
  const btn = (label, title, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', title, 'aria-label': title, onclick: fn }, label);

  const panel = h('div', { class: 'pr' },
    h('div', { class: 'pr-head' },
      h('b', {}, L(isPads ? 'grid' : 'piano', isPads ? 'Drum editor' : 'Piano roll')),
      h('span', { class: 'muted small' }, clip.name || ''),
      info,
      btn(L('play', 'Play'), 'Play this clip', () => onPlay?.(), 'btn small primary'),
      btn(L('x', 'Done'), 'Close the editor', () => close())),
    h('div', { class: 'pr-tools' },
      instSel ? h('label', {}, 'Sound', instSel) : null,
      h('label', {}, 'Grid', gridSel),
      btn(L('target', 'Quantize'), 'Snap every note to the grid', quantize),
      groove('swing', 'Swing', 0.4, 'Pushes every 2nd 16th note late — a bouncy, laid-back feel'),
      groove('human', 'Humanize', 1, 'Tiny timing and loudness differences, like a real player'),
      isPads ? null : btn('−1', 'Move all notes down a semitone', () => transpose(-1)),
      isPads ? null : btn('+1', 'Move all notes up a semitone', () => transpose(1)),
      isPads ? null : btn('Oct −', 'All notes an octave lower', () => transpose(-12)),
      isPads ? null : btn('Oct +', 'All notes an octave higher', () => transpose(12)),
      btn(L('trash', 'Delete note'), 'Delete the selected note (Delete key)', removeSelected),
      btn(L('zoomout'), 'Zoom out', () => zoom(1 / 1.4)),
      btn(L('zoomin'), 'Zoom in', () => zoom(1.4))),
    scroller,
    h('p', { class: 'hint' }, isPads
      ? 'Click a row to add a hit, drag to move it, click a hit then Delete to remove it. Each row is a pad sound.'
      : 'Click to add a note, drag it to move (up/down = pitch), drag its right edge to make it longer. Blue-marked rows fit the song key. Click the piano on the left to hear a note.'));
  function close() {
    removeEventListener('keydown', key, true);
    panel.remove();
    onClose?.(changed);
  }
  requestAnimationFrame(() => {
    draw();
    // start scrolled to the notes
    const first = notes.length ? Math.min(...notes.map((n) => rowOf(n.m)).filter((r) => r >= 0)) : rowOf(60);
    scroller.scrollTop = Math.max(0, (first - 3) * rowH);
  });
  return { el: panel, close, redraw: draw };
}
