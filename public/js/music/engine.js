// Music Studio sound engine: drum pads, instruments, voice effects, auto-tune,
// pitch detection (tuner) and WAV export. Everything is made with the Web Audio
// API, so no sound files have to be downloaded.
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
export function audio() {
  if (!liveCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    liveCtx = new Ctx({ latencyHint: 'interactive' });
    liveOut = makeOut(liveCtx);
  }
  if (liveCtx.state === 'suspended') liveCtx.resume();
  return liveCtx;
}
export const liveMaster = () => { audio(); return liveOut; };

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
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  for (const d of [0, 0.011, 0.022]) {
    g.gain.setValueAtTime(0.7 * v, t + d);
    g.gain.exponentialRampToValueAtTime(0.08, t + d + 0.01);
  }
  g.gain.setValueAtTime(0.6 * v, t + 0.033);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  chain(noise(ctx, t, 0.25), filt(ctx, 'bandpass', 1400, 0.9), g, out);
}
function hat(ctx, out, t, o = {}, decay) {
  chain(noise(ctx, t, decay + 0.05), filt(ctx, 'highpass', 7500), env(ctx, t, 0.3 * (o.vel ?? 1), decay), out);
}
function bass808(ctx, out, t, o = {}) {
  const f = mtof(o.note ?? 33);
  const s = osc(ctx, 'sine', f * 1.6, t, 1.3);
  s.frequency.exponentialRampToValueAtTime(f, t + 0.05);
  chain(s, shaper(ctx, 1.6), env(ctx, t, 0.85 * (o.vel ?? 1), o.len ?? 1.1, 0.004), out);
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
const irCache = new WeakMap();
function reverbIR(ctx, seconds = 2.4) {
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

// Ready-made sounds for a voice (or any track). `shift` = semitones, done when the clip is prepared.
export const VOICE_FX = {
  clean: { name: 'Clean (no effect)' },
  studio: { name: 'Studio vocal (start here)', hp: 90, eq: [['peaking', 3000, 3], ['highshelf', 9000, 2]], comp: true, reverb: 0.14 },
  pop: { name: 'Bright pop', hp: 120, eq: [['highshelf', 8000, 5], ['peaking', 250, -3]], comp: true, reverb: 0.2, echo: 0.12 },
  warm: { name: 'Warm R&B', hp: 70, eq: [['lowshelf', 220, 3], ['highshelf', 8000, -2]], comp: true, reverb: 0.22 },
  rap: { name: 'Rap / punchy', hp: 110, eq: [['peaking', 2500, 4], ['peaking', 400, -3]], comp: true, drive: 1.4, reverb: 0.06 },
  hall: { name: 'Big hall (reverb)', hp: 90, comp: true, reverb: 0.5, irLen: 3.5 },
  echo: { name: 'Echo', hp: 90, comp: true, echo: 0.35, reverb: 0.1 },
  double: { name: 'Doubled / wide', hp: 90, comp: true, double: true, reverb: 0.15 },
  deep: { name: 'Deep voice', hp: 60, comp: true, shift: -5, reverb: 0.1 },
  high: { name: 'High / chipmunk', hp: 120, comp: true, shift: 6, reverb: 0.1 },
  robot: { name: 'Robot', robot: 70, comp: true, reverb: 0.12 },
  telephone: { name: 'Telephone', hp: 450, lp: 3200, drive: 2.5, comp: true },
  radio: { name: 'Old radio', bp: 1700, drive: 3, comp: true, reverb: 0.05 },
  lofi: { name: 'Lo-fi', hp: 150, lp: 4000, drive: 1.8, comp: true, reverb: 0.18 },
  stadium: { name: 'Stadium / live', hp: 100, comp: true, reverb: 0.45, irLen: 4, echo: 0.2, echoTime: 0.42 },
  slap: { name: 'Slapback (50s)', hp: 120, comp: true, echo: 0.4, echoTime: 0.11, echoFb: 0.1 },
  airy: { name: 'Airy / whisper', hp: 300, eq: [['highshelf', 7000, 8], ['peaking', 2500, 2]], comp: true, reverb: 0.25 },
  grit: { name: 'Gritty / distorted', hp: 150, eq: [['peaking', 1800, 5]], drive: 5, comp: true, reverb: 0.08 },
  megaphone: { name: 'Megaphone', hp: 700, lp: 2600, drive: 6, comp: true },
  underwater: { name: 'Underwater', lp: 550, comp: true, double: true, reverb: 0.3 },
  space: { name: 'Space / dreamy', hp: 120, comp: true, reverb: 0.6, irLen: 5, echo: 0.35, echoTime: 0.5, echoFb: 0.55 },
  vintage: { name: 'Vintage soul', bp: 1500, drive: 1.6, comp: true, echo: 0.25, echoTime: 0.14, echoFb: 0.2, reverb: 0.12 },
  demon: { name: 'Demon', hp: 50, comp: true, shift: -12, drive: 2, reverb: 0.2 },
  alien: { name: 'Alien', robot: 140, comp: true, shift: 5, reverb: 0.2 },
  trap: { name: 'Trap vocal (pair with Hard auto-tune)', hp: 130, eq: [['highshelf', 8000, 4], ['peaking', 3000, 3]], comp: true, double: true, echo: 0.18, echoTime: 0.3, reverb: 0.15 },
};

export function voiceChain(ctx, id) {
  const p = VOICE_FX[id] || VOICE_FX.clean;
  const input = ctx.createGain();
  const output = ctx.createGain();
  let node = input;
  const add = (n) => { node.connect(n); node = n; };
  if (p.hp) add(filt(ctx, 'highpass', p.hp));
  if (p.bp) add(filt(ctx, 'bandpass', p.bp, 1.2));
  if (p.lp) add(filt(ctx, 'lowpass', p.lp));
  for (const [type, freq, gain] of p.eq || []) { const f = filt(ctx, type, freq, 0.8); f.gain.value = gain; add(f); }
  if (p.drive) add(shaper(ctx, p.drive));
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
  if (p.comp) {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -22; c.ratio.value = 4; c.attack.value = 0.005; c.release.value = 0.15;
    add(c);
    const makeup = ctx.createGain();
    makeup.gain.value = 1.6;
    add(makeup);
  }
  node.connect(output);
  if (p.double) {
    for (const [ms, pan] of [[17, -0.7], [26, 0.7]]) {
      const d = ctx.createDelay(0.1);
      d.delayTime.value = ms / 1000;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.3 + ms / 100;
      const depth = ctx.createGain();
      depth.gain.value = 0.002;
      lfo.connect(depth).connect(d.delayTime);
      lfo.start();
      const pn = ctx.createStereoPanner();
      pn.pan.value = pan;
      const g = ctx.createGain();
      g.gain.value = 0.55;
      node.connect(d).connect(g).connect(pn).connect(output);
    }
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
    conv.buffer = reverbIR(ctx, p.irLen || 2.2);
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
    conv.buffer = reverbIR(ctx, 2.8);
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
export const TUNE_STYLES = {
  off: { name: 'Off' },
  natural: { name: 'Natural (subtle)', amount: 0.7, speed: 0.09 },
  strong: { name: 'Strong (pop)', amount: 1, speed: 0.03 },
  robotic: { name: 'Hard / robotic (rap & trap)', amount: 1, speed: 0 },
};

// Pitch-corrects (and/or shifts) a recording, keeping its length and timing.
// Uses TD-PSOLA: short sound grains, one per voice cycle, are re-spaced to the new pitch.
export async function processVoice(buffer, { key = 9, scale = 'minor', style = 'off', shift = 0, onProgress } = {}) {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const x = new Float32Array(len);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < len; i += 1) x[i] += d[i] / buffer.numberOfChannels;
  }
  const cfg = TUNE_STYLES[style] || TUNE_STYLES.off;
  const amount = cfg.amount || 0;
  const { f0, hop, offset } = await pitchTrack(x, sr, onProgress);
  const frames = f0.length;
  const semis = new Float32Array(frames);
  const alpha = cfg.speed ? 1 - Math.exp(-(hop / sr) / cfg.speed) : 1;
  let cur = shift;
  for (let f = 0; f < frames; f += 1) {
    if (f0[f] > 0) {
      const m = ftom(f0[f]);
      const target = amount ? snapToScale(m + shift, key, scale) : m + shift;
      const want = shift + amount * (target - (m + shift));
      cur += alpha * (want - cur);
    } else cur = shift;
    semis[f] = cur;
  }
  const frameAt = (s) => Math.min(frames - 1, Math.max(0, Math.round((s - offset) / hop)));
  const UNV = Math.round(sr * 0.006);

  // analysis marks: one per voice cycle, placed on the waveform peaks
  const marks = [];
  for (let m = 0; m < len;) {
    const fr = frameAt(m);
    const P = f0[fr] > 0 ? sr / f0[fr] : UNV;
    let pos = m;
    if (f0[fr] > 0 && marks.length) {
      const r = Math.round(P * 0.3);
      let best = -Infinity;
      for (let i = Math.max(0, m - r); i < Math.min(len, m + r); i += 1) if (x[i] > best) { best = x[i]; pos = i; }
    }
    marks.push({ pos, P });
    m = pos + Math.max(16, Math.round(P));
  }

  const y = new Float32Array(len);
  let mi = 0;
  let count = 0;
  for (let ts = 0; ts < len;) {
    const fr = frameAt(ts);
    const voiced = f0[fr] > 0;
    const ratio = voiced ? 2 ** (semis[fr] / 12) : 1;
    while (mi < marks.length - 1 && Math.abs(marks[mi + 1].pos - ts) <= Math.abs(marks[mi].pos - ts)) mi += 1;
    const mk = marks[mi];
    const L = Math.max(8, Math.round(mk.P));
    const Pout = (voiced ? sr / f0[fr] : UNV) / ratio;
    const gain = Math.min(2, Pout / L);
    const base = Math.round(ts) - L;
    for (let k = 0; k < 2 * L; k += 1) {
      const src = mk.pos - L + k;
      const dst = base + k;
      if (src < 0 || src >= len || dst < 0 || dst >= len) continue;
      y[dst] += x[src] * (0.5 - 0.5 * Math.cos((Math.PI * k) / L)) * gain;
    }
    ts += Math.max(8, Pout);
    count += 1;
    if (count % 3000 === 0) { onProgress?.(0.6 + 0.4 * (ts / len)); await pause(); }
  }
  const out = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
  out.copyToChannel(y, 0);
  onProgress?.(1);
  return out;
}

// --------------------------------------------------------------- export
export function encodeWav(buffer) {
  const ch = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length;
  const data = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i += 1) data.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); data.setUint32(4, 36 + len * ch * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
  data.setUint32(24, buffer.sampleRate, true); data.setUint32(28, buffer.sampleRate * ch * 2, true);
  data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true);
  str(36, 'data'); data.setUint32(40, len * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i += 1) {
    for (let c = 0; c < ch; c += 1) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      data.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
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
  return { key, scale, amount: s.amount || 0, speed: s.speed || 0, on: style !== 'off' };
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
export function cleanVoice(buffer) {
  const sr = buffer.sampleRate;
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const d = buffer.getChannelData(c);
    // high-pass at ~80 Hz (removes rumble, desk knocks, fan hum)
    const rc = 1 / (2 * Math.PI * 80);
    const a = rc / (rc + 1 / sr);
    let py = 0; let px = 0;
    for (let i = 0; i < d.length; i += 1) { const y = a * (py + d[i] - px); px = d[i]; d[i] = y; py = y; }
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
        g += ((loud ? 1 : 0.12) - g) * (loud ? 0.01 : 0.0008);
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
      const res = await fetch(`${SF_BASE}${def.file}-mp3.js`);
      if (!res.ok) throw new Error('download failed');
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
