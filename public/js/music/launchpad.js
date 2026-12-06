// Launchpad X (and any MIDI keyboard / pad controller) support via Web MIDI.
// The Launchpad is switched to "Programmer mode" so the studio controls every
// pad and its light. Layout of the 8×8 grid (row 1 = bottom):
//   rows 1-4, left half   → the 16 drum pads (Kick bottom-left)
//   rows 1-2, right half  → 7 chord pads in the song key + ▶ beat on/off
//   rows 3-4, right half  → mute / unmute the 8 beat rows (live performance)
//   rows 5-8              → notes of the song key (one octave per row, 8 = octave)
//   side buttons          → ▶ beat · ▶ song · ⏺ record · octave ↑↓
import { PADS, SCALES, chordOn, NOTE_NAMES } from './engine.js';
import { L, ic, setL } from './icons.js';

const SYSEX_HEAD = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x0c];
const ROW_SIDE = { 8: 89, 7: 79, 6: 69, 5: 59, 4: 49, 3: 39, 2: 29, 1: 19 };

const hexRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const dim = (hex, k) => { const [r, g, b] = hexRgb(hex); return `#${[r, g, b].map((v) => Math.round(v * k).toString(16).padStart(2, '0')).join('')}`; };

export function launchpad(app) {
  const lp = {
    access: null, out: null, sysex: false, connected: false, name: '',
    octave: 0, lit: new Map(), held: new Set(), listeners: new Set(),
    // what the keys of a MIDI keyboard play: 'keys' (the Keys sound) or 'pads' (the 16 drum pads)
    target: localStorage.getItem('sa_midi_target') === 'pads' ? 'pads' : 'keys',
    onActivity: null, devices: [],
  };
  lp.setTarget = (t) => { lp.target = t === 'pads' ? 'pads' : 'keys'; try { localStorage.setItem('sa_midi_target', lp.target); } catch { /* ignore */ } };
  const beats = () => app.peek('beats')?.api;
  const keys = () => app.peek('keys')?.api;

  // ---- what each cell does
  function cell(row, col) {
    if (row <= 4 && col <= 4) return { type: 'pad', i: (row - 1) * 4 + (col - 1) };
    if (row <= 2 && col >= 5) {
      const idx = (row - 1) * 4 + (col - 5);
      return idx < 7 ? { type: 'chord', d: idx } : { type: 'beat' };
    }
    if (row <= 4) return { type: 'mute', r: (row - 3) * 4 + (col - 5) };
    const { key, scale } = app.settings;
    const steps = [...SCALES[scale], 12];
    return { type: 'note', m: 36 + 12 * (row - 5 + lp.octave) + key + steps[col - 1], root: col === 1 || col === 8 };
  }
  function colour(row, col) {
    const c = cell(row, col);
    const id = row * 10 + col;
    if (lp.held.has(id)) return '#ffffff';
    if (c.type === 'pad') return app.customPads.has(c.i) ? '#ffffff' : PADS[c.i].color;
    if (c.type === 'chord') return c.d === 0 ? '#5b86ff' : dim('#5b86ff', 0.45);
    if (c.type === 'beat') return beats()?.playing() ? '#36d07a' : dim('#36d07a', 0.3);
    if (c.type === 'mute') {
      const rowInfo = beats()?.rows()[c.r];
      if (!rowInfo) return '#000000';
      return rowInfo.mute ? '#300808' : dim(PADS[rowInfo.pad].color, 0.7);
    }
    return c.root ? '#ff6bd6' : dim('#5fd0c9', 0.4);
  }
  const sideColour = (cc) => {
    if (cc === 89) return beats()?.playing() ? '#36d07a' : '#0c3a1e';
    if (cc === 79) return app.song?.isPlaying() ? '#5b86ff' : '#101a40';
    if (cc === 69) return '#3a0a10';
    return '#000000';
  };

  // ---- sending lights to the hardware
  function paint() {
    for (const fn of lp.listeners) fn();
    if (!lp.out) return;
    if (lp.sysex) {
      const specs = [];
      for (let r = 1; r <= 8; r += 1) {
        for (let c = 1; c <= 8; c += 1) {
          const [R, G, B] = hexRgb(colour(r, c));
          specs.push(3, r * 10 + c, R >> 1, G >> 1, B >> 1);
        }
      }
      for (const cc of [89, 79, 69]) { const [R, G, B] = hexRgb(sideColour(cc)); specs.push(3, cc, R >> 1, G >> 1, B >> 1); }
      for (const [cc, on] of [[91, true], [92, true]]) specs.push(3, cc, on ? 40 : 0, on ? 40 : 0, on ? 60 : 0);
      try { lp.out.send([...SYSEX_HEAD, 0x03, ...specs, 0xf7]); } catch { /* device gone */ }
    }
  }
  let paintTimer = 0;
  lp.refresh = () => { clearTimeout(paintTimer); paintTimer = setTimeout(paint, 16); };

  // ---- pressing (from hardware or the on-screen grid)
  lp.press = (row, col, down) => {
    const c = cell(row, col);
    const id = row * 10 + col;
    if (down) lp.held.add(id); else lp.held.delete(id);
    // pressing is safe to build views on demand (never during a view's own construction)
    const k = keys() || app.view('keys').api;
    const bt = beats() || app.view('beats').api;
    if (c.type === 'pad' && down) bt.pad(c.i);
    else if (c.type === 'chord') {
      const ch = chordOn(c.d, app.settings.key, app.settings.scale, 48);
      if (down) k?.noteOn(`lp${id}`, [ch[0] - 12, ...ch]); else k?.noteOff(`lp${id}`);
    } else if (c.type === 'beat' && down) bt.toggle();
    else if (c.type === 'mute' && down) bt.mute(c.r);
    else if (c.type === 'note') { if (down) k?.noteOn(`lp${id}`, [c.m]); else k?.noteOff(`lp${id}`); }
    lp.refresh();
  };
  lp.side = (cc, down) => {
    if (!down) return;
    if (cc === 89) beats()?.toggle();
    else if (cc === 79) { if (app.song?.isPlaying()) app.song.stop(); else app.song?.play(); }
    else if (cc === 69) { app.go('song'); app.song?.record?.(); }
    else if (cc === 91) lp.octave = Math.min(2, lp.octave + 1);
    else if (cc === 92) lp.octave = Math.max(-2, lp.octave - 1);
    lp.refresh();
  };
  lp.cell = cell;
  lp.colour = colour;

  // ---- MIDI input: Launchpad in programmer mode, or any other controller
  function onMessage(e, fromLaunchpad) {
    const [st, d1, d2] = e.data;
    const type = st & 0xf0;
    const ch = st & 0x0f;
    const isOn = type === 0x90 && d2 > 0;
    const isOff = type === 0x80 || (type === 0x90 && d2 === 0);
    if (fromLaunchpad && lp.sysex) {
      if ((isOn || isOff) && d1 >= 11 && d1 <= 88 && d1 % 10 >= 1 && d1 % 10 <= 8) lp.press(Math.floor(d1 / 10), d1 % 10, isOn);
      else if (type === 0xb0) lp.side(d1, d2 > 0);
      return;
    }
    // any keyboard / controller (e.g. Launchkey Mini): keys play the Keys sound with your touch
    // strength, drum pads (channel 10) play the 16 pads, knobs mix, pedal sustains
    if (type === 0xb0) {
      const v = d2 / 127;
      const k = keys() || app.view('keys').api;
      const b = beats() || app.view('beats').api;
      if (d1 === 64) k.setSustain(d2 >= 64);
      else if (d1 === 21 || d1 === 7) k.setVolume(v * 1.5);
      else if (d1 === 22) b.set({ drumVol: v * 1.2 });
      else if (d1 === 23) b.set({ chordVol: v * 1.2 });
      else if (d1 === 24) b.set({ swing: v * 0.4 });
      else if (d1 === 25) app.set({ bpm: Math.round(60 + v * 120) });
      return;
    }
    if (!isOn && !isOff) return;
    if (isOn) lp.onActivity?.(d1, d2);
    if (ch === 9 || lp.target === 'pads') { if (isOn) (beats() || app.view('beats').api).pad(((d1 - 36) % 16 + 16) % 16, d2 / 127); }
    else {
      const k = keys() || app.view('keys').api;
      if (isOn) k.noteOn(`midi${d1}`, [d1], Math.max(0.15, d2 / 127)); else k.noteOff(`midi${d1}`);
    }
  }

  // Port names differ per system. Launchpad X: Windows "LPX MIDI" (= its DAW port) and
  // "MIDIIN2 (LPX MIDI)" (= the MIDI port the pads use in programmer mode); Mac "LPX DAW" / "LPX MIDI".
  // Launchkey: the first port is MIDI, "MIDIIN2 (…)" / "… DAW Port" is the DAW port.
  // So: for a Launchpad listen to every port (and drop a repeat of the same message
  // from the other port); for other controllers skip the DAW port.
  const isLp = (p) => /launchpad|lpx/i.test(p.name || '');
  const isDawPort = (p) => /daw|midiin2|midiout2/i.test(p.name || '');
  let last = { key: '', t: 0 };
  function fromPort(e, fromLp) {
    const key = Array.prototype.join.call(e.data, ',');
    const t = e.timeStamp || performance.now();
    if (fromLp && key === last.key && t - last.t < 8) return; // same press seen on the Launchpad's second port
    last = { key, t };
    onMessage(e, fromLp);
  }
  let busy = [];
  function scan() {
    const a = lp.access;
    if (!a) return;
    let found = '';
    busy = [];
    lp.devices = [];
    for (const input of a.inputs.values()) {
      const fromLp = isLp(input);
      if (!fromLp && isDawPort(input)) { input.onmidimessage = null; continue; }
      const nice = input.name.replace(/^MIDIIN2 ((.*))$/, '$1');
      if (!lp.devices.includes(nice)) lp.devices.push(nice);
      input.onmidimessage = (e) => fromPort(e, fromLp);
      input.open?.().catch(() => busy.push(input.name));
      if (fromLp) found = found && isLp({ name: found }) ? found : input.name.replace(/^MIDIIN2 \((.*)\)$/, '$1');
      else if (!found) found = input.name;
    }
    const outs = [...a.outputs.values()].filter(isLp);
    for (const o of outs) o.open?.().catch(() => busy.push(o.name));
    const sig = outs.map((o) => o.id).join('|');
    const changed = sig !== (lp.outSig || '');
    lp.outSig = sig;
    // lights / mode messages go to every Launchpad port (it accepts them on both)
    lp.out = outs.length ? { name: outs[0].name, send: (msg) => { for (const o of outs) { try { o.send(msg); } catch { /* port gone */ } } } } : null;
    lp.name = (lp.out ? lp.out.name.replace(/^MIDIOUT2 \((.*)\)$/, '$1') : '') || found || '';
    lp.connected = Boolean(lp.name);
    if (lp.out && changed && lp.sysex) lp.out.send([...SYSEX_HEAD, 0x0e, 0x01, 0xf7]); // programmer mode
    lp.refresh();
  }

  lp.connect = async (quiet = false) => {
    if (!navigator.requestMIDIAccess) {
      app.toast('This browser can’t talk to MIDI devices. Use Chrome or Edge on a computer (or Android).');
      return false;
    }
    try {
      lp.access = await navigator.requestMIDIAccess({ sysex: true });
      lp.sysex = true;
    } catch {
      try { lp.access = await navigator.requestMIDIAccess(); lp.sysex = false; } catch {
        app.toast('MIDI was blocked. Allow it in the address bar and try again.');
        return false;
      }
    }
    app.view('beats');
    app.view('keys');
    lp.access.onstatechange = scan;
    scan();
    if (quiet) return lp.connected;
    await new Promise((r) => setTimeout(r, 300)); // let the ports open
    if (busy.length) { app.toast(`${busy[0]} is being used by another program (FL Studio, Ableton, Novation Components…). Close it, unplug and replug the device, then press Connect again.`); return false; }
    if (!lp.connected) app.toast('No MIDI device found. Plug in the Launchpad with USB (not a charge-only cable), close FL Studio / Ableton if they are open, then press Connect again.');
    else app.toast(`${lp.name} connected${lp.out && lp.sysex ? ' — the pads are lit!' : ''} Play it on any screen. To record it into your song: Song → Pads & keys → Record what I play.`);
    return lp.connected;
  };
  lp.close = () => {
    if (lp.out && lp.sysex) {
      try {
        lp.out.send([...SYSEX_HEAD, 0x0e, 0x00, 0xf7]); // back to the Launchpad's own mode
      } catch { /* ignore */ }
    }
    if (lp.access) for (const input of lp.access.inputs.values()) input.onmidimessage = null;
  };
  app.onChange(() => lp.refresh());
  return lp;
}

// On-screen copy of the Launchpad: shows the layout and works with mouse/touch too.
export function launchpadPanel(app) {
  const { h } = app;
  const lp = app.lp;
  const status = h('span', { class: 'lpx-status' });
  const gridEl = h('div', { class: 'lpx-grid' });
  const cells = new Map();
  for (let r = 8; r >= 1; r -= 1) {
    for (let c = 1; c <= 8; c += 1) {
      const b = h('button', { type: 'button', class: 'lpx-pad' });
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); lp.press(r, c, true); });
      for (const ev of ['pointerup', 'pointercancel']) b.addEventListener(ev, () => lp.press(r, c, false));
      cells.set(r * 10 + c, b);
      gridEl.append(b);
    }
  }
  const side = [
    [89, 'Beat'], [79, 'Song'], [69, 'Rec'], [91, 'Oct +'], [92, 'Oct −'],
  ].map(([cc, label]) => h('button', { type: 'button', class: 'lpx-side', onclick: () => lp.side(cc, true) }, label));
  const labelOf = (cl) => {
    if (cl.type === 'pad') return PADS[cl.i].name;
    if (cl.type === 'chord') {
      const ch = chordOn(cl.d, app.settings.key, app.settings.scale, 48);
      const minor = ch[1] - ch[0] === 3;
      return `${NOTE_NAMES[ch[0] % 12]}${ch[2] - ch[0] === 6 ? '°' : minor ? 'm' : ''}`;
    }
    if (cl.type === 'beat') return 'play';
    if (cl.type === 'mute') return 'mute';
    return NOTE_NAMES[cl.m % 12];
  };
  function draw() {
    for (const [id, b] of cells) {
      const r = Math.floor(id / 10);
      const c = id % 10;
      const col = lp.colour(r, c);
      b.style.setProperty('--led', col);
      b.classList.toggle('lit', col !== '#000000');
      b.classList.toggle('held', lp.held.has(id));
      const cl = lp.cell(r, c);
      b.textContent = labelOf(cl);
      b.title = `${labelOf(cl)} (${cl.type})`;
    }
    status.textContent = lp.connected ? `${lp.name}${lp.out && lp.sysex ? ' · lights on' : lp.out ? ' · (allow full MIDI access for the lights)' : ''}` : 'Not connected';
    status.classList.toggle('on', lp.connected);
  }
  lp.listeners.add(draw);
  draw();
  return h('div', { class: 'lpx' },
    h('div', { class: 'ms-transport' },
      h('h3', {}, L('grid', 'Launchpad X')),
      h('button', { class: 'btn small primary', type: 'button', onclick: () => lp.connect() }, L('plug', 'Connect Launchpad / Launchkey / MIDI')),
      status),
    h('p', { class: 'hint' }, 'Plug the Launchpad X in with USB, press Connect and allow MIDI. Its pads light up like below and play the studio: bottom-left = drums, bottom-right = chords, play and mutes, top half = notes in the song key. A Launchkey Mini or any MIDI keyboard works too: keys play the Keys sound (harder = louder), its drum pads play the 16 pads, knobs 1–5 = keys volume, drums, chords, swing, tempo, and the sustain pedal works.'),
    h('div', { class: 'lpx-device' }, gridEl, h('div', { class: 'lpx-sidecol' }, ...side)));
}
