// Music Studio sound engine: drum pads, instruments, voice effects, auto-tune,
// pitch detection (tuner) and WAV export. Most sounds are made with the Web Audio
// API; real recorded drum kits, instruments and reverb rooms are downloaded once
// and kept in this browser (made-up sounds stand in until they arrive).
// Every sound function takes (ctx, out, time, ...) so the same code plays live
// and renders offline (for "Add to song" and "Export").

// ------------------------------------------------------------ music theory
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
// Note name spelled the way musicians expect in this key (C minor → E♭, A♭, B♭; A major → C#, F#, G#)
export function spell(pc, key, scale) {
  const flatKeys = scale === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [1, 3, 5, 6, 8, 10];
  return (flatKeys.includes(key) ? FLAT_NAMES : NOTE_NAMES)[((pc % 12) + 12) % 12];
}
export const SCALES = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] };
export const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
export const ftom = (f) => 69 + 12 * Math.log2(f / 440);
export const noteName = (m) => `${NOTE_NAMES[((Math.round(m) % 12) + 12) % 12]}${Math.floor(Math.round(m) / 12) - 1}`;
export const inScale = (m, key, scale) => SCALES[scale].includes((((Math.round(m) - key) % 12) + 12) % 12);

// Nearest note that belongs to the key (key: 0 = C … 11 = B).
export function snapToScale(m, key, scale) {
  let best = Math.round(m);
  let dist = Infinity;
  for (let n = Math.floor(m) - 2; n <= Math.ceil(m) + 2; n += 1) {
    if (inScale(n, key, scale) && Math.abs(n - m) < dist) { best = n; dist = Math.abs(n - m); }
  }
  return best;
}

// Triad on a scale degree (0-based), e.g. degree 0 in A minor = A C E.
export function chordOn(degree, key, scale, base = 48) {
  const steps = SCALES[scale];
  const note = (d) => base + key + steps[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  return [note(degree), note(degree + 2), note(degree + 4)];
}

// Chord loops for people who don't read music: scale degrees, one per bar.
export const PROGRESSIONS = {
  off: { name: 'No chords', degrees: [] },
  classic: { name: 'Classic (sounds like lots of hits)', degrees: [0, 4, 5, 3] },
  emotional: { name: 'Emotional / sad', degrees: [5, 3, 0, 4] },
  dark: { name: 'Dark / trap', degrees: [0, 0, 5, 4] },
  dreamy: { name: 'Dreamy / lo-fi', degrees: [3, 4, 2, 5] },
  simple: { name: 'Simple (2 chords)', degrees: [0, 0, 3, 3] },
};

// --------------------------------------------------------------- context
let liveCtx = null;
let liveOut = null;
let outPref = ''; // chosen speakers / headphones (e.g. the Scarlett's outputs); '' = the computer's default
export function audio() {
  if (!liveCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    liveCtx = new Ctx({ latencyHint: 'interactive' });
    liveOut = makeOut(liveCtx);
    if (outPref && liveCtx.setSinkId) liveCtx.setSinkId(outPref).catch(() => {});
  }
  if (liveCtx.state === 'suspended') liveCtx.resume();
  return liveCtx;
}
export const liveMaster = () => { audio(); return liveOut; };
// can this browser send the sound to a chosen output (Chrome / Edge)?
export const canPickOutput = () => typeof (window.AudioContext || function () {}).prototype.setSinkId === 'function';
export async function setOutput(id) {
  outPref = id || '';
  if (liveCtx?.setSinkId) await liveCtx.setSinkId(outPref);
}

// Master bus: volume + a gentle limiter so nothing clips.
export function makeOut(ctx) {
  const input = ctx.createGain();
  input.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -8;
  comp.knee.value = 6;
  comp.ratio.value = 8;
  comp.attack.value = 0.003;
  comp.release.value = 0.2;
  // last safety stage: a soft clipper, so loud moments never distort harshly
  const safety = ctx.createWaveShaper();
  const n = 2048;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.abs(x) < 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((Math.abs(x) - 0.8) / 0.2)); }
  safety.curve = curve;
  safety.oversample = '2x';
  input.connect(comp).connect(safety).connect(ctx.destination);
  input.comp = comp; // the output monitor shows how hard this safety limiter is working
  return input;
}

const noiseCache = new WeakMap();
function noiseBuf(ctx) {
  if (!noiseCache.has(ctx)) {
    const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i += 1) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, b);
  }
  return noiseCache.get(ctx);
}

// ---------------------------------------------------------- building blocks
function env(ctx, t, peak, decay, attack = 0.001) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  return g;
}
function osc(ctx, type, freq, t, dur) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.start(t);
  if (dur !== null) o.stop(t + dur + 0.05); // null: the note's own stop() ends it (a second stop() is ignored)
  return o;
}
function noise(ctx, t, dur) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf(ctx);
  s.start(t, Math.random());
  s.stop(t + dur + 0.05);
  return s;
}
function filt(ctx, type, freq, q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}
function shaper(ctx, amount) {
  const s = ctx.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  s.curve = curve;
  return s;
}
const chain = (...nodes) => { for (let i = 0; i < nodes.length - 1; i += 1) nodes[i].connect(nodes[i + 1]); return nodes[0]; };

// ------------------------------------------------------------- drum pads
// 16 pads, laid out like a beat machine. `keys` = computer keys that play them.
export const PADS = [
  { name: 'Kick', color: '#ff5d73', play: kick },
  { name: 'Snare', color: '#ffb347', play: snare },
  { name: 'Clap', color: '#ffd36b', play: clap },
  { name: 'Hi-hat', color: '#7ee0a1', play: (c, o, t, v) => hat(c, o, t, v, 0.045) },
  { name: 'Open hat', color: '#5fd0c9', play: (c, o, t, v) => hat(c, o, t, v, 0.32) },
  { name: '808 bass', color: '#b07cff', play: bass808 },
  { name: 'Rim', color: '#ff8f5a', play: rim },
  { name: 'Snap', color: '#ffe08a', play: snap },
  { name: 'Tom low', color: '#ff7aa8', play: (c, o, t, v) => tom(c, o, t, v, 140, 85) },
  { name: 'Tom high', color: '#ff9ec2', play: (c, o, t, v) => tom(c, o, t, v, 230, 150) },
  { name: 'Shaker', color: '#9be7b4', play: shaker },
  { name: 'Cowbell', color: '#f7c873', play: cowbell },
  { name: 'Crash', color: '#8fd3ff', play: crash },
  { name: 'Chord stab', color: '#8ea6ff', play: stab },
  { name: 'Riser FX', color: '#c39bff', play: riser },
  { name: 'Laser', color: '#ff6bd6', play: zap },
];
export const PAD_KEYS = ['1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v'];

function kick(ctx, out, t, o = {}) {
  const v = o.vel ?? 1;
  const s = osc(ctx, 'sine', 160, t, 0.5);
  s.frequency.exponentialRampToValueAtTime(42, t + 0.12);
  chain(s, env(ctx, t, v, 0.45), out);
  chain(noise(ctx, t, 0.02), filt(ctx, 'highpass', 3000), env(ctx, t, 0.25 * v, 0.012), out);
}
function snare(ctx, out, t, o = {}) {
  const v = o.vel ?? 1;
  chain(noise(ctx, t, 0.25), filt(ctx, 'highpass', 1200), env(ctx, t, 0.55 * v, 0.18), out);
  const s = osc(ctx, 'triangle', 200, t, 0.15);
  s.frequency.exponentialRampToValueAtTime(160, t + 0.08);
  chain(s, env(ctx, t, 0.4 * v, 0.09), out);
}
function clap(ctx, out, t, o = {}) {
  const v = o.vel ?? 1;
  // several hands a few ms apart (the "flam" of a real clap), then the room
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  for (const d of [0, 0.009, 0.019, 0.027]) {
    g.gain.setValueAtTime(0.75 * v, t + d);
    g.gain.exponentialRampToValueAtTime(0.1, t + d + 0.008);
  }
  g.gain.setValueAtTime(0.65 * v, t + 0.034);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  const hp = filt(ctx, 'highpass', 700);
  chain(noise(ctx, t, 0.34), hp, filt(ctx, 'peaking', 1200, 0.8), g, out);
  hp.connect(filt(ctx, 'highshelf', 6000)); // keeps the crisp top
  // a little body, so it isn't only hiss
  chain(noise(ctx, t, 0.08), filt(ctx, 'bandpass', 900, 1.4), env(ctx, t, 0.35 * v, 0.07), out);
}
function hat(ctx, out, t, o = {}, decay) {
  chain(noise(ctx, t, decay + 0.05), filt(ctx, 'highpass', 7500), env(ctx, t, 0.3 * (o.vel ?? 1), decay), out);
}
// a big modern 808: a deep sine held for the note, warm saturation so it's heard on phones and
// laptops too, a short punch at the start, and an optional glide from the previous note (o.from)
function bass808(ctx, out, t, o = {}) {
  const f = mtof(o.note ?? 33);
  const len = o.len ?? 1.3;
  const v = 0.9 * (o.vel ?? 1);
  const s = osc(ctx, 'sine', f, t, len + 0.15);
  if (o.from != null) { s.frequency.setValueAtTime(mtof(o.from), t); s.frequency.exponentialRampToValueAtTime(f, t + 0.11); }
  else { s.frequency.setValueAtTime(f * 1.5, t); s.frequency.exponentialRampToValueAtTime(f, t + 0.045); }
  const g = ctx.createGain(); // holds, then fades at the end of the note (no click)
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.005);
  g.gain.setTargetAtTime(v * 0.72, t + 0.06, 0.25);
  g.gain.setTargetAtTime(0.0001, t + Math.max(0.1, len - 0.08), 0.04);
  chain(s, shaper(ctx, 2.2), filt(ctx, 'lowpass', 1100), g, out);
  // punch
  const p = osc(ctx, 'sine', 180, t, 0.06);
  p.frequency.exponentialRampToValueAtTime(60, t + 0.05);
  chain(p, env(ctx, t, 0.45 * (o.vel ?? 1), 0.05), out);
}
function rim(ctx, out, t, o = {}) {
  chain(osc(ctx, 'triangle', 1750, t, 0.05), env(ctx, t, 0.3 * (o.vel ?? 1), 0.03), out);
  chain(noise(ctx, t, 0.04), filt(ctx, 'bandpass', 3000, 2), env(ctx, t, 0.25 * (o.vel ?? 1), 0.02), out);
}
function snap(ctx, out, t, o = {}) {
  chain(noise(ctx, t, 0.08), filt(ctx, 'bandpass', 2300, 2), env(ctx, t, 0.75 * (o.vel ?? 1), 0.06), out);
}
function tom(ctx, out, t, o = {}, f1, f2) {
  const s = osc(ctx, 'sine', f1, t, 0.4);
  s.frequency.exponentialRampToValueAtTime(f2, t + 0.25);
  chain(s, env(ctx, t, 0.7 * (o.vel ?? 1), 0.32), out);
}
function shaker(ctx, out, t, o = {}) {
  chain(noise(ctx, t, 0.12), filt(ctx, 'highpass', 6000), env(ctx, t, 0.22 * (o.vel ?? 1), 0.07, 0.015), out);
}
function cowbell(ctx, out, t, o = {}) {
  const bp = filt(ctx, 'bandpass', 800, 1);
  const g = env(ctx, t, 0.25 * (o.vel ?? 1), 0.3);
  osc(ctx, 'square', 540, t, 0.35).connect(bp);
  osc(ctx, 'square', 800, t, 0.35).connect(bp);
  chain(bp, g, out);
}
function crash(ctx, out, t, o = {}) {
  chain(noise(ctx, t, 1.7), filt(ctx, 'highpass', 5000), env(ctx, t, 0.3 * (o.vel ?? 1), 1.6, 0.002), out);
}
function stab(ctx, out, t, o = {}) {
  const lp = filt(ctx, 'lowpass', 2200);
  const g = env(ctx, t, 0.18 * (o.vel ?? 1), 0.4, 0.005);
  for (const m of o.chord || [57, 60, 64]) osc(ctx, 'sawtooth', mtof(m), t, 0.45).connect(lp);
  chain(lp, g, out);
}
function riser(ctx, out, t, o = {}) {
  const bp = filt(ctx, 'bandpass', 300, 3);
  bp.frequency.setValueAtTime(300, t);
  bp.frequency.exponentialRampToValueAtTime(6000, t + 1.5);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.5 * (o.vel ?? 1), t + 1.5);
  g.gain.linearRampToValueAtTime(0, t + 1.55);
  chain(noise(ctx, t, 1.6), bp, g, out);
}
function zap(ctx, out, t, o = {}) {
  const s = osc(ctx, 'sine', 1400, t, 0.25);
  s.frequency.exponentialRampToValueAtTime(90, t + 0.18);
  chain(s, env(ctx, t, 0.4 * (o.vel ?? 1), 0.2), out);
}

// Plays pad `i`: the built-in sound, or the person's own sound if they loaded one.
export function playPad(ctx, out, t, i, custom, opts = {}) {
  const own = custom?.get(i);
  const real = !own && kitNow.map?.get(i);
  if (real) {
    const v = (opts.vel ?? 1) * real.gain;
    const s = ctx.createBufferSource();
    s.buffer = real.buf;
    const g = ctx.createGain();
    g.gain.value = v;
    if (real.cut) { g.gain.setValueAtTime(v, t + real.cut); g.gain.setTargetAtTime(0, t + real.cut, real.cut / 3); }
    chain(s, g, out);
    s.start(t);
    s.stop(t + (real.cut ? real.cut * 5 : real.buf.duration));
    return;
  }
  if (own) {
    const s = ctx.createBufferSource();
    s.buffer = own;
    const g = ctx.createGain();
    g.gain.value = opts.vel ?? 1;
    chain(s, g, out);
    s.start(t);
    return;
  }
  PADS[i].play(ctx, out, t, opts);
}

// --------------------------------------------------------- real drum kits
// Recorded kits for the main drum pads (kick, snare, hats, toms). Same source as
// the real rooms (Google Chrome Labs web-audio-samples, Apache-2.0).
export const KITS = {
  acoustic: { name: 'Acoustic drum kit (real)', dir: 'acoustic-kit' },
  kit3: { name: 'Live room kit (real)', dir: 'Kit3' },
  kit8: { name: 'Tight studio kit (real)', dir: 'Kit8' },
  linn: { name: '80s drum machine (sampled)', dir: 'LINN' },
  r8: { name: '90s drum machine (sampled)', dir: 'R8' },
  cr78: { name: 'Vintage rhythm box (sampled)', dir: 'CR78' },
  techno: { name: 'Techno machine (sampled)', dir: 'Techno' },
  fm: { name: 'FM drum machine (sampled)', dir: '4OP-FM' },
  kpr: { name: 'Compact drum machine (sampled)', dir: 'KPR77' },
  stark: { name: 'Hard electronic kit (sampled)', dir: 'Stark' },
  cheeba1: { name: 'Hip-hop kit 1 (real)', dir: 'TheCheebacabra1' },
  cheeba2: { name: 'Hip-hop kit 2 (real)', dir: 'TheCheebacabra2' },
  break8: { name: 'Breakbeat kit 1 (real)', dir: 'breakbeat8' },
  break9: { name: 'Breakbeat kit 2 (real)', dir: 'breakbeat9' },
  break13: { name: 'Breakbeat kit 3 (real)', dir: 'breakbeat13' },
  synth: { name: 'Electronic (made in the browser)' },
};
// pad index -> [file, volume, cut-off seconds (0 = let it ring)]
const KIT_PADS = { 0: ['kick', 1, 0], 1: ['snare', 0.9, 0], 3: ['hihat', 0.6, 0.07], 4: ['hihat', 0.65, 0], 8: ['tom3', 0.85, 0], 9: ['tom1', 0.85, 0] };
const kitNow = { id: 'synth', map: null };
const kitBanks = new Map();
export async function loadKit(id) {
  kitNow.id = id;
  if (!KITS[id]?.dir) { kitNow.map = null; return true; }
  if (!kitBanks.has(id)) {
    const job = (async () => {
      const ctx = audio();
      const files = [...new Set(Object.values(KIT_PADS).map(([f]) => f))];
      const decoded = new Map(await Promise.all(files.map(async (f) => [f, await ctx.decodeAudioData((await sampleFile(`drum-samples/${KITS[id].dir}/${f}.wav`)).slice(0))])));
      return new Map(Object.entries(KIT_PADS).map(([i, [f, gain, cut]]) => [Number(i), { buf: decoded.get(f), gain, cut }]));
    })();
    kitBanks.set(id, job);
    job.catch(() => kitBanks.delete(id));
  }
  try {
    const map = await kitBanks.get(id);
    if (kitNow.id === id) kitNow.map = map;
    return true;
  } catch { if (kitNow.id === id) kitNow.map = null; return false; }
}

// ----------------------------------------------------------- instruments
// noteOn returns { stop(time) }.
export const INSTRUMENTS = {
  piano: { name: 'Piano', on: piano },
  epiano: { name: 'Electric piano', on: (c, o, t, m, v) => fm(c, o, t, m, v, 1, 2.2, 1.6) },
  pad: { name: 'Soft pad', on: padSynth },
  lead: { name: 'Synth lead', on: lead },
  bass: { name: 'Bass', on: bassSynth },
  bell: { name: 'Bells', on: (c, o, t, m, v) => fm(c, o, t, m, v, 3.5, 3, 2.6) },
  organ: { name: 'Organ', on: organ },
  pluck: { name: 'Pluck / guitar-ish', on: pluck },
};

function voiceEnd(ctx, g, oscs, t, release) {
  return {
    stop(t2 = ctx.currentTime) {
      const at = Math.max(t2, t + 0.01);
      g.gain.cancelScheduledValues(at);
      g.gain.setTargetAtTime(0, at, release / 3);
      for (const o of oscs) { try { o.stop(at + release + 0.1); } catch { /* already stopped */ } }
    },
  };
}
function piano(ctx, out, t, m, v = 0.8) {
  const f = mtof(m);
  const lp = filt(ctx, 'lowpass', Math.min(12000, f * 7));
  lp.frequency.setTargetAtTime(f * 2.5, t, 0.4);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.32 * v, t + 0.004);
  g.gain.setTargetAtTime(0.0001, t + 0.01, 0.9);
  const a = osc(ctx, 'triangle', f, t, null);
  const b = osc(ctx, 'sine', f * 2, t, null);
  const bg = ctx.createGain();
  bg.gain.value = 0.3;
  a.connect(lp);
  chain(b, bg, lp);
  chain(lp, g, out);
  return voiceEnd(ctx, g, [a, b], t, 0.25);
}
function fm(ctx, out, t, m, v, ratio, index, decay) {
  const f = mtof(m);
  const car = osc(ctx, 'sine', f, t, null);
  const mod = osc(ctx, 'sine', f * ratio, t, null);
  const mg = ctx.createGain();
  mg.gain.setValueAtTime(f * index, t);
  mg.gain.setTargetAtTime(f * 0.3, t, decay / 4);
  chain(mod, mg);
  mg.connect(car.frequency);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.28 * v, t + 0.005);
  g.gain.setTargetAtTime(0.0001, t + 0.01, decay / 2);
  chain(car, g, out);
  return voiceEnd(ctx, g, [car, mod], t, 0.35);
}
function padSynth(ctx, out, t, m, v = 0.8) {
  const lp = filt(ctx, 'lowpass', 1400);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.11 * v, t + 0.35);
  const oscs = [-10, 0, 10].map((d) => { const o = osc(ctx, 'sawtooth', mtof(m), t, null); o.detune.value = d; o.connect(lp); return o; });
  chain(lp, g, out);
  return voiceEnd(ctx, g, oscs, t, 0.9);
}
function lead(ctx, out, t, m, v = 0.8) {
  const lp = filt(ctx, 'lowpass', 2600, 2);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.16 * v, t + 0.01);
  g.gain.setTargetAtTime(0.11 * v, t + 0.02, 0.2);
  const oscs = [-7, 7].map((d) => { const o = osc(ctx, 'sawtooth', mtof(m), t, null); o.detune.value = d; o.connect(lp); return o; });
  chain(lp, g, out);
  return voiceEnd(ctx, g, oscs, t, 0.15);
}
function bassSynth(ctx, out, t, m, v = 0.8) {
  const lp = filt(ctx, 'lowpass', 650, 3);
  lp.frequency.setValueAtTime(1600, t);
  lp.frequency.setTargetAtTime(500, t, 0.08);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.35 * v, t + 0.006);
  g.gain.setTargetAtTime(0.24 * v, t + 0.01, 0.2);
  const a = osc(ctx, 'square', mtof(m), t, null);
  const b = osc(ctx, 'sine', mtof(m - 12), t, null);
  a.connect(lp);
  b.connect(lp);
  chain(lp, g, out);
  return voiceEnd(ctx, g, [a, b], t, 0.12);
}
function organ(ctx, out, t, m, v = 0.8) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.14 * v, t + 0.01);
  const oscs = [[1, 1], [2, 0.5], [3, 0.3], [4, 0.15]].map(([r, a]) => {
    const o = osc(ctx, 'sine', mtof(m) * r, t, null);
    const og = ctx.createGain();
    og.gain.value = a;
    chain(o, og, g);
    return o;
  });
  g.connect(out);
  return voiceEnd(ctx, g, oscs, t, 0.08);
}
function pluck(ctx, out, t, m, v = 0.8) {
  const f = mtof(m);
  const lp = filt(ctx, 'lowpass', f * 8, 1);
  lp.frequency.setTargetAtTime(f * 1.2, t, 0.12);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.3 * v, t + 0.003);
  g.gain.setTargetAtTime(0.0001, t + 0.005, 0.35);
  const a = osc(ctx, 'sawtooth', f, t, null);
  const b = osc(ctx, 'square', f * 1.002, t, null);
  const bg = ctx.createGain();
  bg.gain.value = 0.4;
  a.connect(lp);
  chain(b, bg, lp);
  chain(lp, g, out);
  return voiceEnd(ctx, g, [a, b], t, 0.2);
}

// ------------------------------------------------------- voice effects
// Real recorded spaces (impulse responses): a click recorded in a real room,
// hall, echo chamber or spring unit, so the reverb is that room's real sound.
// From Google Chrome Labs' web-audio-samples (Apache-2.0), pinned to one version,
// downloaded once and kept in this browser. Until a room has loaded, a made-up
// reverb of the same length is used so nothing waits.
const SAMPLES_BASE = 'https://cdn.jsdelivr.net/gh/GoogleChromeLabs/web-audio-samples@e549c0371ea765c43ad5448fe8ee7076a5d36dab/src/sounds/';
const SAMPLES_RAW = 'https://raw.githubusercontent.com/GoogleChromeLabs/web-audio-samples/e549c0371ea765c43ad5448fe8ee7076a5d36dab/src/sounds/';
// jsDelivr refuses files it hasn't cached yet from big repos (403), so fall back to GitHub's raw files
async function fetchFirst(urls) {
  let last;
  for (const url of urls) {
    try { const res = await fetch(url); if (res.ok) return res; last = new Error(`download failed (${res.status})`); } catch (e) { last = e; }
  }
  throw last || new Error('download failed');
}
export const ROOMS = {
  booth: { name: 'Vocal booth (real small room)', file: 'impulse-responses/kitchen-true-stereo.wav', len: 1.4 },
  plate: { name: 'Plate reverb (real studio unit)', file: 'impulse-responses/matrix-reverb2.wav', len: 2.8 },
  hall: { name: 'Concert hall (real)', file: 'impulse-responses/cardiod-35-10-spread.wav', len: 3.6 },
  church: { name: 'Big hall / church (real)', file: 'impulse-responses/omni-35-10.wav', len: 4.1 },
  chamber: { name: 'Echo chamber (real)', file: 'impulse-responses/echo-chamber.wav', len: 4 },
  warehouse: { name: 'Warehouse / cave (real)', file: 'impulse-responses/tim-warehouse-stretch1.wav', len: 5.7 },
  spring: { name: 'Spring reverb (real)', file: 'impulse-responses/feedback-spring.wav', len: 4 },
  space: { name: 'Cosmic (long)', file: 'impulse-responses/cosmic-ping-long.wav', len: 7.5 },
  phone: { name: 'Phone speaker (real)', file: 'impulse-responses/filter-telephone.wav', len: 1.6 },
};
const roomFiles = new Map(); // file -> Promise<ArrayBuffer>
const roomBufs = new Map(); // `${sampleRate}|${room}` -> AudioBuffer
const roomJobs = new Map();
function sampleFile(file) {
  if (!roomFiles.has(file)) {
    const job = (async () => {
      const kept = await load(`snd:${file}`);
      if (kept) return kept;
      const res = await fetchFirst([SAMPLES_BASE + file, SAMPLES_RAW + file]);
      const bytes = await res.arrayBuffer();
      store(`snd:${file}`, bytes);
      return bytes;
    })();
    job.catch(() => roomFiles.delete(file));
    roomFiles.set(file, job);
  }
  return roomFiles.get(file);
}
// Decodes a room for one sample rate (a reverb must match its context's rate).
export function loadRoom(id, sampleRate = audio().sampleRate) {
  const k = `${sampleRate}|${id}`;
  if (!ROOMS[id] || roomBufs.has(k)) return Promise.resolve(roomBufs.get(k) || null);
  if (!roomJobs.has(k)) {
    const job = (async () => {
      const bytes = await sampleFile(ROOMS[id].file);
      const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const buf = await new Off(1, 1, sampleRate).decodeAudioData(bytes.slice(0));
      roomBufs.set(k, buf);
      return buf;
    })();
    job.catch(() => {}).finally(() => roomJobs.delete(k));
    roomJobs.set(k, job);
  }
  return roomJobs.get(k).catch(() => null);
}
// every real room a set of effect presets uses (plus the track "Reverb" send)
export function roomsFor(fxIds, sendRoom = false) {
  const set = new Set(sendRoom ? ['plate'] : []);
  for (const id of fxIds) { const p = VOICE_FX[id]; if (p?.room) set.add(p.room); if (p?.cab) set.add(p.cab); }
  return [...set];
}
export const loadRooms = (ids, sampleRate) => Promise.all(ids.map((id) => loadRoom(id, sampleRate)));

const irCache = new WeakMap();
function reverbIR(ctx, seconds = 2.4, room = null) {
  const real = room && roomBufs.get(`${ctx.sampleRate}|${room}`);
  if (real) return real;
  const key = `${seconds}`;
  const map = irCache.get(ctx) || new Map();
  irCache.set(ctx, map);
  if (!map.has(key)) {
    const len = Math.round(ctx.sampleRate * seconds);
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c += 1) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i += 1) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    map.set(key, b);
  }
  return map.get(key);
}

// Ready-made sounds for a voice (or any track).
// `shift` = semitones and `formant` = voice size (semitones), both done when the clip is prepared;
// `room` = a real recorded space for the reverb; `cab` = a real speaker the voice plays through.
// chorus / flange / phaser / trem (Hz) / crush (bits) are live modulation effects.
export const VOICE_FX = {
  clean: { name: 'Clean (no effect)', group: 'Vocal sound' },
  // the classic clean chain, in this order: low cut → compressor → tone EQ (less mud, more clarity) → delay + reverb
  clear: { name: 'Clear vocal (studio chain)', group: 'Vocal sound', hp: 90, comp: true, eqPost: true, eq: [['peaking', 320, -3], ['peaking', 3200, 2], ['highshelf', 10000, 3]], reverb: 0.12, echo: 0.08, room: 'plate' },
  studio: { name: 'Studio vocal (start here)', group: 'Vocal sound', hp: 90, eq: [['peaking', 3000, 3], ['highshelf', 9000, 2]], comp: true, reverb: 0.14, room: 'plate' },
  pop: { name: 'Bright pop', group: 'Vocal sound', hp: 120, eq: [['highshelf', 8000, 5], ['peaking', 250, -3]], comp: true, reverb: 0.2, echo: 0.12, room: 'plate' },
  warm: { name: 'Warm R&B', group: 'Vocal sound', hp: 70, eq: [['lowshelf', 220, 3], ['highshelf', 8000, -2]], comp: true, reverb: 0.22, room: 'plate' },
  rap: { name: 'Rap / punchy', group: 'Vocal sound', hp: 110, eq: [['peaking', 2500, 4], ['peaking', 400, -3]], comp: true, drive: 1.4, reverb: 0.08, room: 'booth' },
  trap: { name: 'Trap vocal (pair with Hard auto-tune)', group: 'Vocal sound', hp: 130, eq: [['highshelf', 8000, 4], ['peaking', 3000, 3]], comp: true, double: true, echo: 0.18, echoTime: 0.3, reverb: 0.15, room: 'plate' },
  drill: { name: 'Drill / grime', group: 'Vocal sound', hp: 140, eq: [['peaking', 2200, 4], ['lowshelf', 200, -3]], comp: true, drive: 1.6, double: true, echo: 0.14, echoTime: 0.18, echoFb: 0.15, reverb: 0.06, room: 'booth' },
  gospel: { name: 'Gospel / worship', group: 'Vocal sound', hp: 80, eq: [['lowshelf', 200, 2], ['highshelf', 9000, 3]], comp: true, chorus: 0.25, reverb: 0.4, room: 'church' },
  airy: { name: 'Airy / whisper', group: 'Vocal sound', hp: 300, eq: [['highshelf', 7000, 8], ['peaking', 2500, 2]], comp: true, reverb: 0.25, room: 'plate' },
  double: { name: 'Doubled / wide', group: 'Vocal sound', hp: 90, comp: true, double: true, reverb: 0.15, room: 'plate' },
  choir: { name: 'Choir / stacked', group: 'Vocal sound', hp: 110, comp: true, double: true, chorus: 0.5, reverb: 0.45, room: 'church' },

  booth: { name: 'Vocal booth (dry & close)', group: 'Real rooms', hp: 90, comp: true, reverb: 0.3, room: 'booth' },
  hall: { name: 'Concert hall', group: 'Real rooms', hp: 90, comp: true, reverb: 0.5, irLen: 3.5, room: 'hall' },
  church: { name: 'Church', group: 'Real rooms', hp: 90, comp: true, reverb: 0.6, irLen: 4, room: 'church' },
  chamber: { name: 'Echo chamber', group: 'Real rooms', hp: 100, comp: true, reverb: 0.5, irLen: 4, room: 'chamber' },
  stadium: { name: 'Stadium / live', group: 'Real rooms', hp: 100, comp: true, reverb: 0.45, irLen: 4, echo: 0.2, echoTime: 0.42, room: 'church' },
  cave: { name: 'Cave / warehouse', group: 'Real rooms', hp: 90, comp: true, reverb: 0.65, irLen: 5.5, echo: 0.2, echoTime: 0.28, room: 'warehouse' },
  spring: { name: 'Spring reverb (vintage)', group: 'Real rooms', hp: 120, comp: true, reverb: 0.4, irLen: 4, room: 'spring' },
  echo: { name: 'Echo', group: 'Real rooms', hp: 90, comp: true, echo: 0.35, reverb: 0.1, room: 'plate' },
  slap: { name: 'Slapback (50s)', group: 'Real rooms', hp: 120, comp: true, echo: 0.4, echoTime: 0.11, echoFb: 0.1, reverb: 0.1, room: 'spring' },
  space: { name: 'Space / dreamy', group: 'Real rooms', hp: 120, comp: true, reverb: 0.6, irLen: 5, echo: 0.35, echoTime: 0.5, echoFb: 0.55, room: 'space' },

  deep: { name: 'Deep voice', group: 'Voice changer', hp: 60, comp: true, shift: -5, reverb: 0.1, room: 'booth' },
  high: { name: 'Higher voice', group: 'Voice changer', hp: 120, comp: true, shift: 5, reverb: 0.1, room: 'booth' },
  male: { name: 'Girl → boy', group: 'Voice changer', hp: 70, comp: true, shift: -5, formant: -3, reverb: 0.1, room: 'booth' },
  female: { name: 'Boy → girl', group: 'Voice changer', hp: 120, comp: true, shift: 5, formant: 3, reverb: 0.1, room: 'booth' },
  kid: { name: 'Kid', group: 'Voice changer', hp: 160, comp: true, shift: 6, formant: 5, reverb: 0.08, room: 'booth' },
  chipmunk: { name: 'Chipmunk', group: 'Voice changer', hp: 200, comp: true, shift: 9, formant: 8, reverb: 0.06 },
  helium: { name: 'Helium', group: 'Voice changer', hp: 200, comp: true, shift: 2, formant: 7, reverb: 0.06 },
  giant: { name: 'Giant', group: 'Voice changer', hp: 40, comp: true, shift: -8, formant: -6, reverb: 0.35, room: 'warehouse' },
  monster: { name: 'Monster', group: 'Voice changer', hp: 40, comp: true, shift: -10, formant: -7, drive: 2.5, reverb: 0.25, room: 'warehouse' },
  demon: { name: 'Demon', group: 'Voice changer', hp: 50, comp: true, shift: -12, drive: 2, reverb: 0.2, room: 'chamber' },
  villain: { name: 'Villain mask', group: 'Voice changer', hp: 80, lp: 3600, comp: true, shift: -4, formant: -2, drive: 1.8, reverb: 0.12, room: 'booth' },
  ghost: { name: 'Ghost', group: 'Voice changer', hp: 400, comp: true, shift: 2, flange: 0.5, reverb: 0.7, irLen: 5, echo: 0.3, echoTime: 0.45, echoFb: 0.5, room: 'warehouse' },
  robot: { name: 'Robot', group: 'Voice changer', robot: 70, comp: true, reverb: 0.12, room: 'plate' },
  alien: { name: 'Alien', group: 'Voice changer', robot: 140, comp: true, shift: 5, formant: 4, phaser: 0.6, reverb: 0.2, room: 'space' },
  synthvoice: { name: 'Synth voice (vocoder style)', group: 'Voice changer', robot: 110, hp: 150, comp: true, chorus: 0.6, reverb: 0.2, room: 'plate' },
  game: { name: '8-bit video game', group: 'Voice changer', hp: 200, lp: 6000, crush: 4, comp: true, shift: 3 },

  telephone: { name: 'Telephone', group: 'Old & weird', hp: 300, cab: 'phone', drive: 2, comp: true },
  walkie: { name: 'Walkie-talkie', group: 'Old & weird', hp: 700, lp: 2400, cab: 'phone', drive: 6, crush: 6, comp: true },
  radio: { name: 'Old radio', group: 'Old & weird', bp: 1700, drive: 3, comp: true, reverb: 0.05, room: 'booth' },
  megaphone: { name: 'Megaphone', group: 'Old & weird', hp: 700, lp: 2600, cab: 'phone', drive: 6, comp: true },
  lofi: { name: 'Lo-fi', group: 'Old & weird', hp: 150, lp: 4000, drive: 1.8, crush: 10, comp: true, reverb: 0.18, room: 'spring' },
  vintage: { name: 'Vintage soul', group: 'Old & weird', bp: 1500, drive: 1.6, comp: true, echo: 0.25, echoTime: 0.14, echoFb: 0.2, reverb: 0.15, room: 'spring' },
  grit: { name: 'Gritty / distorted', group: 'Old & weird', hp: 150, eq: [['peaking', 1800, 5]], drive: 5, comp: true, reverb: 0.08, room: 'booth' },
  underwater: { name: 'Underwater', group: 'Old & weird', lp: 550, comp: true, double: true, chorus: 0.6, reverb: 0.3, room: 'chamber' },
  jet: { name: 'Jet (flanger)', group: 'Old & weird', hp: 100, comp: true, flange: 0.8, reverb: 0.12, room: 'plate' },
  phaser: { name: 'Phaser (swirl)', group: 'Old & weird', hp: 100, comp: true, phaser: 0.8, reverb: 0.12, room: 'plate' },
  chorus: { name: 'Chorus (shimmer)', group: 'Old & weird', hp: 100, comp: true, chorus: 0.8, reverb: 0.15, room: 'plate' },
  wobble: { name: 'Wobble (tremolo)', group: 'Old & weird', hp: 100, comp: true, trem: 6, reverb: 0.15, room: 'plate' },
};

const lfo = (ctx, rate, depth, param) => {
  const o = ctx.createOscillator();
  o.frequency.value = rate;
  const g = ctx.createGain();
  g.gain.value = depth;
  o.connect(g).connect(param);
  o.start();
  return o;
};
function crusher(ctx, bits) {
  const s = ctx.createWaveShaper();
  const n = 4096;
  const steps = 2 ** bits;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.round(x * steps) / steps; }
  s.curve = curve;
  return s;
}

export function voiceChain(ctx, id) {
  const p = VOICE_FX[id] || VOICE_FX.clean;
  const input = ctx.createGain();
  const output = ctx.createGain();
  let node = input;
  const add = (n) => { node.connect(n); node = n; };
  if (p.hp) add(filt(ctx, 'highpass', p.hp));
  if (p.bp) add(filt(ctx, 'bandpass', p.bp, 1.2));
  if (p.lp) add(filt(ctx, 'lowpass', p.lp));
  if (!p.eqPost) for (const [type, freq, gain] of p.eq || []) { const f = filt(ctx, type, freq, 0.8); f.gain.value = gain; add(f); }
  if (p.drive) add(shaper(ctx, p.drive));
  if (p.cab) { // through a real speaker (recorded response)
    const cab = ctx.createConvolver();
    cab.buffer = reverbIR(ctx, 0.05, p.cab);
    if (!roomBufs.has(`${ctx.sampleRate}|${p.cab}`)) { const bp = filt(ctx, 'bandpass', 1500, 1); add(bp); } else add(cab);
    const lift = ctx.createGain();
    lift.gain.value = 1.4;
    add(lift);
  }
  if (p.crush) add(crusher(ctx, p.crush));
  if (p.robot) {
    const rm = ctx.createGain();
    rm.gain.value = 0;
    const o = ctx.createOscillator();
    o.frequency.value = p.robot;
    o.connect(rm.gain);
    o.start();
    add(rm);
    const comb = ctx.createDelay(0.1);
    comb.delayTime.value = 0.012;
    const fb = ctx.createGain();
    fb.gain.value = 0.55;
    node.connect(comb).connect(fb).connect(comb);
    const mix = ctx.createGain();
    comb.connect(mix);
    node.connect(mix);
    node = mix;
  }
  if (p.trem) { // volume wobble
    const g = ctx.createGain();
    g.gain.value = 0.65;
    lfo(ctx, p.trem, 0.35, g.gain);
    add(g);
  }
  if (p.comp) {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -22; c.ratio.value = 4; c.attack.value = 0.005; c.release.value = 0.15;
    add(c);
    const makeup = ctx.createGain();
    makeup.gain.value = 1.6;
    add(makeup);
  }
  if (p.eqPost) for (const [type, freq, gain] of p.eq || []) { const f = filt(ctx, type, freq, 0.8); f.gain.value = gain; add(f); }
  node.connect(output);
  if (p.double) {
    for (const [ms, pan] of [[17, -0.7], [26, 0.7]]) {
      const d = ctx.createDelay(0.1);
      d.delayTime.value = ms / 1000;
      lfo(ctx, 0.3 + ms / 100, 0.002, d.delayTime);
      const pn = ctx.createStereoPanner();
      pn.pan.value = pan;
      const g = ctx.createGain();
      g.gain.value = 0.55;
      node.connect(d).connect(g).connect(pn).connect(output);
    }
  }
  if (p.chorus) { // three slowly drifting copies, spread left/right
    for (const [ms, rate, pan] of [[21, 0.7, -0.8], [27, 1.1, 0.8], [33, 0.45, 0]]) {
      const d = ctx.createDelay(0.1);
      d.delayTime.value = ms / 1000;
      lfo(ctx, rate, 0.0035, d.delayTime);
      const pn = ctx.createStereoPanner();
      pn.pan.value = pan;
      const g = ctx.createGain();
      g.gain.value = 0.45 * p.chorus;
      node.connect(d).connect(g).connect(pn).connect(output);
    }
  }
  if (p.flange) { // short swept delay with feedback: the "jet" sound
    const d = ctx.createDelay(0.05);
    d.delayTime.value = 0.004;
    lfo(ctx, 0.22, 0.003, d.delayTime);
    const fb = ctx.createGain();
    fb.gain.value = 0.7;
    const wet = ctx.createGain();
    wet.gain.value = 0.75 * p.flange;
    node.connect(d).connect(fb).connect(d);
    d.connect(wet).connect(output);
  }
  if (p.phaser) { // swept all-pass filters: the "swirl" sound
    let n = node;
    for (let i = 0; i < 4; i += 1) {
      const ap = ctx.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 900;
      ap.Q.value = 0.6;
      lfo(ctx, 0.35, 700, ap.frequency);
      n.connect(ap);
      n = ap;
    }
    const wet = ctx.createGain();
    wet.gain.value = 0.8 * p.phaser;
    n.connect(wet).connect(output);
  }
  if (p.echo) {
    const d = ctx.createDelay(2);
    d.delayTime.value = p.echoTime || 0.32;
    const fb = ctx.createGain();
    fb.gain.value = p.echoFb ?? 0.38;
    const wet = ctx.createGain();
    wet.gain.value = p.echo;
    const lp = filt(ctx, 'lowpass', 3500);
    node.connect(d).connect(lp).connect(fb).connect(d);
    lp.connect(wet).connect(output);
  }
  if (p.reverb) {
    const conv = ctx.createConvolver();
    conv.buffer = reverbIR(ctx, p.irLen || 2.2, p.room);
    const wet = ctx.createGain();
    wet.gain.value = p.reverb;
    node.connect(conv).connect(wet).connect(output);
  }
  return { input, output };
}

// Extra reverb / echo amount for a track (wet only), on top of its preset.
export function sends(ctx, rev = 0, echo = 0, bpm = 90) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  if (rev > 0) {
    const conv = ctx.createConvolver();
    conv.buffer = reverbIR(ctx, 2.8, 'plate');
    const wet = ctx.createGain();
    wet.gain.value = rev * 0.8;
    input.connect(conv).connect(wet).connect(output);
  }
  if (echo > 0) {
    const d = ctx.createDelay(2);
    d.delayTime.value = Math.min(1.5, (60 / bpm) * 0.75); // dotted 8th: sounds in time with the beat
    const fb = ctx.createGain();
    fb.gain.value = 0.35;
    const lp = filt(ctx, 'lowpass', 4000);
    const wet = ctx.createGain();
    wet.gain.value = echo * 0.7;
    input.connect(d).connect(lp).connect(fb).connect(d);
    lp.connect(wet).connect(output);
  }
  return { input, output };
}

// ---------------------------------------------------- pitch detection (YIN)
// Finds the pitch of one window of sound. Returns Hz, or 0 if it's not a clear note.
function yin(x, o, W, minLag, maxLag, fs, d) {
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau += 1) {
    let s = 0;
    for (let j = 0; j < W; j += 1) { const diff = x[o + j] - x[o + j + tau]; s += diff * diff; }
    running += s;
    d[tau] = running ? (s * tau) / running : 1;
  }
  let tau = minLag;
  for (; tau <= maxLag; tau += 1) if (d[tau] < 0.15) break;
  if (tau > maxLag) return 0;
  while (tau + 1 <= maxLag && d[tau + 1] < d[tau]) tau += 1;
  const a = d[tau - 1] ?? d[tau];
  const b = d[tau];
  const c = d[tau + 1] ?? d[tau];
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  return fs / (tau + (Number.isFinite(shift) ? Math.max(-1, Math.min(1, shift)) : 0));
}

// Live tuner: pitch of the latest microphone snapshot.
export function detectPitch(samples, sr) {
  const ds = Math.max(1, Math.round(sr / 11025));
  const n = Math.floor(samples.length / ds);
  const x = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i += 1) { x[i] = samples[i * ds]; energy += x[i] * x[i]; }
  if (Math.sqrt(energy / n) < 0.01) return 0;
  const fs = sr / ds;
  const maxLag = Math.min(Math.ceil(fs / 65), Math.floor(n / 2));
  const W = n - maxLag - 1;
  return yin(x, 0, W, Math.floor(fs / 1100), maxLag, fs, new Float32Array(maxLag + 2));
}

const pause = () => new Promise((r) => setTimeout(r, 0));

// Pitch over time for a whole recording (one value every ~12 ms).
async function pitchTrack(data, sr, onProgress) {
  const ds = Math.max(1, Math.round(sr / 11025));
  const fs = sr / ds;
  const n = Math.floor(data.length / ds);
  const x = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    let s = 0;
    for (let k = 0; k < ds; k += 1) s += data[i * ds + k] || 0;
    x[i] = s / ds;
    peak = Math.max(peak, Math.abs(x[i]));
  }
  const W = Math.round(fs * 0.03);
  const minLag = Math.floor(fs / 1100);
  const maxLag = Math.ceil(fs / 70);
  const hop = Math.round(fs * 0.0125);
  const frames = Math.max(0, Math.floor((n - W - maxLag) / hop));
  const f0 = new Float32Array(frames);
  const d = new Float32Array(maxLag + 2);
  const gate = peak * 0.04;
  for (let f = 0; f < frames; f += 1) {
    const o = f * hop;
    let e = 0;
    for (let j = 0; j < W; j += 4) e += x[o + j] * x[o + j];
    f0[f] = Math.sqrt(e / (W / 4)) < gate ? 0 : yin(x, o, W, minLag, maxLag, fs, d);
    if (f % 400 === 0) { onProgress?.(0.6 * (f / frames)); await pause(); }
  }
  // remove one-frame blips and octave jumps
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f += 1) {
    const vals = [f0[f - 1] || 0, f0[f], f0[f + 1] || 0].sort((a, b) => a - b);
    out[f] = f0[f] ? vals[1] || f0[f] : 0;
  }
  return { f0: out, hop: hop * ds, offset: (W * ds) / 2 };
}

// Auto-tune styles: how strongly and how fast notes are pulled to the key.
// amount 0..1 · speed = seconds to reach the note (0 = instant, the robotic sound)
// notes: 'key' (default) | 'penta' (5 safest notes of the key) | 'chromatic' (any note, no key needed)
// keep = leave notes this close (semitones) alone · vib = [rate Hz, depth semitones] added vibrato
// shift = semitones moved after tuning (octave tricks)
export const TUNE_STYLES = {
  off: { name: 'Off', group: 'Classic' },
  gentle: { name: 'Gentle (just a touch)', group: 'Classic', amount: 0.5, speed: 0.15, keep: 0.25 },
  natural: { name: 'Natural (subtle)', group: 'Classic', amount: 0.7, speed: 0.09 },
  ballad: { name: 'Ballad (keeps your vibrato)', group: 'Classic', amount: 0.9, speed: 0.12, keep: 0.15 },
  rnb: { name: 'R&B smooth', group: 'Classic', amount: 1, speed: 0.06 },
  strong: { name: 'Strong (pop)', group: 'Classic', amount: 1, speed: 0.03 },
  robotic: { name: 'Hard / robotic (rap & trap)', group: 'Effect', amount: 1, speed: 0 },
  penta: { name: 'Melodic rap (hard, 5 safe notes)', group: 'Effect', amount: 1, speed: 0, notes: 'penta' },
  chromatic: { name: 'Chromatic (any key)', group: 'Effect', amount: 1, speed: 0.02, notes: 'chromatic' },
  glide: { name: 'Glide (slow slides between notes)', group: 'Effect', amount: 1, speed: 0.25 },
  warble: { name: 'Warble (hard + wobble)', group: 'Effect', amount: 1, speed: 0, vib: [6.5, 0.35] },
  vibrato: { name: 'Singer vibrato (adds vibrato)', group: 'Effect', amount: 1, speed: 0.05, vib: [5.5, 0.25] },
  octdown: { name: 'Hard + octave down', group: 'Effect', amount: 1, speed: 0, shift: -12 },
  octup: { name: 'Hard + octave up', group: 'Effect', amount: 1, speed: 0, shift: 12 },
};
const PENTA = { minor: [0, 3, 5, 7, 10], major: [0, 2, 4, 7, 9] };
// the notes (0-11, from the key) a style may land on
export function tuneSteps(style, scale) {
  const n = (TUNE_STYLES[style] || {}).notes;
  if (n === 'chromatic') return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  if (n === 'penta') return PENTA[scale] || PENTA.minor;
  return SCALES[scale] || SCALES.minor;
}
function snapSteps(m, key, steps) {
  let best = Math.round(m);
  let dist = Infinity;
  for (let n = Math.floor(m) - 3; n <= Math.ceil(m) + 3; n += 1) {
    if (steps.includes((((n - key) % 12) + 12) % 12) && Math.abs(n - m) < dist) { best = n; dist = Math.abs(n - m); }
  }
  return best;
}

// Pitch-corrects (and/or shifts) a recording, keeping its length and timing.
// Uses TD-PSOLA: short sound grains, one per voice cycle, are re-spaced to the new pitch.
// `formant` (semitones) squeezes/stretches each grain, which changes how big the
// voice sounds (child ↔ giant) separately from the note.
export async function processVoice(buffer, { key = 9, scale = 'minor', style = 'off', shift = 0, formant = 0, harmony = 0, onProgress } = {}) {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const x = new Float32Array(len);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < len; i += 1) x[i] += d[i] / buffer.numberOfChannels;
  }
  const cfg = TUNE_STYLES[style] || TUNE_STYLES.off;
  const amount = cfg.amount || 0;
  const steps = tuneSteps(style, scale);
  const total = shift + (cfg.shift || 0);
  const { f0, hop, offset } = await pitchTrack(x, sr, onProgress);
  const frames = f0.length;
  const semis = new Float32Array(frames);
  const speed = harmony ? 0.025 : cfg.speed; // a harmony glides between notes like a real singer
  const alpha = speed ? 1 - Math.exp(-(hop / sr) / speed) : 1;
  let cur = total;
  for (let f = 0; f < frames; f += 1) {
    if (f0[f] > 0) {
      const m = ftom(f0[f]) + shift;
      let fix = amount ? snapSteps(m, key, steps) - m : 0;
      if (cfg.keep && Math.abs(fix) < cfg.keep) fix = 0;
      // harmony: the note `harmony` scale steps away from the sung note, always in key
      const want = harmony ? total + diatonic(snapSteps(m, key, SCALES[scale] || SCALES.minor), key, scale, harmony) - m : total + amount * fix;
      cur += alpha * (want - cur);
      semis[f] = cur + (cfg.vib ? cfg.vib[1] * Math.sin(2 * Math.PI * cfg.vib[0] * ((f * hop) / sr)) : 0);
    } else { cur = total; semis[f] = cur; }
  }
  const fr2 = 2 ** (formant / 12); // grain read speed: > 1 = smaller voice
  const frameAt = (s) => Math.min(frames - 1, Math.max(0, Math.round((s - offset) / hop)));
  const UNV = Math.round(sr * 0.006);

  // analysis marks: one per voice cycle, on the waveform peaks, to a fraction of a sample
  // (whole-sample marks jitter the high harmonics, which you hear as hiss / static)
  const marks = [];
  for (let m = 0; m < len;) {
    const fr = frameAt(m);
    const P = f0[fr] > 0 ? sr / f0[fr] : UNV;
    let pos = m;
    if (f0[fr] > 0 && marks.length) {
      const r = Math.round(P * 0.3);
      let best = -Infinity;
      let bi = m;
      for (let i = Math.max(1, Math.round(m - r)); i < Math.min(len - 1, m + r); i += 1) if (x[i] > best) { best = x[i]; bi = i; }
      const a = x[bi - 1] || 0; const b = x[bi]; const c = x[bi + 1] || 0;
      const den = a - 2 * b + c;
      pos = bi + (den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0);
    }
    marks.push({ pos, P, voiced: f0[fr] > 0 });
    m = pos + Math.max(16, P);
  }
  // the real length of each voice cycle = the distance between its peaks (steadier than the
  // frame-by-frame pitch estimate, whose small wobble would come out as a rough, noisy voice)
  for (let i = 1; i < marks.length - 1; i += 1) {
    const mk = marks[i];
    if (!mk.voiced || !marks[i - 1].voiced || !marks[i + 1].voiced) continue;
    const span = (marks[i + 1].pos - marks[i - 1].pos) / 2;
    if (span > mk.P * 0.8 && span < mk.P * 1.25) mk.Pm = span;
  }

  // cubic (Catmull-Rom) read between samples: cleaner than a straight line, no dull top end
  const at = (sp) => {
    const i = Math.floor(sp);
    const f = sp - i;
    const p0 = x[i - 1] || 0; const p1 = x[i] || 0; const p2 = x[i + 1] || 0; const p3 = x[i + 2] || 0;
    return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
  };
  const y = new Float32Array(len);
  const wsum = new Float32Array(len); // how much window landed on each sample (to even the level out)
  let mi = 0;
  let count = 0;
  for (let ts = 0; ts < len;) {
    const fr = frameAt(ts);
    const voiced = f0[fr] > 0;
    const ratio = voiced ? 2 ** (semis[fr] / 12) : 1;
    while (mi < marks.length - 1 && Math.abs(marks[mi + 1].pos - ts) <= Math.abs(marks[mi].pos - ts)) mi += 1;
    const mk = marks[mi];
    const Pout = Math.max(8, (voiced ? mk.Pm || sr / f0[fr] : UNV) / ratio);
    // grain half-length: one input cycle (resized for the voice size), and never shorter than the
    // gap to the next grain, so grains always overlap (no gaps = no buzzing on big pitch drops)
    const Lo = Math.max(8, mk.P / fr2, Pout);
    const d0 = Math.max(0, Math.ceil(ts - Lo));
    const d1 = Math.min(len - 1, Math.floor(ts + Lo));
    for (let dst = d0; dst <= d1; dst += 1) {
      const u = (dst - ts) / Lo; // -1..1, exact position (no rounding of where the grain sits)
      const w = 0.5 + 0.5 * Math.cos(Math.PI * u);
      const sp = mk.pos + (dst - ts) * fr2;
      if (sp < 1 || sp >= len - 2) continue;
      y[dst] += at(sp) * w;
      wsum[dst] += w;
    }
    ts += Pout;
    count += 1;
    if (count % 3000 === 0) { onProgress?.(0.6 + 0.4 * (ts / len)); await pause(); }
  }
  // even out the level: divide by the window overlap (it ripples between grains)
  let peak = 0;
  for (let i = 0; i < len; i += 1) {
    y[i] /= Math.max(wsum[i], 0.5);
    const a = Math.abs(y[i]);
    if (a > peak) peak = a;
  }
  // never louder than full scale (a clipped voice crackles)
  if (peak > 0.97) { const k = 0.97 / peak; for (let i = 0; i < len; i += 1) y[i] *= k; }
  const out = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
  out.copyToChannel(y, 0);
  onProgress?.(1);
  return out;
}

// --------------------------------------------------------------- export
// WAV file: 24-bit keeps every detail (quiet tails, reverb); 16-bit is smaller and gets a
// whisper of dither so fades stay smooth instead of turning grainy.
export function encodeWav(buffer, bits = 16) {
  const ch = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length;
  const bps = bits === 24 ? 3 : 2;
  const data = new DataView(new ArrayBuffer(44 + len * ch * bps));
  const str = (o, s) => { for (let i = 0; i < s.length; i += 1) data.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); data.setUint32(4, 36 + len * ch * bps, true); str(8, 'WAVE');
  str(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
  data.setUint32(24, buffer.sampleRate, true); data.setUint32(28, buffer.sampleRate * ch * bps, true);
  data.setUint16(32, ch * bps, true); data.setUint16(34, bps * 8, true);
  str(36, 'data'); data.setUint32(40, len * ch * bps, true);
  const chans = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i += 1) {
    for (let c = 0; c < ch; c += 1) {
      if (bps === 3) {
        const s = Math.max(-1, Math.min(1, chans[c][i]));
        const v = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
        data.setUint8(o, v & 0xff); data.setUint8(o + 1, (v >> 8) & 0xff); data.setUint8(o + 2, (v >> 16) & 0xff);
        o += 3;
      } else {
        const d = (Math.random() - Math.random()) / 32768; // TPDF dither, 1 LSB
        const s = Math.max(-1, Math.min(1, chans[c][i] + (chans[c][i] ? d : 0)));
        data.setInt16(o, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
        o += 2;
      }
    }
  }
  return new Blob([data], { type: 'audio/wav' });
}

export function offline(seconds, sampleRate = 44100) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  return new Ctx(2, Math.max(1, Math.ceil(seconds * sampleRate)), sampleRate);
}

// ------------------------------------------------------ saving (this browser)
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('sa-music', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}
export async function store(key, value) {
  try {
    const d = await db();
    await new Promise((resolve, reject) => {
      const tx = d.transaction('kv', 'readwrite');
      if (value === undefined) tx.objectStore('kv').delete(key);
      else tx.objectStore('kv').put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch { return false; }
}
export async function load(key) {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const req = d.transaction('kv').objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch { return undefined; }
}
export const bufferToStore = (b) => ({ sr: b.sampleRate, ch: Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice()) });
export const bufferFromStore = (s) => {
  if (!s?.ch?.length) return null;
  const b = new AudioBuffer({ length: s.ch[0].length, numberOfChannels: s.ch.length, sampleRate: s.sr });
  s.ch.forEach((d, c) => b.copyToChannel(d, c));
  return b;
};

// Opens the microphone with studio settings (no phone-call processing).
export function openMic() {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
}

// Records raw microphone samples with their exact audio-clock time.
const workletReady = new WeakMap();
const tuneReady = new WeakMap();
// Live auto-tune processor (public/js/music/tune-worklet.js)
export function loadLiveTune(ctx) {
  if (!tuneReady.has(ctx)) tuneReady.set(ctx, ctx.audioWorklet.addModule('/js/music/tune-worklet.js').then(() => true, () => false));
  return tuneReady.get(ctx);
}
export const liveTuneSettings = (style, key, scale) => {
  const s = TUNE_STYLES[style] || TUNE_STYLES.off;
  return { key, scale, steps: tuneSteps(style, scale), amount: s.amount || 0, speed: s.speed || 0, keep: s.keep || 0, vib: s.vib || null, shift: s.shift || 0, on: style !== 'off' };
};
export async function recorderNode(ctx) {
  if (!workletReady.has(ctx)) {
    workletReady.set(ctx, ctx.audioWorklet.addModule('/js/music/rec-worklet.js'));
  }
  await workletReady.get(ctx);
  return new AudioWorkletNode(ctx, 'sa-rec', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
}

// ------------------------------------------- key & tempo detection (for imports)
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

// ------------------------------------------------ voice → beat / melody
// Beatbox into the mic ("boom", "ka", "ts") and get a drum pattern; hum or sing
// and get a melody in the song key. Works on a recording (AudioBuffer).
const monoOf = (buffer) => {
  const x = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) { const d = buffer.getChannelData(c); for (let i = 0; i < x.length; i += 1) x[i] += d[i] / buffer.numberOfChannels; }
  return x;
};
// a narrow band-stop filter (removes one pitch, e.g. the click track leaking into the mic)
function notch(x, sr, hz, q = 8) {
  const w = (2 * Math.PI * hz) / sr;
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 + al;
  const b0 = 1 / a0; const b1 = (-2 * Math.cos(w)) / a0; const b2 = 1 / a0; const a1 = (-2 * Math.cos(w)) / a0; const a2 = (1 - al) / a0;
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i += 1) {
    const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
}
export const CLICK_HZ = [1100, 1760]; // the Voice → beat click (beat, bar)
// moments where a new sound starts (spectral flux), with how strong each one is.
// notchHz: pitches to remove first (the click track, if it was heard through speakers)
export function findHits(buffer, { notchHz = [], profile = null } = {}) {
  const sr = buffer.sampleRate;
  const x = monoOf(buffer);
  for (const hz of notchHz) { notch(x, sr, hz); notch(x, sr, hz); }
  prepVoice(x, sr);
  const N = 1024;
  const hop = 256;
  const frames = Math.max(0, Math.floor((x.length - N) / hop));
  const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  let prev = new Float32Array(N / 2);
  const flux = new Float32Array(frames);
  const lowFlux = new Float32Array(frames); // a soft "boom" only moves a few bass bins
  const lowTop = Math.max(2, Math.round((250 * N) / sr));
  const rms = new Float32Array(frames);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let f = 0; f < frames; f += 1) {
    let e = 0;
    for (let i = 0; i < N; i += 1) { const v = x[f * hop + i]; re[i] = v * win[i]; im[i] = 0; e += v * v; }
    rms[f] = Math.sqrt(e / N);
    fft(re, im);
    const mag = new Float32Array(N / 2);
    let s = 0;
    for (let k = 1; k < N / 2; k += 1) { mag[k] = Math.log1p(100 * Math.hypot(re[k], im[k])); const d = mag[k] - prev[k]; if (d > 0) { s += d; if (k <= lowTop) lowFlux[f] += d; } }
    flux[f] = s;
    prev = mag;
  }
  const loud = Math.max(...rms, 1e-6);
  // onset strength: all bands + the bass band on its own scale, so kicks count as much as "ts"
  const bmax = Math.max(...flux, 1e-6);
  const lmax = Math.max(...lowFlux, 1e-6);
  for (let f = 0; f < frames; f += 1) flux[f] = flux[f] / bmax + lowFlux[f] / lmax;
  const fmax = Math.max(...flux, 1e-6);
  const hits = [];
  const gap = Math.round((0.07 * sr) / hop);
  for (let f = 3; f < frames - 3; f += 1) {
    if (rms[Math.min(frames - 1, f + 2)] < Math.max(loud * 0.06, 0.004)) continue; // too quiet: breath / room noise
    let isPeak = true;
    for (let k = -3; k <= 3 && isPeak; k += 1) if (k && flux[f + k] > flux[f]) isPeak = false;
    if (!isPeak) continue;
    const lo = Math.max(0, f - 12);
    const near = [...flux.subarray(lo, Math.min(frames, f + 12))].sort((a, b) => a - b);
    const th = near[Math.floor(near.length / 2)] * 1.4 + fmax * 0.08;
    if (flux[f] < th) continue;
    if (hits.length && f - hits[hits.length - 1].f < gap) { if (flux[f] > hits[hits.length - 1].flux) hits.pop(); else continue; }
    hits.push({ f, flux: flux[f], t: (f * hop + N / 2) / sr });
  }
  // what kind of drum each hit sounds like: low = kick, bright = hi-hat, in between = snare
  const M = 2048;
  const r2 = new Float32Array(M);
  const i2 = new Float32Array(M);
  const bin = (hz) => Math.round((hz * M) / sr);
  for (const hit of hits) {
    const start = Math.max(0, Math.round(hit.t * sr) - Math.round(sr * 0.01));
    for (let i = 0; i < M; i += 1) { r2[i] = (x[start + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / M)); i2[i] = 0; }
    fft(r2, i2);
    let low = 0; let mid = 0; let high = 0; let tot = 0; let cen = 0; let logSum = 0; let cnt = 0; let lin = 0;
    for (let k = bin(30); k < Math.min(M / 2, bin(14000)); k += 1) {
      const p = r2[k] * r2[k] + i2[k] * i2[k];
      const hz = (k * sr) / M;
      if (hz < 180) low += p; else if (hz < 4000) mid += p; else high += p;
      tot += p; cen += p * hz;
      if (hz > 300) { logSum += Math.log(p + 1e-12); lin += p; cnt += 1; }
    }
    // noisy ("sh", "ts", "pf") ≈ 1, tonal ("oo", tongue click "tok") ≈ 0
    hit.flat = cnt ? Math.min(1, Math.exp(logSum / cnt) / (lin / cnt + 1e-12)) : 0;
    // how long the sound lasts (until it drops to a third of its start)
    let fe = hit.f + 1;
    const r0 = rms[Math.min(frames - 1, hit.f + 1)] || 1e-6;
    while (fe < frames - 1 && fe - hit.f < Math.round((0.6 * sr) / hop) && rms[fe] > r0 * 0.33) fe += 1;
    hit.dur = ((fe - hit.f) * hop) / sr;
    cen /= tot || 1;
    hit.cen = Math.max(50, cen);
    hit.low = low / (tot || 1);
    hit.high = high / (tot || 1);
    // how long it rings (open hat vs closed)
    hit.ring = rms[Math.min(frames - 1, hit.f + Math.round((0.15 * sr) / hop))] / (rms[Math.min(frames - 1, hit.f + 1)] || 1);
    hit.strength = hit.flux / fmax;
  }
  classifyHits(hits);
  if (profile) classifyByProfile(hits, profile);
  return hits;
}
// remove rumble (one-pole high-pass ~60 Hz) and bring the loudest moment to the same level
function prepVoice(x, sr) {
  const a = Math.exp((-2 * Math.PI * 60) / sr);
  let px = 0; let py = 0; let peak = 0;
  for (let i = 0; i < x.length; i += 1) { const y = a * (py + x[i] - px); px = x[i]; py = y; x[i] = y; if (Math.abs(y) > peak) peak = Math.abs(y); }
  if (peak > 1e-4) { const g = 0.9 / peak; for (let i = 0; i < x.length; i += 1) x[i] *= g; }
}
// a hit as numbers that tell sounds apart (brightness, bass, highs, noisiness, ring, length)
export const hitVector = (x) => [Math.log2(Math.max(50, x.cen)) * 1.2, x.low * 3, x.high * 3, x.flat * 3, Math.min(1.5, x.ring) * 1.5, Math.min(0.6, x.dur) * 4];
// "Teach my sounds": every hit becomes the sound it is closest to among the ones you recorded
export const BEATBOX_KINDS = ['kick', 'snare', 'clap', 'hat', 'open', 'bass', 'rim', 'shaker'];
function classifyByProfile(hits, profile) {
  const samples = [];
  for (const kind of BEATBOX_KINDS) for (const v of profile[kind] || []) samples.push({ kind, v });
  if (new Set(samples.map((s) => s.kind)).size < 2) return;
  for (const hit of hits) {
    const v = hitVector(hit);
    let best = null;
    let dist = Infinity;
    for (const s of samples) { let d = 0; for (let i = 0; i < v.length; i += 1) d += (v[i] - s.v[i]) ** 2; if (d < dist) { dist = d; best = s.kind; } }
    if (best) hit.kind = best;
  }
}
// the features of the clearest hits in a short recording (for teaching one sound)
export function teachHits(buffer) {
  const hits = findHits(buffer);
  return hits.filter((x) => x.strength > 0.25).sort((p, q) => q.strength - p.strength).slice(0, 6).map(hitVector);
}
// what a single sound is, by fixed rules (used when the hits don't form clear groups)
// (beatboxed snares “ka”/“pf” sit around 1.5–4.5 kHz, hi-hats “ts” around 6–10 kHz)
const kindOf = (cen, low, high) => (low > 0.4 || cen < 450 ? 'kick' : high > 0.6 || cen > 6000 ? 'hat' : 'snare');
// Laptop and phone mics hear little bass, so "boom" can look like a snare by fixed rules.
// So: sort the hits into up to 3 groups by brightness (k-means on log pitch-centre);
// darkest group = kick, brightest = hi-hat, middle = snare. Groups less than ~0.6 octave
// apart are the same sound, and get their name from the fixed rules.
function classifyHits(hits) {
  if (!hits.length) return;
  const v = hits.map((x) => Math.log2(x.cen));
  const sorted = [...v].sort((a, b) => a - b);
  let c = [sorted[0], sorted[Math.floor(sorted.length / 2)], sorted[sorted.length - 1]];
  const who = new Array(v.length).fill(0);
  for (let it = 0; it < 30; it += 1) {
    v.forEach((x, i) => { let b = 0; for (let k = 1; k < 3; k += 1) if (Math.abs(x - c[k]) < Math.abs(x - c[b])) b = k; who[i] = b; });
    c = c.map((old, k) => { const m = v.filter((_, i) => who[i] === k); return m.length ? m.reduce((a, b) => a + b, 0) / m.length : old; });
  }
  // clusters in brightness order, merging ones that are too close to be different sounds
  const order = [0, 1, 2].filter((k) => who.includes(k)).sort((a, b) => c[a] - c[b]);
  const groups = [];
  for (const k of order) {
    const g = groups[groups.length - 1];
    if (g && c[k] - g.top < 0.6) { g.ks.push(k); g.top = c[k]; } else groups.push({ ks: [k], top: c[k] });
  }
  const members = (g) => hits.filter((_, i) => g.ks.includes(who[i]));
  const avg = (list, key) => list.reduce((a, x) => a + x[key], 0) / list.length;
  const ruled = (g) => { const m = members(g); return kindOf(2 ** avg(m.map((x) => ({ l: Math.log2(x.cen) })), 'l'), avg(m, 'low'), avg(m, 'high')); };
  let names;
  if (groups.length === 3) names = ['kick', 'snare', 'hat'];
  else if (groups.length === 2) {
    // two sounds: the darker one is a kick unless it is clearly bright ("ka" ~2 kHz),
    // the brighter one is a hi-hat unless it is clearly not ("ka" next to "boom")
    const st = groups.map((g) => { const m = members(g); return { cen: 2 ** avg(m.map((x) => ({ l: Math.log2(x.cen) })), 'l'), low: avg(m, 'low'), high: avg(m, 'high') }; });
    const dark = st[0].cen < 1100 || st[0].low > 0.25 ? 'kick' : 'snare';
    let bright = st[1].cen > 6000 || st[1].high > 0.6 ? 'hat' : 'snare';
    if (dark === 'snare' && bright === 'snare') bright = 'hat';
    names = [dark, bright];
  } else names = [ruled(groups[0])];
  groups.forEach((g, gi) => { for (const x of members(g)) x.kind = names[gi]; });
  for (const x of hits) {
    if (x.kind === 'hat' && (x.ring > 0.35 || x.dur > 0.2)) x.kind = x.cen < 4800 ? 'shaker' : 'open'; // "shhh" vs "tsss"
    else if (x.kind === 'snare' && x.dur < 0.06 && x.flat < 0.12) x.kind = 'rim'; // tongue click "tk" / "tok"
    else if (x.kind === 'kick' && x.dur > 0.3 && x.low > 0.45) x.kind = 'bass'; // long "dooom" / "mmm" = 808
  }
}
// tempo that makes the hits line up best on an 8th-note grid (prefers 70–150 BPM, near `hint`)
export function guessTempo(times, hint = 90) {
  if (times.length < 4) return hint;
  let best = hint;
  let bestScore = Infinity;
  for (let b = 60; b <= 170; b += 0.5) {
    const e8 = 30 / b;
    let err = 0;
    for (const t of times) { const ph = ((t - times[0]) / e8) % 1; err += Math.min(ph, 1 - ph); }
    const score = err / times.length + 0.04 * Math.abs(Math.log2(b / hint)) + (b < 70 || b > 150 ? 0.05 : 0);
    if (score < bestScore) { bestScore = score; best = b; }
  }
  return Math.round(best);
}
// hits → Beat maker pattern. `origin` = time of beat 1 (null: the first hit)
// profile = the sounds you taught (“Teach my sounds”), so any word can be any drum
export function voiceToBeat(buffer, { bpm, origin = null, add808 = true, clicked = false, profile = null } = {}) {
  const hits = findHits(buffer, { notchHz: clicked ? CLICK_HZ : [], profile });
  if (!hits.length) return null;
  const tempo = bpm || guessTempo(hits.map((x) => x.t));
  const six = 60 / tempo / 4;
  const t0 = origin ?? hits[0].t;
  const steps = hits.map((x) => ({ ...x, s: Math.round((x.t - t0) / six) })).filter((x) => x.s >= 0);
  const bars = Math.max(1, Math.min(8, Math.ceil((Math.max(...steps.map((x) => x.s), 0) + 1) / 16)));
  const total = bars * 16;
  const row = () => Array(total).fill(0);
  const rows = Object.fromEntries(BEATBOX_KINDS.map((k) => [k, row()]));
  const placed = steps.filter((x) => x.s < total);
  for (const x of placed) {
    const kind = rows[x.kind] ? x.kind : 'snare';
    const v = x.strength > 0.45 ? 1 : 0.55;
    if (rows[kind][x.s] < v) rows[kind][x.s] = v;
    if (kind === 'kick' && add808) rows.bass[x.s] = 1;
  }
  const count = (...kinds) => placed.filter((x) => kinds.includes(x.kind)).length;
  // Beat maker rows: Kick, Snare, Clap, Hi-hat, Open hat, 808, Rim, Shaker (ROW_PADS)
  return {
    bpm: Math.round(tempo), bars, found: placed.length, cut: steps.length - placed.length,
    counts: { kick: count('kick'), snare: count('snare'), hat: count('hat', 'open'), clap: count('clap'), rim: count('rim'), shaker: count('shaker'), bass: count('bass') },
    rows: [rows.kick, rows.snare, rows.clap, rows.hat, rows.open, rows.bass, rows.rim, rows.shaker],
  };
}
// humming / singing → melody rows (bottom row = home note of the key, 15 rows = 2 octaves)
// Steps: clean the recording → pitch of every 12 ms → smooth it and fix octave slips →
// cut it into notes where the pitch really changes or the voice dips ("la-la-la") →
// one steady pitch per note (the middle value), pulled to the song key.
export async function voiceToMelody(buffer, { bpm, key, scale, origin = null, rows = 15 } = {}) {
  const sr = buffer.sampleRate;
  const x = monoOf(buffer);
  prepVoice(x, sr);
  const { f0, hop, offset } = await pitchTrack(x, sr);
  const steps = SCALES[scale] || SCALES.minor;
  const n = f0.length;
  const median = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  // loudness of each frame
  const env = new Float32Array(n);
  for (let f = 0; f < n; f += 1) {
    const c = Math.round(offset + f * hop);
    let e = 0; let cnt = 0;
    for (let i = Math.max(0, c - hop); i < Math.min(x.length, c + hop); i += 2) { e += x[i] * x[i]; cnt += 1; }
    env[f] = Math.sqrt(e / (cnt || 1));
  }
  let peakEnv = 0;
  for (let f = 0; f < n; f += 1) if (env[f] > peakEnv) peakEnv = env[f];
  // pitch in semitones, smoothed (median of 7 frames)
  const raw = Array.from(f0, (v) => (v > 0 ? ftom(v) : 0));
  const sm = new Float32Array(n);
  for (let f = 0; f < n; f += 1) {
    if (!raw[f] || env[f] < peakEnv * 0.05) continue;
    const near = [];
    for (let k = Math.max(0, f - 3); k <= Math.min(n - 1, f + 3); k += 1) if (raw[k]) near.push(raw[k]);
    sm[f] = median(near);
  }
  // octave slips (the tracker sometimes jumps an octave): keep near the recent notes
  const hist = [];
  for (let f = 0; f < n; f += 1) {
    if (!sm[f]) continue;
    if (hist.length >= 8) { const r = median(hist); while (sm[f] - r > 8) sm[f] -= 12; while (r - sm[f] > 8) sm[f] += 12; }
    hist.push(sm[f]);
    if (hist.length > 40) hist.shift();
  }
  const frameT = (f) => (offset + f * hop) / sr;
  const noteOf = (v) => snapSteps(v, key, steps);
  const notes = [];
  let cur = null;
  let unv = 0;
  const close = () => { if (cur) { cur.m = noteOf(median(cur.vals)); notes.push(cur); cur = null; } };
  for (let f = 0; f < n; f += 1) {
    if (!sm[f]) { unv += 1; if (unv > 3) close(); continue; }
    unv = 0;
    if (cur) {
      // the voice dipped and came back: a new note on the same pitch ("la-la")
      if (env[f] >= cur.peak) { cur.peak = env[f]; cur.low = env[f]; } else cur.low = Math.min(cur.low, env[f]);
      if (cur.vals.length > 6 && cur.low < cur.peak * 0.45 && env[f] > cur.low * 1.8) close();
    }
    if (cur) {
      const m = noteOf(sm[f]);
      const was = noteOf(median(cur.vals.slice(-8)));
      if (m !== was) {
        let hold = 0;
        for (let k = f; k < Math.min(n, f + 4); k += 1) if (sm[k] && noteOf(sm[k]) === m) hold += 1;
        if (hold >= 3) close(); // a real change (not a wobble)
      }
    }
    if (!cur) cur = { start: frameT(f), end: frameT(f), vals: [], peak: env[f], low: env[f] };
    cur.end = frameT(f) + hop / sr;
    cur.vals.push(sm[f]);
  }
  close();
  const good = notes.filter((nt) => nt.end - nt.start >= 0.07);
  if (!good.length) return null;
  const tempo = bpm || guessTempo(good.map((nt) => nt.start));
  const six = 60 / tempo / 4;
  const t0 = origin ?? good[0].start;
  // move the whole tune by octaves so it sits in the middle of the grid
  const rowNote = (r) => 48 + key + steps[r % 7] + 12 * Math.floor(r / 7);
  const med = median(good.map((nt) => nt.m));
  const oct = 12 * Math.round((rowNote(7) - med) / 12);
  const lastStep = Math.max(...good.map((nt) => Math.round((nt.end - t0) / six)));
  const bars = Math.max(1, Math.min(8, Math.ceil((lastStep + 1) / 16)));
  const out = Array.from({ length: rows }, () => Array(bars * 16).fill(0));
  let placed = 0;
  for (const nt of good) {
    let m = nt.m + oct;
    while (m > rowNote(rows - 1)) m -= 12; // a note just outside the 2 octaves comes inside
    while (m < rowNote(0)) m += 12;
    let r = -1;
    for (let k = 0; k < rows; k += 1) if (rowNote(k) === m) r = k;
    if (r < 0) continue;
    const a = Math.max(0, Math.round((nt.start - t0) / six));
    if (a >= bars * 16) continue;
    const b = Math.min(bars * 16, Math.max(a + 1, Math.round((nt.end - t0) / six)));
    for (let s = a; s < b; s += 1) { for (const rr of out) rr[s] = 0; out[r][s] = 1; }
    placed += 1;
  }
  return { bpm: Math.round(tempo), bars, rows: out, found: placed };
}

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

// Guesses the key (e.g. A minor) and tempo of a song. Good for instrumentals.
export async function analyseSong(buffer) {
  const sr = buffer.sampleRate;
  const ds = Math.max(1, Math.round(sr / 11025));
  const fs = sr / ds;
  const n = Math.floor(buffer.length / ds);
  const x = new Float32Array(n);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < n; i += 1) x[i] += d[i * ds] / buffer.numberOfChannels;
  }
  // key: average energy of each of the 12 notes
  const N = 4096;
  const chroma = new Float64Array(12);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const step = Math.max(N, Math.floor(n / 240));
  for (let o = 0; o + N < n; o += step) {
    for (let i = 0; i < N; i += 1) { re[i] = x[o + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); im[i] = 0; }
    fft(re, im);
    for (let b = Math.ceil((55 * N) / fs); b < Math.min(N / 2, (2000 * N) / fs); b += 1) {
      const pc = ((Math.round(ftom((b * fs) / N)) % 12) + 12) % 12;
      chroma[pc] += Math.sqrt(re[b] * re[b] + im[b] * im[b]);
    }
    await pause();
  }
  const corr = (profile, k) => {
    const mx = chroma.reduce((a, b) => a + b, 0) / 12;
    const my = profile.reduce((a, b) => a + b, 0) / 12;
    let s = 0; let sx = 0; let sy = 0;
    for (let i = 0; i < 12; i += 1) {
      const a = chroma[(i + k) % 12] - mx;
      const b = profile[i] - my;
      s += a * b; sx += a * a; sy += b * b;
    }
    return s / Math.sqrt(sx * sy || 1);
  };
  let best = { key: 9, scale: 'minor', score: -2 };
  for (let k = 0; k < 12; k += 1) {
    for (const [scale, prof] of [['major', MAJOR_PROFILE], ['minor', MINOR_PROFILE]]) {
      const score = corr(prof, k);
      if (score > best.score) best = { key: k, scale, score };
    }
  }
  // tempo: how often loudness jumps repeat
  const hop = 256;
  const frames = Math.floor(n / hop);
  const onset = new Float32Array(frames);
  let prev = 0;
  for (let f = 0; f < frames; f += 1) {
    let e = 0;
    for (let i = 0; i < hop; i += 1) e += x[f * hop + i] ** 2;
    e = Math.log1p(e * 100);
    onset[f] = Math.max(0, e - prev);
    prev = e;
  }
  const fps = fs / hop;
  let bpm = 0;
  let bestScore = -1;
  for (let b = 70; b <= 180; b += 0.5) {
    const lag = (60 / b) * fps;
    let s = 0;
    for (let f = 0; f + lag * 4 < frames; f += 1) {
      const l = Math.round(lag);
      s += onset[f] * (onset[f + l] + 0.5 * onset[f + 2 * l] + 0.25 * onset[f + 4 * l]);
    }
    s *= 1 + 0.15 * Math.exp(-(((b - 100) / 40) ** 2)); // slight preference for common tempos
    if (s > bestScore) { bestScore = s; bpm = b; }
  }
  return { key: best.key, scale: best.scale, bpm: Math.round(bpm), confidence: best.score };
}

// Removes rumble and quiets the background hiss between sung lines.
// Hiss / static remover (spectral subtraction): learns the background noise from the quietest
// moments of the take, then turns each frequency down by how much of it is that noise.
// Gains are smoothed over time and frequency so it doesn't leave "watery" chirps.
export function removeHiss(d, sr) {
  const N = 2048;
  const hop = N / 4;
  if (d.length < N * 4) return false;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i += 1) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); // sqrt-Hann in and out
  const frames = Math.floor((d.length - N) / hop) + 1;
  const bins = N / 2 + 1;
  const re = new Float32Array(N); const im = new Float32Array(N);
  // pass 1: loudness of every frame, then the noise profile from the quietest 15 %
  const mags = new Array(frames);
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f += 1) {
    const o = f * hop;
    for (let i = 0; i < N; i += 1) { re[i] = d[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const m = new Float32Array(bins);
    let e = 0;
    for (let k = 0; k < bins; k += 1) { m[k] = Math.hypot(re[k], im[k]); e += m[k] * m[k]; }
    mags[f] = m;
    energy[f] = e;
  }
  const order = [...energy.keys()].sort((p, q) => energy[p] - energy[q]);
  const quiet = order.slice(0, Math.max(4, Math.floor(frames * 0.15)));
  const noise = new Float32Array(bins);
  for (const f of quiet) for (let k = 0; k < bins; k += 1) noise[k] += mags[f][k] / quiet.length;
  // nothing worth removing (a clean, quiet mic): leave the take alone
  const noiseRms = Math.sqrt(noise.reduce((s, v) => s + v * v, 0) / bins) / Math.sqrt(N * 0.375);
  if (noiseRms < 0.0004) return false;
  // pass 2: smoothed gains, rebuild with overlap-add
  const out = new Float32Array(d.length);
  const prev = new Float32Array(bins).fill(1);
  const g = new Float32Array(bins);
  for (let f = 0; f < frames; f += 1) {
    const o = f * hop;
    for (let i = 0; i < N; i += 1) { re[i] = d[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const m = mags[f];
    for (let k = 0; k < bins; k += 1) {
      const want = Math.max(0.08, 1 - (1.6 * noise[k]) / (m[k] + 1e-9));
      // opens fast (keeps consonants), closes gently (no chirps)
      g[k] = want > prev[k] ? want : prev[k] * 0.55 + want * 0.45;
    }
    for (let k = 0; k < bins; k += 1) {
      const s = (g[Math.max(0, k - 1)] + 2 * g[k] + g[Math.min(bins - 1, k + 1)]) / 4;
      prev[k] = g[k];
      re[k] *= s; im[k] *= s;
      if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    }
    // inverse FFT (conjugate trick)
    for (let i = 0; i < N; i += 1) im[i] = -im[i];
    fft(re, im);
    for (let i = 0; i < N; i += 1) out[o + i] += (re[i] / N) * win[i] * 0.5; // sqrt-Hann² at 75 % overlap adds up to 2
  }
  // the first / last few ms only had part of the overlap: keep the original there
  for (let i = 0; i < N; i += 1) out[i] = d[i] * (1 - Math.min(1, i / N)) + out[i] * Math.min(1, i / N);
  const tail = (frames - 1) * hop + N;
  for (let i = tail - N; i < d.length; i += 1) { const w = i < tail ? Math.max(0, (tail - i) / N) : 0; out[i] = out[i] * w + d[i] * (1 - w); }
  d.set(out);
  return true;
}

export function cleanVoice(buffer) {
  const sr = buffer.sampleRate;
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const d = buffer.getChannelData(c);
    // high-pass at ~80 Hz (removes rumble, desk knocks, fan hum)
    const rc = 1 / (2 * Math.PI * 80);
    const a = rc / (rc + 1 / sr);
    let py = 0; let px = 0;
    for (let i = 0; i < d.length; i += 1) { const y = a * (py + d[i] - px); px = d[i]; d[i] = y; py = y; }
    // hiss / static from the mic or the room (before the level is raised, so it isn't raised too)
    removeHiss(d, sr);
    // noise gate: find the background level, then fade it down smoothly
    const win = Math.round(sr * 0.02);
    const levels = [];
    for (let o = 0; o < d.length; o += win) {
      let s = 0;
      for (let i = o; i < Math.min(d.length, o + win); i += 1) s += d[i] * d[i];
      levels.push(Math.sqrt(s / win));
    }
    const sorted = [...levels].sort((p, q) => p - q);
    const floor = sorted[Math.floor(sorted.length * 0.15)] || 0;
    const open = Math.max(floor * 3.2, 0.004);
    let g = 1;
    for (let w = 0; w < levels.length; w += 1) {
      const loud = Math.max(levels[w], levels[w + 1] || 0, levels[w - 1] || 0) > open;
      for (let i = w * win; i < Math.min(d.length, (w + 1) * win); i += 1) {
        g += ((loud ? 1 : 0.05) - g) * (loud ? 0.01 : 0.0006);
        d[i] *= g;
      }
    }
  }
  // normalise to a healthy level (peak -1 dB)
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c += 1) for (const v of buffer.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.001) {
    const k = Math.min(8, 0.89 / peak);
    for (let c = 0; c < buffer.numberOfChannels; c += 1) { const d = buffer.getChannelData(c); for (let i = 0; i < d.length; i += 1) d[i] *= k; }
  }
  return buffer;
}

// Waveform summary for drawing, like a DAW: for each channel (max 2) the lowest
// and highest sample and the RMS (body) of every 1/perSec of a second — real
// levels, not stretched, so you can see quiet takes and clipping.
export function wavePeaks(buffer, perSec = 400) {
  const n = Math.max(1, Math.ceil(buffer.duration * perSec));
  const block = buffer.length / n;
  const ch = [];
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c += 1) {
    const d = buffer.getChannelData(c);
    const min = new Float32Array(n);
    const max = new Float32Array(n);
    const rms = new Float32Array(n);
    for (let b = 0; b < n; b += 1) {
      let lo = 0; let hi = 0; let sq = 0; let cnt = 0;
      const end = Math.min(d.length, Math.floor((b + 1) * block));
      for (let i = Math.floor(b * block); i < end; i += 1) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; sq += v * v; cnt += 1; }
      min[b] = lo; max[b] = hi; rms[b] = cnt ? Math.sqrt(sq / cnt) : 0;
    }
    ch.push({ min, max, rms });
  }
  return { perSec, ch };
}

// Loudness bars for drawing a waveform (about `perSec` bars per second).
export function peaksOf(buffer, perSec = 100) {
  const d = buffer.getChannelData(0);
  const n = Math.max(1, Math.round(buffer.duration * perSec));
  const block = d.length / n;
  const out = new Float32Array(n);
  let top = 0;
  for (let b = 0; b < n; b += 1) {
    let m = 0;
    const end = Math.min(d.length, Math.floor((b + 1) * block));
    for (let i = Math.floor(b * block); i < end; i += 4) { const v = Math.abs(d[i]); if (v > m) m = v; }
    out[b] = m;
    top = Math.max(top, m);
  }
  if (top > 0) for (let b = 0; b < n; b += 1) out[b] /= top;
  return out;
}

// ------------------------------------------- real recorded instruments
// Free FluidR3 General MIDI samples (CC BY 3.0, via the midi-js-soundfonts project),
// pinned to one version. Each instrument is ~1–2 MB, downloaded once and kept in this browser.
const SF_BASE = 'https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@044fab8e1456bfafc5776e86dfd6bb8697149aef/FluidR3_GM/';
const SF_RAW = 'https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/044fab8e1456bfafc5776e86dfd6bb8697149aef/FluidR3_GM/';
export const SAMPLED = {
  grand: { name: 'Grand piano', file: 'acoustic_grand_piano', group: 'Keys', release: 0.35 },
  bright: { name: 'Bright piano', file: 'bright_acoustic_piano', group: 'Keys', release: 0.3 },
  rhodes: { name: 'Electric piano (Rhodes)', file: 'electric_piano_1', group: 'Keys', release: 0.4 },
  organ: { name: 'Drawbar organ', file: 'drawbar_organ', group: 'Keys', release: 0.1 },
  nylon: { name: 'Acoustic guitar (nylon)', file: 'acoustic_guitar_nylon', group: 'Guitar & bass', release: 0.4 },
  steel: { name: 'Acoustic guitar (steel)', file: 'acoustic_guitar_steel', group: 'Guitar & bass', release: 0.4 },
  eclean: { name: 'Electric guitar (clean)', file: 'electric_guitar_clean', group: 'Guitar & bass', release: 0.3 },
  ejazz: { name: 'Electric guitar (jazz)', file: 'electric_guitar_jazz', group: 'Guitar & bass', release: 0.3 },
  overdrive: { name: 'Electric guitar (overdrive)', file: 'overdriven_guitar', group: 'Guitar & bass', release: 0.25 },
  distortion: { name: 'Electric guitar (distortion)', file: 'distortion_guitar', group: 'Guitar & bass', release: 0.25 },
  fbass: { name: 'Bass guitar (finger)', file: 'electric_bass_finger', group: 'Guitar & bass', release: 0.2 },
  sbass: { name: 'Synth bass', file: 'synth_bass_1', group: 'Guitar & bass', release: 0.15 },
  strings: { name: 'String section', file: 'string_ensemble_1', group: 'Orchestra', release: 0.6 },
  violin: { name: 'Violin', file: 'violin', group: 'Orchestra', release: 0.4 },
  cello: { name: 'Cello', file: 'cello', group: 'Orchestra', release: 0.4 },
  harp: { name: 'Harp', file: 'orchestral_harp', group: 'Orchestra', release: 0.8 },
  choir: { name: 'Choir', file: 'choir_aahs', group: 'Orchestra', release: 0.6 },
  trumpet: { name: 'Trumpet', file: 'trumpet', group: 'Brass & wind', release: 0.2 },
  brass: { name: 'Brass section', file: 'brass_section', group: 'Brass & wind', release: 0.25 },
  sax: { name: 'Alto sax', file: 'alto_sax', group: 'Brass & wind', release: 0.25 },
  flute: { name: 'Flute', file: 'flute', group: 'Brass & wind', release: 0.25 },
  marimba: { name: 'Marimba', file: 'marimba', group: 'Mallets & world', release: 0.5 },
  vibes: { name: 'Vibraphone', file: 'vibraphone', group: 'Mallets & world', release: 0.8 },
  kalimba: { name: 'Kalimba', file: 'kalimba', group: 'Mallets & world', release: 0.6 },
  steeldrum: { name: 'Steel drums', file: 'steel_drums', group: 'Mallets & world', release: 0.5 },
  warmpad: { name: 'Warm pad', file: 'pad_2_warm', group: 'Synth', release: 1 },
  lead: { name: 'Saw lead', file: 'lead_2_sawtooth', group: 'Synth', release: 0.2 },
};
// every other real instrument in the same free FluidR3 set, downloaded only when picked
const MORE_SAMPLED = {
  Keys: [['electric_grand_piano', 'Electric grand piano'], ['honkytonk_piano', 'Honky-tonk piano'], ['electric_piano_2', 'Electric piano (FM)'], ['harpsichord', 'Harpsichord'], ['clavinet', 'Clavinet (funk)'], ['celesta', 'Celesta'], ['music_box', 'Music box'], ['percussive_organ', 'Percussive organ'], ['rock_organ', 'Rock organ'], ['church_organ', 'Church organ'], ['reed_organ', 'Reed organ'], ['accordion', 'Accordion'], ['tango_accordion', 'Tango accordion'], ['harmonica', 'Harmonica']],
  'Guitar & bass': [['electric_guitar_muted', 'Electric guitar (muted)'], ['guitar_harmonics', 'Guitar harmonics'], ['acoustic_bass', 'Upright bass'], ['electric_bass_pick', 'Bass guitar (pick)'], ['fretless_bass', 'Fretless bass'], ['slap_bass_1', 'Slap bass'], ['slap_bass_2', 'Slap bass 2'], ['synth_bass_2', 'Synth bass 2'], ['banjo', 'Banjo']],
  Orchestra: [['viola', 'Viola'], ['contrabass', 'Double bass'], ['tremolo_strings', 'Tremolo strings'], ['pizzicato_strings', 'Pizzicato strings'], ['string_ensemble_2', 'Slow strings'], ['synth_strings_1', 'Synth strings'], ['synth_strings_2', 'Synth strings 2'], ['timpani', 'Timpani'], ['voice_oohs', 'Choir “ooh”'], ['synth_choir', 'Synth choir'], ['orchestra_hit', 'Orchestra hit']],
  'Brass & wind': [['trombone', 'Trombone'], ['tuba', 'Tuba'], ['muted_trumpet', 'Muted trumpet'], ['french_horn', 'French horn'], ['synth_brass_1', 'Synth brass'], ['synth_brass_2', 'Synth brass 2'], ['soprano_sax', 'Soprano sax'], ['tenor_sax', 'Tenor sax'], ['baritone_sax', 'Baritone sax'], ['oboe', 'Oboe'], ['english_horn', 'English horn'], ['bassoon', 'Bassoon'], ['clarinet', 'Clarinet'], ['piccolo', 'Piccolo'], ['recorder', 'Recorder'], ['pan_flute', 'Pan flute'], ['blown_bottle', 'Blown bottle'], ['shakuhachi', 'Shakuhachi'], ['whistle', 'Whistle'], ['ocarina', 'Ocarina']],
  'Mallets & world': [['glockenspiel', 'Glockenspiel'], ['xylophone', 'Xylophone'], ['tubular_bells', 'Tubular bells'], ['dulcimer', 'Dulcimer'], ['sitar', 'Sitar'], ['shamisen', 'Shamisen'], ['koto', 'Koto'], ['bagpipe', 'Bagpipe'], ['fiddle', 'Fiddle'], ['shanai', 'Shehnai'], ['tinkle_bell', 'Tinkle bell'], ['agogo', 'Agogo'], ['steel_drums', 'Steel drums'], ['woodblock', 'Woodblock'], ['taiko_drum', 'Taiko drum'], ['melodic_tom', 'Melodic tom'], ['synth_drum', 'Synth drum']],
  Synth: [['lead_1_square', 'Square lead'], ['lead_3_calliope', 'Calliope lead'], ['lead_4_chiff', 'Chiff lead'], ['lead_5_charang', 'Charang lead'], ['lead_6_voice', 'Voice lead'], ['lead_7_fifths', 'Fifths lead'], ['lead_8_bass__lead', 'Bass + lead'], ['pad_1_new_age', 'New age pad'], ['pad_3_polysynth', 'Polysynth pad'], ['pad_4_choir', 'Choir pad'], ['pad_5_bowed', 'Bowed pad'], ['pad_6_metallic', 'Metallic pad'], ['pad_7_halo', 'Halo pad'], ['pad_8_sweep', 'Sweep pad'], ['fx_1_rain', 'Rain'], ['fx_2_soundtrack', 'Soundtrack'], ['fx_3_crystal', 'Crystal'], ['fx_4_atmosphere', 'Atmosphere'], ['fx_5_brightness', 'Brightness'], ['fx_6_goblins', 'Goblins'], ['fx_7_echoes', 'Echoes'], ['fx_8_scifi', 'Sci-fi']],
  'Sound effects': [['reverse_cymbal', 'Reverse cymbal'], ['guitar_fret_noise', 'Guitar fret noise'], ['breath_noise', 'Breath'], ['seashore', 'Seashore'], ['bird_tweet', 'Bird tweet'], ['telephone_ring', 'Telephone ring'], ['helicopter', 'Helicopter'], ['applause', 'Applause'], ['gunshot', 'Gunshot']],
};
const RELEASE = { Keys: 0.35, 'Guitar & bass': 0.25, Orchestra: 0.5, 'Brass & wind': 0.25, 'Mallets & world': 0.6, Synth: 0.6, 'Sound effects': 0.4 };
for (const [group, list] of Object.entries(MORE_SAMPLED)) for (const [file, name] of list) if (!SAMPLED[file]) SAMPLED[file] = { name, file, group, release: RELEASE[group] };
const sampleBank = new Map(); // id -> Map(midi -> AudioBuffer)
const sampleLoading = new Map();
const NOTE_INDEX = { C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
export const isLoaded = (id) => sampleBank.has(id);

export function loadInstrument(id, onProgress) {
  if (sampleBank.has(id)) return Promise.resolve(sampleBank.get(id));
  if (sampleLoading.has(id)) return sampleLoading.get(id);
  const job = (async () => {
    const def = SAMPLED[id];
    let text = await load(`sf:${def.file}`);
    if (!text) {
      const res = await fetchFirst([`${SF_BASE}${def.file}-mp3.js`, `${SF_RAW}${def.file}-mp3.js`]);
      text = await res.text();
      store(`sf:${def.file}`, text);
    }
    const entries = [...text.matchAll(/"([A-G]b?)(-?\d)":\s*"data:audio\/mp3;base64,([^"]+)"/g)];
    const bank = new Map();
    const ctx = audio();
    let done = 0;
    // every note is decoded, so pitch-shifting stays tiny and natural
    await Promise.all(entries.map(async ([, n, oct, b64]) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      try { bank.set(12 * (Number(oct) + 1) + NOTE_INDEX[n], await ctx.decodeAudioData(bytes.buffer)); } catch { /* skip a bad note */ }
      done += 1;
      onProgress?.(done / entries.length);
    }));
    if (!bank.size) throw new Error('no notes');
    sampleBank.set(id, bank);
    sampleLoading.delete(id);
    return bank;
  })();
  job.catch(() => sampleLoading.delete(id));
  sampleLoading.set(id, job);
  return job;
}

function sampledVoice(id, ctx, out, t, m, v = 0.8) {
  const bank = sampleBank.get(id);
  if (!bank) return piano(ctx, out, t, m, v);
  let best = null;
  for (const k of bank.keys()) if (best === null || Math.abs(k - m) < Math.abs(best - m)) best = k;
  const src = ctx.createBufferSource();
  src.buffer = bank.get(best);
  src.playbackRate.value = 2 ** ((m - best) / 12);
  const g = ctx.createGain();
  const vel = 0.25 + 0.75 * v; // softer touch = quieter
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel, t + 0.004);
  src.connect(g).connect(out);
  src.start(t);
  const rel = SAMPLED[id].release;
  return {
    stop(t2 = ctx.currentTime) {
      const at = Math.max(t2, t + 0.02);
      g.gain.cancelScheduledValues(at);
      g.gain.setValueAtTime(vel, at);
      g.gain.setTargetAtTime(0, at, rel / 3);
      try { src.stop(at + rel + 0.3); } catch { /* already stopped */ }
    },
  };
}
for (const [id, def] of Object.entries(SAMPLED)) INSTRUMENTS[`sf_${id}`] = { name: def.name, group: def.group, sampled: id, on: (c, o, t, m, v) => sampledVoice(id, c, o, t, m, v) };

// Plucked-string guitar made with physics (Karplus–Strong): sounds like a real
// string and needs no download. Each note is computed once and cached.
const ksCache = new Map();
function ksBuffer(sr, m, bright) {
  const key = `${sr}|${m}|${bright}`;
  if (ksCache.has(key)) return ksCache.get(key);
  const f = mtof(m);
  const len = Math.round(sr * Math.min(4, 1.2 + 220 / f));
  const N = Math.max(2, Math.round(sr / f));
  const line = new Float32Array(N);
  for (let i = 0; i < N; i += 1) line[i] = Math.random() * 2 - 1;
  // soften the pluck (like a finger instead of a pick)
  for (let p = 0; p < (bright ? 1 : 3); p += 1) for (let i = 1; i < N; i += 1) line[i] = 0.5 * (line[i] + line[i - 1]);
  const out = new Float32Array(len);
  const decay = 0.996 + Math.min(0.0035, 30 / (f * 400));
  let idx = 0;
  for (let i = 0; i < len; i += 1) {
    const next = (idx + 1) % N;
    const y = line[idx];
    out[i] = y;
    line[idx] = decay * 0.5 * (y + line[next]);
    idx = next;
  }
  // body resonance-ish: tiny pick attack noise
  for (let i = 0; i < Math.min(len, 200); i += 1) out[i] += (Math.random() * 2 - 1) * 0.15 * (1 - i / 200);
  const b = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
  b.copyToChannel(out, 0);
  ksCache.set(key, b);
  return b;
}
function ksGuitar(bright) {
  return (ctx, out, t, m, v = 0.8) => {
    const src = ctx.createBufferSource();
    src.buffer = ksBuffer(ctx.sampleRate, m, bright);
    const body = filt(ctx, 'peaking', 180, 1.2);
    body.gain.value = 4;
    const g = ctx.createGain();
    g.gain.value = 0.55 * (0.3 + 0.7 * v);
    src.connect(body).connect(g).connect(out);
    src.start(t);
    return {
      stop(t2 = ctx.currentTime) {
        const at = Math.max(t2, t + 0.05);
        g.gain.setTargetAtTime(0, at, 0.08);
        try { src.stop(at + 0.5); } catch { /* done */ }
      },
    };
  };
}
INSTRUMENTS.kguitar = { name: 'Guitar (instant, no download)', group: 'Guitar & bass', on: ksGuitar(false) };
INSTRUMENTS.kguitarb = { name: 'Bright guitar (instant)', group: 'Guitar & bass', on: ksGuitar(true) };
for (const id of ['piano', 'epiano', 'pad', 'lead', 'bass', 'bell', 'organ', 'pluck']) INSTRUMENTS[id].group = 'Synth (instant)';

// Grouped <option>s for an instrument picker.
export function instrumentGroups() {
  const groups = {};
  for (const [id, v] of Object.entries(INSTRUMENTS)) (groups[v.group || 'Other'] ||= []).push([id, v.name]);
  return groups;
}

// ------------------------------------------------ pad bank B: FX & musical hits
function subDrop(ctx, out, t, o = {}) {
  const s = osc(ctx, 'sine', 90, t, 1.6);
  s.frequency.exponentialRampToValueAtTime(28, t + 1.4);
  chain(s, shaper(ctx, 1.4), env(ctx, t, 0.9 * (o.vel ?? 1), 1.5, 0.01), out);
}
function impact(ctx, out, t, o = {}) {
  kick(ctx, out, t, { vel: o.vel ?? 1 });
  chain(noise(ctx, t, 2.2), filt(ctx, 'lowpass', 1800), env(ctx, t, 0.5 * (o.vel ?? 1), 2), out);
  subDrop(ctx, out, t, { vel: 0.6 * (o.vel ?? 1) });
}
function reverseCymbal(ctx, out, t, o = {}) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.45 * (o.vel ?? 1), t + 1.2);
  g.gain.linearRampToValueAtTime(0, t + 1.25);
  chain(noise(ctx, t, 1.3), filt(ctx, 'highpass', 4000), g, out);
}
function scratch(ctx, out, t, o = {}) {
  const bp = filt(ctx, 'bandpass', 900, 4);
  bp.frequency.setValueAtTime(400, t);
  bp.frequency.linearRampToValueAtTime(2400, t + 0.08);
  bp.frequency.linearRampToValueAtTime(500, t + 0.16);
  bp.frequency.linearRampToValueAtTime(2000, t + 0.22);
  chain(noise(ctx, t, 0.3), bp, env(ctx, t, 0.9 * (o.vel ?? 1), 0.26, 0.005), out);
}
function airhorn(ctx, out, t, o = {}) {
  const lp = filt(ctx, 'lowpass', 3000);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  for (const [s, e] of [[0, 0.12], [0.16, 0.28], [0.32, 0.9]]) {
    g.gain.setValueAtTime(0.16 * (o.vel ?? 1), t + s);
    g.gain.setValueAtTime(0, t + e);
  }
  for (const f of [466, 470, 587, 698]) osc(ctx, 'sawtooth', f, t, 0.95).connect(lp);
  chain(lp, shaper(ctx, 2), g, out);
}
function strum(ctx, out, t, o = {}) {
  const ch = o.chord || [57, 60, 64];
  const notes = [ch[0] - 12, ch[0], ch[1], ch[2], ch[0] + 12];
  notes.forEach((m, i) => INSTRUMENTS.kguitar.on(ctx, out, t + i * 0.018, m, (o.vel ?? 1) * 0.8).stop(t + 2.5));
}
function pianoChord(ctx, out, t, o = {}) {
  const ch = o.chord || [57, 60, 64];
  for (const m of [ch[0] - 12, ...ch]) INSTRUMENTS.sf_grand.on(ctx, out, t, m, (o.vel ?? 1) * 0.7).stop(t + 2);
}
function brassStab(ctx, out, t, o = {}) {
  const ch = o.chord || [57, 60, 64];
  for (const m of ch) INSTRUMENTS.sf_brass.on(ctx, out, t, m + 12, (o.vel ?? 1) * 0.8).stop(t + 0.3);
}
function slide808(ctx, out, t, o = {}) {
  const f = mtof(o.note ?? 33);
  const s = osc(ctx, 'sine', f, t, 1.4);
  s.frequency.setValueAtTime(f, t + 0.25);
  s.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.45);
  chain(s, shaper(ctx, 2), env(ctx, t, 0.85 * (o.vel ?? 1), 1.3, 0.004), out);
}
function snareRoll(ctx, out, t, o = {}) {
  for (let i = 0; i < 8; i += 1) snare(ctx, out, t + i * 0.06, { vel: (o.vel ?? 1) * (0.35 + i * 0.08) });
}
function sweepDown(ctx, out, t, o = {}) {
  const bp = filt(ctx, 'bandpass', 6000, 3);
  bp.frequency.exponentialRampToValueAtTime(200, t + 1.2);
  chain(noise(ctx, t, 1.3), bp, env(ctx, t, 0.5 * (o.vel ?? 1), 1.2, 0.01), out);
}
function vinyl(ctx, out, t, o = {}) {
  const g = ctx.createGain();
  g.gain.value = 0.12 * (o.vel ?? 1);
  const s = ctx.createBufferSource();
  const len = Math.round(ctx.sampleRate * 2);
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < len; i += 1) d[i] = (Math.random() < 0.0008 ? (Math.random() * 2 - 1) : 0) + (Math.random() * 2 - 1) * 0.02;
  s.buffer = b;
  chain(s, filt(ctx, 'bandpass', 3000, 0.5), g, out);
  s.start(t);
}
function bellHit(ctx, out, t, o = {}) { INSTRUMENTS.bell.on(ctx, out, t, (o.chord?.[0] ?? 57) + 24, (o.vel ?? 1) * 0.8).stop(t + 2); }
function clapStack(ctx, out, t, o = {}) { clap(ctx, out, t, o); snap(ctx, out, t + 0.005, o); snare(ctx, out, t, { vel: (o.vel ?? 1) * 0.4 }); }
function tomRoll(ctx, out, t, o = {}) { [[230, 150], [180, 120], [140, 85], [110, 70]].forEach(([a, b], i) => tom(ctx, out, t + i * 0.09, o, a, b)); }
function glitch(ctx, out, t, o = {}) {
  for (let i = 0; i < 6; i += 1) {
    const s = osc(ctx, 'square', 200 + Math.random() * 2000, t + i * 0.035, 0.03);
    chain(s, env(ctx, t + i * 0.035, 0.12 * (o.vel ?? 1), 0.025), out);
  }
}
PADS.push(
  { name: 'Sub drop', color: '#7c5cff', play: subDrop, bank: 'B' },
  { name: 'Impact', color: '#ff4f6d', play: impact, bank: 'B' },
  { name: 'Reverse cymbal', color: '#6fd3ff', play: reverseCymbal, bank: 'B' },
  { name: 'Scratch', color: '#ffb347', play: scratch, bank: 'B' },
  { name: 'Air horn', color: '#ff6b6b', play: airhorn, bank: 'B' },
  { name: 'Guitar strum', color: '#e0a86b', play: strum, bank: 'B' },
  { name: 'Piano chord', color: '#c9d4ff', play: pianoChord, bank: 'B' },
  { name: 'Brass stab', color: '#ffcf5c', play: brassStab, bank: 'B' },
  { name: '808 slide', color: '#a06bff', play: slide808, bank: 'B' },
  { name: 'Snare roll', color: '#ff9f5a', play: snareRoll, bank: 'B' },
  { name: 'Sweep down', color: '#5fd0c9', play: sweepDown, bank: 'B' },
  { name: 'Vinyl crackle', color: '#b5a48c', play: vinyl, bank: 'B' },
  { name: 'Bell hit', color: '#9be7ff', play: bellHit, bank: 'B' },
  { name: 'Clap stack', color: '#ffe08a', play: clapStack, bank: 'B' },
  { name: 'Tom roll', color: '#ff8fb8', play: tomRoll, bank: 'B' },
  { name: 'Glitch', color: '#7ee0a1', play: glitch, bank: 'B' },
);

// ------------------------------------------------ pad bank C: more kit sounds & percussion
function kickBoom(ctx, out, t, o = {}) {
  const s = osc(ctx, 'sine', 120, t, 1.2);
  s.frequency.exponentialRampToValueAtTime(38, t + 0.25);
  chain(s, shaper(ctx, 1.8), env(ctx, t, o.vel ?? 1, 1.1), out);
}
function kickPunch(ctx, out, t, o = {}) {
  const s = osc(ctx, 'sine', 220, t, 0.3);
  s.frequency.exponentialRampToValueAtTime(55, t + 0.05);
  chain(s, env(ctx, t, o.vel ?? 1, 0.22), out);
  chain(noise(ctx, t, 0.02), filt(ctx, 'bandpass', 4000, 1), env(ctx, t, 0.4 * (o.vel ?? 1), 0.008), out);
}
function kickLofi(ctx, out, t, o = {}) {
  const s = osc(ctx, 'sine', 140, t, 0.4);
  s.frequency.exponentialRampToValueAtTime(48, t + 0.1);
  chain(s, filt(ctx, 'lowpass', 900), shaper(ctx, 3), env(ctx, t, 0.8 * (o.vel ?? 1), 0.3), out);
}
function snareTrap(ctx, out, t, o = {}) {
  chain(noise(ctx, t, 0.15), filt(ctx, 'highpass', 2500), env(ctx, t, 0.6 * (o.vel ?? 1), 0.11), out);
  chain(osc(ctx, 'triangle', 330, t, 0.08), env(ctx, t, 0.3 * (o.vel ?? 1), 0.05), out);
}
function snareLofi(ctx, out, t, o = {}) {
  chain(noise(ctx, t, 0.3), filt(ctx, 'bandpass', 1500, 0.6), filt(ctx, 'lowpass', 4000), env(ctx, t, 0.55 * (o.vel ?? 1), 0.22), out);
}
function rimshot(ctx, out, t, o = {}) { rim(ctx, out, t, o); snare(ctx, out, t, { vel: (o.vel ?? 1) * 0.35 }); }
function tambourine(ctx, out, t, o = {}) {
  for (let i = 0; i < 3; i += 1) chain(noise(ctx, t + i * 0.012, 0.15), filt(ctx, 'bandpass', 8000, 2), env(ctx, t + i * 0.012, 0.25 * (o.vel ?? 1), 0.12), out);
}
function conga(f) {
  return (ctx, out, t, o = {}) => {
    const s = osc(ctx, 'sine', f * 1.4, t, 0.4);
    s.frequency.exponentialRampToValueAtTime(f, t + 0.03);
    chain(s, env(ctx, t, 0.6 * (o.vel ?? 1), 0.3), out);
  };
}
function woodblock(ctx, out, t, o = {}) { chain(osc(ctx, 'sine', 1150, t, 0.1), filt(ctx, 'bandpass', 1150, 8), env(ctx, t, 0.9 * (o.vel ?? 1), 0.06), out); }
function triangleBell(ctx, out, t, o = {}) {
  for (const f of [4200, 6300, 8100]) chain(osc(ctx, 'sine', f, t, 1.5), env(ctx, t, 0.07 * (o.vel ?? 1), 1.4), out);
}
function clave(ctx, out, t, o = {}) { chain(osc(ctx, 'sine', 2500, t, 0.06), env(ctx, t, 0.6 * (o.vel ?? 1), 0.04), out); }
function hatTight(ctx, out, t, o = {}) { chain(noise(ctx, t, 0.03), filt(ctx, 'highpass', 9500), env(ctx, t, 0.35 * (o.vel ?? 1), 0.02), out); }
function hatPedal(ctx, out, t, o = {}) { chain(noise(ctx, t, 0.1), filt(ctx, 'bandpass', 6500, 1.5), env(ctx, t, 0.25 * (o.vel ?? 1), 0.08), out); }
function percPop(ctx, out, t, o = {}) {
  const s = osc(ctx, 'sine', 900, t, 0.1);
  s.frequency.exponentialRampToValueAtTime(400, t + 0.05);
  chain(s, env(ctx, t, 0.5 * (o.vel ?? 1), 0.07), out);
}
PADS.push(
  { name: 'Kick boom (long)', color: '#ff4f6d', play: kickBoom, bank: 'C' },
  { name: 'Kick punchy', color: '#ff6b81', play: kickPunch, bank: 'C' },
  { name: 'Kick lo-fi', color: '#e0707f', play: kickLofi, bank: 'C' },
  { name: 'Snare trap', color: '#ffb347', play: snareTrap, bank: 'C' },
  { name: 'Snare lo-fi', color: '#e8a960', play: snareLofi, bank: 'C' },
  { name: 'Rimshot', color: '#ff8f5a', play: rimshot, bank: 'C' },
  { name: 'Hat tight', color: '#7ee0a1', play: hatTight, bank: 'C' },
  { name: 'Hat pedal', color: '#6cc995', play: hatPedal, bank: 'C' },
  { name: 'Tambourine', color: '#c8f07e', play: tambourine, bank: 'C' },
  { name: 'Conga high', color: '#e3b07a', play: conga(330), bank: 'C' },
  { name: 'Conga low', color: '#c9965f', play: conga(220), bank: 'C' },
  { name: 'Bongo', color: '#f0c48c', play: conga(420), bank: 'C' },
  { name: 'Woodblock', color: '#d9a066', play: woodblock, bank: 'C' },
  { name: 'Triangle', color: '#bfe9ff', play: triangleBell, bank: 'C' },
  { name: 'Clave', color: '#f7d58b', play: clave, bank: 'C' },
  { name: 'Perc pop', color: '#9be7b4', play: percPop, bank: 'C' },
);

// Sound categories (used to group every sound list)
const CATS = {
  Kicks: ['Kick', 'Kick boom (long)', 'Kick punchy', 'Kick lo-fi'],
  'Snares & claps': ['Snare', 'Clap', 'Snap', 'Rim', 'Rimshot', 'Snare trap', 'Snare lo-fi', 'Clap stack'],
  'Hats & cymbals': ['Hi-hat', 'Open hat', 'Hat tight', 'Hat pedal', 'Crash', 'Reverse cymbal', 'Shaker', 'Tambourine'],
  'Bass & 808': ['808 bass', '808 slide', 'Sub drop'],
  Percussion: ['Tom low', 'Tom high', 'Cowbell', 'Conga high', 'Conga low', 'Bongo', 'Woodblock', 'Triangle', 'Clave', 'Perc pop'],
  'Musical hits': ['Chord stab', 'Piano chord', 'Brass stab', 'Guitar strum', 'Bell hit'],
  'FX & transitions': ['Riser FX', 'Laser', 'Impact', 'Scratch', 'Air horn', 'Sweep down', 'Vinyl crackle', 'Glitch'],
  'Rolls & fills': ['Snare roll', 'Tom roll'],
};
// bank D: empty until a clip is chopped into pads (Song → a clip → "Chop to pads")
for (let i = 1; i <= 16; i += 1) PADS.push({ name: `Chop ${i}`, color: ['#ff5d73', '#ffb347', '#7ee0a1', '#5b86ff'][(i - 1) % 4], play: () => {}, bank: 'D', cat: 'Your chops' });
// bank E: real instrument hits (one note of a recorded instrument)
// bank F: real drum hits (single recorded drums from many kits)
// Each downloads the first time its bank is opened (or it is played), then stays in this browser.
const hitBufs = new Map();
const hitJobs = new Map();
function loadHit(file) {
  if (!hitJobs.has(file)) {
    const job = sampleFile(file).then((b) => audio().decodeAudioData(b.slice(0))).then((buf) => { hitBufs.set(file, buf); return buf; });
    job.catch(() => hitJobs.delete(file));
    hitJobs.set(file, job);
  }
  return hitJobs.get(file);
}
const realDrum = (file, gain, fallback) => ({
  load: () => loadHit(file),
  play: (ctx, out, t, o = {}) => {
    const b = hitBufs.get(file);
    if (!b) { loadHit(file).catch(() => {}); fallback(ctx, out, t, o); return; }
    const s = ctx.createBufferSource();
    s.buffer = b;
    const g = ctx.createGain();
    g.gain.value = gain * (o.vel ?? 1);
    chain(s, g, out);
    s.start(t);
  },
});
const realNote = (id, m, len, fallback) => ({
  load: () => loadInstrument(id),
  play: (ctx, out, t, o = {}) => {
    if (!isLoaded(id)) { loadInstrument(id).catch(() => {}); fallback(ctx, out, t, o); return; }
    sampledVoice(id, ctx, out, t, m, o.vel ?? 0.9).stop(t + len);
  },
});
const DS = 'drum-samples/';
PADS.push(
  { name: 'Taiko', color: '#ff6b5a', ...realNote('taiko_drum', 45, 1.2, kickBoom) },
  { name: 'Timpani', color: '#e8875f', ...realNote('timpani', 43, 1.6, kickBoom) },
  { name: 'Orchestra hit', color: '#ffd36b', ...realNote('orchestra_hit', 60, 0.8, stab) },
  { name: 'Steel drum', color: '#5fd0c9', ...realNote('steel_drums', 64, 0.8, triangleBell) },
  { name: 'Agogo', color: '#f7c873', ...realNote('agogo', 70, 0.5, cowbell) },
  { name: 'Woodblock (real)', color: '#d9a066', ...realNote('woodblock', 72, 0.3, woodblock) },
  { name: 'Melodic tom', color: '#ff7aa8', ...realNote('melodic_tom', 50, 0.8, (c, o, t, v) => tom(c, o, t, v, 160, 100)) },
  { name: 'Synth drum', color: '#c39bff', ...realNote('synth_drum', 48, 0.8, kickPunch) },
  { name: 'Pizzicato', color: '#8ea6ff', ...realNote('pizzicato_strings', 57, 0.6, stab) },
  { name: 'Tubular bell', color: '#bfe9ff', ...realNote('tubular_bells', 72, 2.5, bellHit) },
  { name: 'Tinkle bell', color: '#d6f0ff', ...realNote('tinkle_bell', 84, 1.2, triangleBell) },
  { name: 'Reverse cymbal (real)', color: '#8fd3ff', ...realNote('reverse_cymbal', 60, 2.2, reverseCymbal) },
  { name: 'Gunshot', color: '#ff4f4f', ...realNote('gunshot', 60, 1, impact) },
  { name: 'Applause', color: '#ffe08a', ...realNote('applause', 60, 2.5, vinyl) },
  { name: 'Bird tweet', color: '#9be7b4', ...realNote('bird_tweet', 84, 1, zap) },
  { name: 'Phone ring', color: '#ffb347', ...realNote('telephone_ring', 72, 1.5, zap) },
);
for (const p of PADS.slice(-16)) { p.bank = 'E'; p.cat = 'Real instrument hits'; }
PADS.push(
  { name: 'Kick acoustic', color: '#ff4f6d', ...realDrum(`${DS}acoustic-kit/kick.wav`, 1, kick) },
  { name: 'Kick studio', color: '#ff6b81', ...realDrum(`${DS}Kit8/kick.wav`, 1, kickPunch) },
  { name: 'Kick FM', color: '#e0707f', ...realDrum(`${DS}4OP-FM/kick.wav`, 1, kickBoom) },
  { name: 'Kick breakbeat', color: '#ff8f9e', ...realDrum(`${DS}breakbeat9/kick.wav`, 1, kickLofi) },
  { name: 'Snare acoustic', color: '#ffb347', ...realDrum(`${DS}acoustic-kit/snare.wav`, 0.9, snare) },
  { name: 'Snare live room', color: '#ffc46b', ...realDrum(`${DS}Kit3/snare.wav`, 0.9, snare) },
  { name: 'Snare breakbeat', color: '#e8a960', ...realDrum(`${DS}breakbeat8/snare.wav`, 0.9, snareLofi) },
  { name: 'Snare 80s machine', color: '#ffd36b', ...realDrum(`${DS}LINN/snare.wav`, 0.9, snareTrap) },
  { name: 'Hat acoustic', color: '#7ee0a1', ...realDrum(`${DS}acoustic-kit/hihat.wav`, 0.6, hatTight) },
  { name: 'Hat compact machine', color: '#6cc995', ...realDrum(`${DS}KPR77/hihat.wav`, 0.6, hatTight) },
  { name: 'Hat breakbeat', color: '#9be7b4', ...realDrum(`${DS}breakbeat13/hihat.wav`, 0.6, hatPedal) },
  { name: 'Hat techno', color: '#5fd0c9', ...realDrum(`${DS}Techno/hihat.wav`, 0.6, hatTight) },
  { name: 'Tom high acoustic', color: '#ff9ec2', ...realDrum(`${DS}acoustic-kit/tom1.wav`, 0.85, (c, o, t, v) => tom(c, o, t, v, 230, 150)) },
  { name: 'Tom mid acoustic', color: '#ff8ab4', ...realDrum(`${DS}acoustic-kit/tom2.wav`, 0.85, (c, o, t, v) => tom(c, o, t, v, 180, 120)) },
  { name: 'Tom low acoustic', color: '#ff7aa8', ...realDrum(`${DS}acoustic-kit/tom3.wav`, 0.85, (c, o, t, v) => tom(c, o, t, v, 140, 85)) },
  { name: 'Tom rhythm box', color: '#e88fb0', ...realDrum(`${DS}CR78/tom1.wav`, 0.85, (c, o, t, v) => tom(c, o, t, v, 200, 140)) },
);
for (const p of PADS.slice(-16)) { p.bank = 'F'; p.cat = 'Real drum hits'; }
// downloads every sound of a 16-pad bank (call when the bank is opened)
export function loadPadBank(base) {
  return Promise.allSettled(PADS.slice(base, base + 16).map((p) => p.load?.()).filter(Boolean));
}
for (const p of PADS) p.cat = p.cat || Object.keys(CATS).find((c) => CATS[c].includes(p.name)) || 'Other';

// ------------------------------------------------------------- mastering
// "Master my song": glue compression, a touch of air, loudness to about
// -14 LUFS (the level streaming services play at) and a true-peak-safe
// limiter at -1 dBFS so it is loud but never distorts.
function loudnessDb(chans, sr) {
  const block = Math.round(sr * 0.4);
  const hop = Math.round(block / 4);
  const levels = [];
  for (let o = 0; o + block <= chans[0].length; o += hop) {
    let s = 0;
    for (const d of chans) for (let i = o; i < o + block; i += 2) s += d[i] * d[i];
    levels.push(s / ((block / 2) * chans.length));
  }
  const abs = levels.filter((l) => l > 1e-7); // ignore silence (-70)
  if (!abs.length) return -70;
  const mean = abs.reduce((a, b) => a + b, 0) / abs.length;
  const rel = abs.filter((l) => l > mean * 0.1); // relative gate (-10 dB)
  const m = rel.reduce((a, b) => a + b, 0) / (rel.length || 1);
  return 10 * Math.log10(m);
}
export async function masterBuffer(buf, { target = -14, ceiling = -1 } = {}) {
  const sr = buf.sampleRate;
  const ctx = offline(buf.duration, sr);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const hp = filt(ctx, 'highpass', 28, 0.7);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20; comp.knee.value = 10; comp.ratio.value = 2.5; comp.attack.value = 0.02; comp.release.value = 0.25;
  const air = filt(ctx, 'highshelf', 10000, 0.7);
  air.gain.value = 1.5;
  src.connect(hp).connect(comp).connect(air).connect(ctx.destination);
  src.start();
  const glued = await ctx.startRendering();
  const chans = Array.from({ length: glued.numberOfChannels }, (_, c) => glued.getChannelData(c));
  const lufs = loudnessDb(chans, sr);
  const gain = 10 ** (Math.min(18, target - lufs) / 20);
  const ceil = 10 ** (ceiling / 20);
  const n = chans[0].length;
  // limiter gain curve: never above the ceiling, smooth attack (5 ms look-ahead) and release (120 ms)
  const g = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let p = 0;
    for (const d of chans) p = Math.max(p, Math.abs(d[i] * gain));
    g[i] = p > ceil ? ceil / p : 1;
  }
  const att = 1 / Math.round(sr * 0.005);
  const rel = 1 / Math.round(sr * 0.12);
  for (let i = n - 2; i >= 0; i -= 1) g[i] = Math.min(g[i], g[i + 1] + att);
  for (let i = 1; i < n; i += 1) g[i] = Math.min(g[i], g[i - 1] + rel);
  const out = new AudioBuffer({ length: n, numberOfChannels: chans.length, sampleRate: sr });
  chans.forEach((d, c) => {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i += 1) o[i] = Math.max(-ceil, Math.min(ceil, d[i] * gain * g[i]));
    out.copyToChannel(o, c);
  });
  return { buffer: out, before: lufs, after: target };
}

// Per-track tone: bass / middle / treble (dB) and compression (0..1).
export function trackTone(ctx, { eqLow = 0, eqMid = 0, eqHigh = 0, comp = 0 } = {}) {
  const low = filt(ctx, 'lowshelf', 120, 0.7); low.gain.value = eqLow;
  const mid = filt(ctx, 'peaking', 1000, 0.8); mid.gain.value = eqMid;
  const high = filt(ctx, 'highshelf', 7000, 0.7); high.gain.value = eqHigh;
  low.connect(mid).connect(high);
  let output = high;
  if (comp > 0) {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -8 - comp * 28; c.ratio.value = 1.5 + comp * 6; c.attack.value = 0.006; c.release.value = 0.18; c.knee.value = 6;
    const makeup = ctx.createGain();
    makeup.gain.value = 1 + comp * 1.2;
    high.connect(c).connect(makeup);
    output = makeup;
  }
  return { input: low, output };
}

// ------------------------------------------------------- MP3 + ZIP export
// MP3 encoder (lamejs, LGPL) loaded from the CDN only when first needed.
let lamePromise = null;
function loadLame() {
  if (window.lamejs) return Promise.resolve(window.lamejs);
  if (!lamePromise) {
    lamePromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js';
      s.onload = () => (window.lamejs ? resolve(window.lamejs) : reject(new Error('MP3 encoder did not load')));
      s.onerror = () => { lamePromise = null; reject(new Error('Could not download the MP3 encoder (offline?)')); };
      document.head.append(s);
    });
  }
  return lamePromise;
}
export async function encodeMp3(buffer, kbps = 256, onProgress) {
  const lame = await loadLame();
  let buf = buffer;
  if (![32000, 44100, 48000].includes(buf.sampleRate)) {
    const ctx = offline(buf.duration, 44100);
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(ctx.destination);
    s.start();
    buf = await ctx.startRendering();
  }
  const ch = Math.min(2, buf.numberOfChannels);
  const enc = new lame.Mp3Encoder(ch, buf.sampleRate, kbps);
  const toInt = (f) => { const out = new Int16Array(f.length); for (let i = 0; i < f.length; i += 1) { const s = Math.max(-1, Math.min(1, f[i])); out[i] = s < 0 ? s * 0x8000 : s * 0x7fff; } return out; };
  const left = toInt(buf.getChannelData(0));
  const right = ch > 1 ? toInt(buf.getChannelData(1)) : null;
  const parts = [];
  const block = 1152 * 40;
  for (let i = 0; i < left.length; i += block) {
    const l = left.subarray(i, i + block);
    const data = right ? enc.encodeBuffer(l, right.subarray(i, i + block)) : enc.encodeBuffer(l);
    if (data.length) parts.push(new Uint8Array(data));
    if ((i / block) % 20 === 0) { onProgress?.(i / left.length); await pause(); }
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: 'audio/mpeg' });
}

// Tiny ZIP writer (files stored as-is) for "Download stems".
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export async function makeZip(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, blob } of files) {
    const data = new Uint8Array(await blob.arrayBuffer());
    const fname = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(8, 0, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, fname.length, true);
    chunks.push(local.buffer, fname, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true);
    cd.setUint16(28, fname.length, true); cd.setUint32(42, offset, true);
    central.push(cd.buffer, fname);
    offset += 30 + fname.length + data.length;
  }
  const cdSize = central.reduce((n, b) => n + (b.byteLength ?? b.length), 0);
  const endRec = new DataView(new ArrayBuffer(22));
  endRec.setUint32(0, 0x06054b50, true); endRec.setUint16(8, files.length, true); endRec.setUint16(10, files.length, true);
  endRec.setUint32(12, cdSize, true); endRec.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, endRec.buffer], { type: 'application/zip' });
}

// ============================================================ music helpers
// The note `deg` scale steps away from an in-key note m (deg 2 = a 3rd, 4 = a 5th, 7 = an octave).
export function diatonic(m, key, scale, deg) {
  const steps = SCALES[scale] || SCALES.minor;
  const rel = Math.round(m) - key;
  const oct = Math.floor(rel / 12);
  const pc = rel - oct * 12;
  let i = steps.indexOf(pc);
  if (i < 0) { i = 0; for (let j = 0; j < steps.length; j += 1) if (steps[j] < pc) i = j; }
  const total = i + deg;
  const o2 = oct + Math.floor(total / 7);
  return key + o2 * 12 + steps[((total % 7) + 7) % 7];
}

// Groove for note clips (piano roll): swing pushes every 2nd 16th note late (like the
// Beat maker), humanize adds tiny timing and loudness differences, like a real player.
// Deterministic (same notes → same result), so the song sounds the same every time.
const hashRand = (i, seed) => { const x = Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453; return x - Math.floor(x); };
export function grooveNotes(notes, { swing = 0, human = 0, bpm = 90, seed = 1 } = {}) {
  if (!swing && !human) return notes;
  const s16 = 60 / bpm / 4;
  return notes.map((n, i) => {
    let t = n.t;
    const k = Math.round(t / s16);
    if (swing && k % 2 === 1 && Math.abs(t - k * s16) < s16 * 0.25) t += swing * s16;
    let v = n.v ?? 0.8;
    if (human) {
      t += (hashRand(i, seed) - 0.5) * 2 * human * 0.022;
      v *= 1 - human * 0.35 * hashRand(i + 999, seed);
    }
    return { ...n, t: Math.max(0, t), v };
  });
}
// the same idea for one Beat maker hit: a small delay (s) and a loudness factor
export function grooveStep(abs, row, human) {
  if (!human) return { dt: 0, k: 1 };
  return { dt: hashRand(abs * 17 + row, 3) * human * 0.02, k: 1 - human * 0.3 * hashRand(abs * 31 + row, 7) };
}

// Sidechain "pump": the volume dips on every beat and swells back, as if the kick
// pushed the sound down. depth 0..1. Scheduled on a gain parameter from song time `from`.
export function schedulePump(param, { depth, from, when, until, beat }) {
  if (!depth) return;
  const n = 48;
  const len = beat * 0.92;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = i / (n - 1);
    curve[i] = x < 0.04 ? 1 - depth * (x / 0.04) : 1 - depth * (1 - (x - 0.04) / 0.96) ** 2.2;
  }
  param.setValueAtTime(1, when);
  for (let k = Math.ceil(from / beat - 1e-6), c = 0; k * beat < until && c < 6000; k += 1, c += 1) {
    const at = when + (k * beat - from);
    if (at < when) continue;
    try { param.setValueCurveAtTime(curve, at, len); } catch { /* overlapping event: skip it */ }
  }
}

// ---- fit a sample to the song: change its pitch (semitones) and its tempo
function resample(buf, r) {
  const len = Math.max(1, Math.round(buf.length / r));
  const out = new AudioBuffer({ length: len, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c += 1) {
    const x = buf.getChannelData(c);
    const y = out.getChannelData(c);
    for (let i = 0; i < len; i += 1) { const p = i * r; const i0 = Math.floor(p); const f = p - i0; const a = x[i0] || 0; y[i] = a + ((x[i0 + 1] || 0) - a) * f; }
  }
  return out;
}
// WSOLA time-stretch: output length = input × factor, same pitch.
export async function stretchBuffer(buf, factor, onProgress) {
  if (Math.abs(factor - 1) < 0.002) return buf;
  const sr = buf.sampleRate;
  const N = Math.round(sr * 0.046) & ~3;
  const Hs = N / 2;
  const Ha = Hs / factor;
  const delta = Math.round(sr * 0.012);
  const outLen = Math.max(1, Math.round(buf.length * factor));
  const chs = buf.numberOfChannels;
  const xs = Array.from({ length: chs }, (_, c) => buf.getChannelData(c));
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < chs; c += 1) for (let i = 0; i < buf.length; i += 1) mono[i] += xs[c][i] / chs;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i += 1) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const out = new AudioBuffer({ length: outLen, numberOfChannels: chs, sampleRate: sr });
  const ys = Array.from({ length: chs }, (_, c) => out.getChannelData(c));
  let prev = 0; // where the last frame was read from
  const frames = Math.ceil(outLen / Hs);
  for (let k = 0; k < frames; k += 1) {
    const ideal = Math.round(k * Ha);
    let best = ideal;
    if (k > 0) {
      // the spot near `ideal` that best continues the previous frame (no phasing / clicks)
      const nat = prev + Hs;
      let bestScore = -Infinity;
      for (let d = -delta; d <= delta; d += 4) {
        const cand = ideal + d;
        if (cand < 0 || cand + N >= buf.length) continue;
        let s = 0;
        for (let i = 0; i < N; i += 8) { const a = nat + i; if (a >= buf.length) break; s += mono[a] * mono[cand + i]; }
        if (s > bestScore) { bestScore = s; best = cand; }
      }
    }
    best = Math.max(0, Math.min(buf.length - 1, best));
    const o = k * Hs;
    for (let c = 0; c < chs; c += 1) {
      const x = xs[c];
      const y = ys[c];
      for (let i = 0; i < N; i += 1) { const di = o + i; if (di >= outLen) break; const si = best + i; if (si >= x.length) break; y[di] += x[si] * win[i]; }
    }
    prev = best;
    if (k % 60 === 0) { onProgress?.(k / frames); await pause(); }
  }
  onProgress?.(1);
  return out;
}
// tempoRatio = songBpm / sampleBpm (> 1 = faster). semis = pitch change.
export async function fitBuffer(buf, { tempoRatio = 1, semis = 0 } = {}, onProgress) {
  const r = 2 ** (semis / 12);
  const shifted = semis ? resample(buf, r) : buf;
  return stretchBuffer(shifted, r / tempoRatio, onProgress);
}

// ---- loudness (LUFS, the way streaming services measure it) and tonal balance
export async function measureLoudness(buf) {
  const sr = buf.sampleRate;
  const ctx = new OfflineAudioContext(buf.numberOfChannels, buf.length, sr);
  const s = ctx.createBufferSource();
  s.buffer = buf;
  const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 1500; shelf.gain.value = 4;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;
  s.connect(shelf).connect(hp).connect(ctx.destination);
  s.start();
  const k = await ctx.startRendering();
  const block = Math.round(sr * 0.4);
  const hop = Math.round(sr * 0.1);
  const blocks = [];
  for (let o = 0; o + block <= k.length; o += hop) {
    let z = 0;
    for (let c = 0; c < k.numberOfChannels; c += 1) { const d = k.getChannelData(c); let sq = 0; for (let i = o; i < o + block; i += 2) sq += d[i] * d[i]; z += sq / (block / 2); }
    blocks.push(z);
  }
  const lk = (z) => -0.691 + 10 * Math.log10(z || 1e-12);
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c += 1) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i += 1) { const v = Math.abs(d[i]); if (v > peak) peak = v; } }
  const peakDb = 20 * Math.log10(peak || 1e-6);
  const abs = blocks.filter((z) => lk(z) > -70);
  if (!abs.length) return { lufs: -70, peak: peakDb };
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const rel = lk(mean(abs)) - 10;
  const gated = abs.filter((z) => lk(z) > rel);
  return { lufs: lk(mean(gated.length ? gated : abs)), peak: peakDb };
}
export const BANDS = [40, 80, 160, 315, 630, 1250, 2500, 5000, 10000, 16000];
// level of each octave band in dB, relative to the average of all bands, so a quiet and
// a loud song can be compared for "more bass / fewer highs"
export async function bandBalance(buf) {
  const sr = buf.sampleRate;
  const N = 4096;
  const d = buf.getChannelData(0);
  const d2 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : d;
  const step = Math.max(N, Math.floor(buf.length / 160));
  const sum = new Float64Array(BANDS.length);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const bandOf = new Int8Array(N / 2).fill(-1);
  for (let b = 1; b < N / 2; b += 1) {
    const f = (b * sr) / N;
    if (f < BANDS[0] / Math.SQRT2) continue;
    bandOf[b] = BANDS.findIndex((c) => f < c * Math.SQRT2);
  }
  let frames = 0;
  for (let o = 0; o + N < buf.length; o += step) {
    for (let i = 0; i < N; i += 1) { re[i] = ((d[o + i] + d2[o + i]) / 2) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); im[i] = 0; }
    fft(re, im);
    for (let b = 1; b < N / 2; b += 1) { const bi = bandOf[b]; if (bi >= 0) sum[bi] += re[b] * re[b] + im[b] * im[b]; }
    frames += 1;
    if (frames % 20 === 0) await pause();
  }
  const db = Array.from(sum, (v) => 10 * Math.log10(v / Math.max(1, frames) + 1e-12));
  const avg = db.reduce((a, b) => a + b, 0) / db.length;
  return db.map((v) => v - avg);
}

// ------------------------------------------------ vocal chain: de-esser, phrase ends, pitch line
// Pitch over time for a recording, for karaoke practice: { f0 (Hz, 0 = no note), step (s), start (s) }
export async function pitchContour(buffer, onProgress) {
  const n = buffer.length;
  const x = new Float32Array(n);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i += 1) x[i] += d[i] / buffer.numberOfChannels; }
  const { f0, hop, offset } = await pitchTrack(x, buffer.sampleRate, onProgress);
  return { f0, step: hop / buffer.sampleRate, start: offset / buffer.sampleRate };
}

// Splits a signal into below / above `hz`: a steep low band (Butterworth run twice) and the
// rest as the top band, so the two always add back up to exactly the original.
function lr4(d, sr, hz) {
  const lo = new Float32Array(d.length);
  const w = Math.tan((Math.PI * hz) / sr);
  const k = Math.SQRT2;
  // 2nd-order Butterworth low-pass (bilinear), run twice = Linkwitz-Riley 4th order
  const n0 = (w * w) / (1 + k * w + w * w);
  const a1 = (2 * (w * w - 1)) / (1 + k * w + w * w);
  const a2 = (1 - k * w + w * w) / (1 + k * w + w * w);
  const pass = (src, dst) => {
    let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
    for (let i = 0; i < src.length; i += 1) {
      const x0 = src[i];
      const y = n0 * (x0 + 2 * x1 + x2) - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x0; y2 = y1; y1 = y; dst[i] = y;
    }
  };
  pass(d, lo);
  pass(lo, lo);
  // the top band = everything the low band isn't (adds back up perfectly when left untouched)
  const hi = new Float32Array(d.length);
  for (let i = 0; i < d.length; i += 1) hi[i] = d[i] - lo[i];
  return { lo, hi };
}

// De-esser: turns down harsh "s / sh / t" sounds. Watches the top band (above ~5.5 kHz) and
// lowers only it, only when it jumps above the rest of the voice. amount 0..1.
export function deEss(buffer, amount = 0.5) {
  if (amount <= 0) return buffer;
  const sr = buffer.sampleRate;
  const out = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: sr });
  const att = 1 - Math.exp(-1 / (0.0015 * sr));
  const rel = 1 - Math.exp(-1 / (0.06 * sr));
  const ratio = 1.2 + amount * 0.6; // how much louder than the body the top may get before it is turned down
  const maxCut = 0.2 + 0.8 * (1 - amount); // never cut more than this (0.2 = -14 dB at full)
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const d = buffer.getChannelData(c);
    const { lo, hi } = lr4(d, sr, 5500);
    const y = new Float32Array(d.length);
    let eh = 0; let el = 0; let g = 1;
    for (let i = 0; i < d.length; i += 1) {
      const ah = Math.abs(hi[i]); const al = Math.abs(lo[i]);
      eh += (ah > eh ? att : rel) * (ah - eh);
      el += (al > el ? att : rel) * (al - el);
      // sibilant when the top band is close to (or above) the body of the voice
      const over = eh / (el * 0.35 * ratio + 1e-5);
      const want = over > 1 ? Math.max(maxCut, 1 / over ** (0.5 + amount)) : 1;
      g += (want < g ? 0.02 : 0.002) * (want - g);
      y[i] = lo[i] + hi[i] * g;
    }
    out.copyToChannel(y, c);
  }
  return out;
}

// Where sung phrases end (song-clip times in seconds): sound for at least 0.35 s, then at
// least 0.25 s of quiet. Used for delay throws (an echo on the last word of each line).
export function phraseEnds(buffer, offset = 0, dur = buffer.duration) {
  const sr = buffer.sampleRate;
  const d = buffer.getChannelData(0);
  const hop = Math.round(sr * 0.01);
  const a = Math.floor(offset * sr);
  const b = Math.min(d.length, Math.floor((offset + dur) * sr));
  const env = [];
  for (let o = a; o < b; o += hop) { let s = 0; for (let j = o; j < Math.min(b, o + hop); j += 1) s += d[j] * d[j]; env.push(Math.sqrt(s / hop)); }
  if (!env.length) return [];
  const peak = Math.max(...env);
  const thr = Math.max(peak * 0.1, 0.003);
  const ends = [];
  let run = 0; let quiet = 0; let last = -1;
  for (let k = 0; k < env.length; k += 1) {
    if (env[k] > thr) { run += 1; quiet = 0; last = k; }
    else {
      quiet += 1;
      if (quiet === 25 && run >= 35 && last >= 0) { ends.push((last + 1) * 0.01); run = 0; }
      if (quiet > 25) run = 0;
    }
  }
  if (run >= 35 && last >= 0) ends.push((last + 1) * 0.01);
  return ends;
}
