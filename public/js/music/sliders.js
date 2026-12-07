// Every slider in the studio shows its number: a readout next to it (when it has none)
// and a bubble over the handle while you drag, so you can see exactly what you set.

// volume as 0–100 of the slider (0 = off, 100 = the slider's max) and a word for it
export const volNum = (v, max = 1.5) => Math.round((Math.max(0, v) / max) * 100);
export function volWord(n) {
  if (n <= 0) return 'Off';
  if (n <= 30) return 'Low';
  if (n <= 75) return 'Medium';
  if (n < 100) return 'High';
  return 'Max';
}
export const volText = (v, max = 1.5) => { const n = volNum(v, max); return `${n} · ${volWord(n)}`; };

const decimals = (step) => { const s = String(step); return s.includes('.') ? Math.min(2, s.split('.')[1].length) : 0; };
const isVolume = (r, label) => r.classList.contains('ms-fader') || r.classList.contains('dj-chfader') || /volume|level|\bvol\b/i.test(label);

// the text for a slider's current value
export function rangeText(r) {
  if (typeof r.fmtValue === 'function') return r.fmtValue(Number(r.value));
  const v = Number(r.value);
  const min = Number(r.min || 0);
  const max = Number(r.max || 100);
  const label = `${r.getAttribute('aria-label') || ''} ${r.title || ''}`;
  if (isVolume(r, label)) return volText(v - min, max - min);
  if (/cross ?fader/i.test(label)) { const n = Math.round(((v - min) / (max - min)) * 100); return `A ${100 - n} · B ${n}`; }
  if (/left|right|\bpan\b/i.test(label) && min < 0) return Math.abs(v) < 0.025 ? 'Centre' : `${Math.round(Math.abs(v / max) * 100)}% ${v < 0 ? 'L' : 'R'}`;
  if (/tempo/i.test(label) && min < 0) return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
  if (/millisecond|timing/i.test(label)) return `${v > 0 ? '+' : ''}${Math.round(v)} ms`;
  if (min < 0) return `${v > 0 ? '+' : ''}${v.toFixed(decimals(r.step || 1))}`;
  return `${Math.round(((v - min) / (max - min)) * 100)}%`;
}

export function sliderValues(root) {
  // a readout next to sliders that don't show their value yet
  const done = new WeakSet();
  function addReadout(r) {
    if (done.has(r) || r.dataset.noReadout != null) return;
    done.add(r);
    const parent = r.parentElement;
    if (!parent || parent.querySelector(':scope > output, :scope > .ms-db, :scope > .ms-val')) return; // already shows a value
    const next = r.nextElementSibling;
    if (next && /^(SPAN|B|SMALL)$/.test(next.tagName) && /d/.test(next.textContent)) return;
    const out = document.createElement('output');
    out.className = 'ms-rv';
    const show = () => { out.textContent = rangeText(r); };
    show();
    r.addEventListener('input', show);
    r.after(out);
  }
  const scan = (node) => {
    if (node.nodeType !== 1) return;
    if (node.matches('input[type=range]')) addReadout(node);
    node.querySelectorAll?.('input[type=range]').forEach(addReadout);
  };
  scan(root);
  const mo = new MutationObserver((list) => { for (const m of list) m.addedNodes.forEach(scan); });
  mo.observe(root, { childList: true, subtree: true });

  // the bubble over the handle while dragging
  const tip = document.createElement('div');
  tip.className = 'ms-rtip';
  tip.hidden = true;
  let hideTimer = 0;
  function place(r) {
    if (!r.offsetParent) return; // hidden (a knob drives it and shows its own value)
    if (!tip.isConnected) document.body.append(tip);
    tip.textContent = rangeText(r);
    tip.hidden = false;
    const b = r.getBoundingClientRect();
    const min = Number(r.min || 0); const max = Number(r.max || 100);
    const f = (Number(r.value) - min) / (max - min || 1);
    const vertical = getComputedStyle(r).writingMode.startsWith('vertical');
    const tw = tip.offsetWidth; const th = tip.offsetHeight;
    let x; let y;
    if (vertical) { x = b.left - tw - 6; y = b.bottom - 8 - f * (b.height - 16) - th / 2; } else { x = b.left + 8 + f * (b.width - 16) - tw / 2; y = b.top - th - 6; }
    tip.style.transform = `translate(${Math.round(Math.max(4, Math.min(innerWidth - tw - 4, x)))}px, ${Math.round(Math.max(4, y))}px)`;
  }
  const isOurs = (e) => e.target instanceof HTMLInputElement && e.target.type === 'range' && root.contains(e.target);
  const hideSoon = (ms) => { clearTimeout(hideTimer); hideTimer = setTimeout(() => { tip.hidden = true; }, ms); };
  // shown while the value moves; always goes away by itself (even if the slider is redrawn mid-drag)
  const onInput = (e) => { if (!isOurs(e)) return; place(e.target); hideSoon(e.type === 'input' ? 1500 : 1200); };
  const onEnd = (e) => { if (isOurs(e)) hideSoon(700); };
  const onAnyUp = () => { if (!tip.hidden) hideSoon(700); };
  root.addEventListener('input', onInput);
  root.addEventListener('pointerdown', onInput);
  root.addEventListener('change', onEnd);
  root.addEventListener('pointerup', onEnd);
  root.addEventListener('focusout', onEnd);
  addEventListener('pointerup', onAnyUp, true);
  return { destroy() { mo.disconnect(); root.removeEventListener('input', onInput); root.removeEventListener('pointerdown', onInput); root.removeEventListener('change', onEnd); root.removeEventListener('pointerup', onEnd); root.removeEventListener('focusout', onEnd); removeEventListener('pointerup', onAnyUp, true); clearTimeout(hideTimer); tip.remove(); } };
}
