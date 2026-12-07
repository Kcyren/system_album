// Studio-style channel fader + the "!" guide used next to controls.
// The fader drives a hidden <input type="range"> (min 0, max = loudest gain), so all existing
// code keeps listening to its 'input' / 'change' events. Up = louder, like on a real desk.
const CAP = 14; // fader cap height in px (keep in step with .fd-cap in studio.css)
const K = Math.log(1 / 1.5) / Math.log(0.75); // curve: 0 dB (gain 1) sits at 75 % of the travel, like real faders

// ---- "!" guide: a small button that opens a short plain-English explanation
let openTip = null;
function closeTip() { openTip?.pop.remove(); openTip?.btn.setAttribute('aria-expanded', 'false'); openTip = null; }
addEventListener('pointerdown', (e) => { if (openTip && !openTip.pop.contains(e.target) && e.target !== openTip.btn) closeTip(); }, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && openTip) { closeTip(); } }, true);
addEventListener('scroll', () => closeTip(), true);
export function info(title, text) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ms-info';
  btn.textContent = '!';
  btn.setAttribute('aria-label', `What is ${title}?`);
  btn.setAttribute('aria-expanded', 'false');
  btn.title = `What is ${title}?`;
  btn.addEventListener('pointerdown', (e) => e.stopPropagation()); // never starts a knob / fader drag
  btn.addEventListener('dblclick', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (openTip?.btn === btn) { closeTip(); return; }
    closeTip();
    const pop = document.createElement('div');
    pop.className = 'ms-info-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', title);
    const b = document.createElement('b');
    b.textContent = title;
    const p = document.createElement('p');
    p.textContent = text;
    pop.append(b, p);
    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth; const hgt = pop.offsetHeight;
    const x = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const y = r.bottom + 8 + hgt < innerHeight ? r.bottom + 8 : Math.max(8, r.top - hgt - 8);
    pop.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    btn.setAttribute('aria-expanded', 'true');
    openTip = { btn, pop };
  });
  return btn;
}

const lastDown = { key: '', t: 0, x: 0, y: 0 };
const toPos = (g, max) => (g <= 0 ? 0 : Math.min(1, (g / max) ** (1 / K)));
const toGain = (p, max) => max * Math.max(0, Math.min(1, p)) ** K;
const dbOf = (g) => (g <= 0.0005 ? -Infinity : 20 * Math.log10(g));

/**
 * fader(range, { color, meter, format, height })
 * meter: an element placed next to the fader (the level meter)
 */
export function fader(range, { color = '#5b86ff', meter = null, height = 170, label = 'Volume' } = {}) {
  const max = Number(range.max || 1.5);
  range.hidden = true;
  range.dataset.noReadout = '';
  range.tabIndex = -1;
  // code may also set range.value directly (presets, undo, loading a song): keep the control in step
  const vd = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  Object.defineProperty(range, 'value', { configurable: true, get() { return vd.get.call(this); }, set(v) { vd.set.call(this, v); paint(); } });
  const el = document.createElement('div');
  el.className = 'fd';
  el.style.setProperty('--fd-h', `${height}px`);
  el.style.setProperty('--c', color);
  // the printed scale: dB marks at their real place on the travel
  const scale = document.createElement('div');
  scale.className = 'fd-scale';
  scale.setAttribute('aria-hidden', 'true');
  const maxDb = Math.round(dbOf(max) * 10) / 10;
  for (const db of [maxDb, 0, -6, -12, -24]) { // -48 sits on top of -∞, so it's left out
    const s = document.createElement('span');
    s.style.bottom = `${toPos(10 ** (db / 20), max) * 100}%`;
    s.textContent = db === 0 ? '0' : `${db > 0 ? '+' : ''}${Math.round(db)}`;
    if (db === 0) s.className = 'zero';
    scale.append(s);
  }
  const inf = document.createElement('span');
  inf.style.bottom = '0%';
  inf.textContent = '-∞';
  scale.append(inf);
  const slot = document.createElement('div');
  slot.className = 'fd-slot';
  slot.tabIndex = 0;
  slot.setAttribute('role', 'slider');
  slot.setAttribute('aria-label', label);
  slot.setAttribute('aria-orientation', 'vertical');
  slot.title = 'Drag up = louder · down = quieter (Shift = fine) · scroll · double-click = back to 0 dB';
  const cap = document.createElement('div');
  cap.className = 'fd-cap';
  const unity = document.createElement('i');
  unity.className = 'fd-unity';
  unity.style.bottom = `calc(${CAP / 2}px + (100% - ${CAP}px) * ${toPos(1, max).toFixed(4)})`;
  slot.append(unity, cap);
  el.append(scale, slot);
  if (meter) el.append(meter);
  el.append(range);

  function paint() {
    const g = Number(range.value);
    const p = toPos(g, max);
    cap.style.bottom = `calc((100% - ${CAP}px) * ${p.toFixed(4)})`;
    slot.style.setProperty('--fill', `${p * 100}%`);
    const db = dbOf(g);
    slot.setAttribute('aria-valuenow', String(g));
    slot.setAttribute('aria-valuetext', Number.isFinite(db) ? `${db.toFixed(1)} dB` : 'off');
    el.classList.toggle('off', g <= 0.0005);
  }
  function set(g, commit = false) {
    const v = Math.round(Math.max(0, Math.min(max, g)) * 100) / 100;
    if (v !== Number(range.value)) { range.value = String(v); range.dispatchEvent(new Event('input', { bubbles: true })); }
    paint();
    if (commit) range.dispatchEvent(new Event('change', { bubbles: true }));
  }
  slot.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    slot.focus();
    // a second press soon after the first = double-click: back to 0 dB. (Done here, not with
    // 'dblclick', because the mixer may redraw between the two clicks.)
    const t = performance.now();
    if (lastDown.key === label && t - lastDown.t < 350 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 6) { lastDown.t = 0; set(1, true); return; }
    Object.assign(lastDown, { key: label, t, x: e.clientX, y: e.clientY });
    const travel = slot.clientHeight - CAP;
    const r = slot.getBoundingClientRect();
    // clicking the slot (not the cap) jumps there; dragging moves from where it is
    const capR = cap.getBoundingClientRect();
    if (e.clientY < capR.top - 2 || e.clientY > capR.bottom + 2) set(toGain((r.bottom - CAP / 2 - e.clientY) / travel, max));
    const y0 = e.clientY; const p0 = toPos(Number(range.value), max);
    el.classList.add('moving');
    try { slot.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const move = (ev) => set(toGain(p0 + ((y0 - ev.clientY) / travel) * (ev.shiftKey ? 0.25 : 1), max));
    const up = () => {
      slot.removeEventListener('pointermove', move);
      slot.removeEventListener('pointerup', up);
      slot.removeEventListener('pointercancel', up);
      el.classList.remove('moving');
      range.dispatchEvent(new Event('change', { bubbles: true }));
    };
    slot.addEventListener('pointermove', move);
    slot.addEventListener('pointerup', up);
    slot.addEventListener('pointercancel', up);
  });
  slot.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); set(1, true); });
  let wheelTimer = 0;
  slot.addEventListener('wheel', (e) => {
    e.preventDefault();
    set(toGain(toPos(Number(range.value), max) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.005 : 0.02), max));
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => range.dispatchEvent(new Event('change', { bubbles: true })), 300);
  }, { passive: false });
  slot.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.005 : 0.02;
    const p = toPos(Number(range.value), max);
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(toGain(p + step, max), true);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(toGain(p - step, max), true);
    else if (e.key === 'Home' || e.key === 'Delete') set(1, true);
    else if (e.key === 'End') set(0, true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  range.addEventListener('input', paint);
  paint();
  return el;
}
