// Studio-style rotary knob, driven by (and driving) a normal <input type="range">, so
// all existing code keeps listening to the range's 'input' / 'change' events.
//   drag up / down to turn (Shift = fine) · mouse wheel · arrow keys · double-click = reset
import { info } from './fader.js';

const NS = 'http://www.w3.org/2000/svg';
const A0 = -135; const A1 = 135; // the knob turns 270°
const svg = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const polar = (cx, cy, r, deg) => { const a = ((deg - 90) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
function arc(cx, cy, r, from, to) {
  if (Math.abs(to - from) < 0.01) return '';
  const [x0, y0] = polar(cx, cy, r, Math.min(from, to));
  const [x1, y1] = polar(cx, cy, r, Math.max(from, to));
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${Math.abs(to - from) > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/**
 * knob(range, { label, help, format, reset, size, color })
 * Returns the knob element; the range stays inside it (hidden) and keeps working.
 */
export function knob(range, { label = '', help = '', format = (v) => String(v), reset = null, size = 52, color = '#5b86ff' } = {}) {
  const min = Number(range.min || 0);
  const max = Number(range.max || 100);
  const step = Number(range.step || 1);
  const bipolar = min < 0 && max > 0; // pan, EQ: the ring fills from the centre
  const home = reset ?? (bipolar ? 0 : min);
  range.hidden = true;
  range.dataset.noReadout = '';
  range.tabIndex = -1;
  // code may also set range.value directly (presets, undo, loading a song): keep the control in step
  const vd = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  Object.defineProperty(range, 'value', { configurable: true, get() { return vd.get.call(this); }, set(v) { vd.set.call(this, v); paint(); } });

  const S = 100; const C = S / 2; const R = 40;
  const face = svg('svg', { viewBox: `0 0 ${S} ${S}`, width: String(size), height: String(size), 'aria-hidden': 'true', class: 'kn-svg' });
  // tick marks around the knob, like printed on a console
  for (let i = 0; i <= 10; i += 1) {
    const a = A0 + ((A1 - A0) * i) / 10;
    const [x0, y0] = polar(C, C, 47, a); const [x1, y1] = polar(C, C, i % 5 === 0 ? 42 : 44, a);
    face.append(svg('line', { x1: x0, y1: y0, x2: x1, y2: y1, class: `kn-tick${i % 5 === 0 ? ' major' : ''}` }));
  }
  face.append(svg('path', { d: arc(C, C, R, A0, A1), class: 'kn-track' }));
  const fill = svg('path', { d: '', class: 'kn-fill', style: `stroke:${color}` });
  face.append(fill);
  face.append(svg('circle', { cx: C, cy: C, r: 31, class: 'kn-cap' }));
  face.append(svg('circle', { cx: C, cy: C, r: 26, class: 'kn-top' }));
  const pointer = svg('line', { x1: C, y1: C - 10, x2: C, y2: C - 25, class: 'kn-pointer' });
  face.append(pointer);

  const lcd = document.createElement('output');
  lcd.className = 'kn-lcd';
  const name = document.createElement('span');
  name.className = 'kn-name';
  name.textContent = label;
  const el = document.createElement('div');
  el.className = 'kn';
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', label || range.getAttribute('aria-label') || 'Knob');
  el.setAttribute('aria-valuemin', String(min));
  el.setAttribute('aria-valuemax', String(max));
  el.title = 'Drag up/down (Shift = fine) · scroll · arrow keys · double-click = reset';
  el.append(face, name, lcd, range);
  if (help) el.append(info(label || 'this knob', help)); // the "!" guide: what it is, in plain words

  const frac = (v) => (v - min) / (max - min || 1);
  function paint() {
    const v = Number(range.value);
    const a = A0 + (A1 - A0) * frac(v);
    const from = bipolar ? A0 + (A1 - A0) * frac(0) : A0;
    fill.setAttribute('d', arc(C, C, R, from, a));
    pointer.setAttribute('transform', `rotate(${a} ${C} ${C})`);
    const text = format(v);
    lcd.textContent = text;
    el.setAttribute('aria-valuenow', String(v));
    el.setAttribute('aria-valuetext', text);
    el.classList.toggle('on', Math.abs(v - home) > step / 2); // lit when it's doing something
  }
  const snap = (v) => { const s = Math.round((v - min) / step) * step + min; return Math.min(max, Math.max(min, Number(s.toFixed(6)))); };
  function set(v, commit = false) {
    const nv = snap(v);
    if (nv !== Number(range.value)) {
      range.value = String(nv);
      range.dispatchEvent(new Event('input', { bubbles: true }));
    }
    paint();
    if (commit) range.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // drag up / down
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    el.focus();
    el.classList.add('turning');
    const y0 = e.clientY; const v0 = Number(range.value);
    let fine = e.shiftKey;
    try { el.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const move = (ev) => {
      fine = ev.shiftKey;
      set(v0 + ((y0 - ev.clientY) / (fine ? 600 : 150)) * (max - min));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.classList.remove('turning');
      range.dispatchEvent(new Event('change', { bubbles: true }));
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  el.addEventListener('click', (e) => e.stopPropagation()); // inside clickable track headers / labels
  el.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); set(home, true); });
  // wheel: only while the pointer is on the knob (the page still scrolls everywhere else)
  let wheelTimer = 0;
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    set(Number(range.value) + dir * Math.max(step, (max - min) / (e.shiftKey ? 200 : 50)));
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => range.dispatchEvent(new Event('change', { bubbles: true })), 300);
  }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const big = (max - min) / 10;
    const by = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: big, PageDown: -big }[e.key];
    if (by != null) set(Number(range.value) + by * (e.shiftKey && Math.abs(by) === step ? 5 : 1), true);
    else if (e.key === 'Home') set(min, true);
    else if (e.key === 'End') set(max, true);
    else if (e.key === 'Delete' || e.key === 'Backspace') set(home, true);
    else return;
    e.preventDefault();
    e.stopPropagation(); // don't also move the playhead / delete a clip
  });
  // the range may be changed by code (presets, undo): keep the knob in step
  range.addEventListener('input', paint);
  paint();
  el.refresh = paint;
  return el;
}
