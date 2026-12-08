// Emo trap beat machine: 500 original melodic emo-rap beats (the late-2010s "type beat" sound:
// sad minor guitar / piano loops, half-time trap drums with hi-hat rolls, gliding 808s), each about
// 3 minutes with a full arrangement. Nothing is stored: beat #N is generated from its number, so
// the same number always gives the same beat, and every part lands in the song as editable notes.
import { progressionNotes } from './chords.js';
import { offline, makeOut, INSTRUMENTS, loadInstrument, playPad, PADS } from './engine.js';

// the drum kit: real recorded samples (studio kick, 80s machine snare, techno hi-hat, real reverse
// cymbal) layered with the studio's clap and 808 — instead of the thin made-in-the-browser drums
export const KIT = { kick: 81, snare: 87, clap: 2, hat: 91, open: 4, crash: 12, rev: 75, bass: 5 };
const loadKit = () => Promise.allSettled([KIT.kick, KIT.snare, KIT.hat, KIT.rev].map((i) => PADS[i]?.load?.()));

export const BEAT_COUNT = 2000;
export const SLOW_FROM = 1001; // #1001–1500: slow emo ballads
export const GUITAR_FROM = 1501; // #1501–2000: melodic guitar only (no piano), fingerpicked
export const SETS = [
  { name: 'Fast', from: 1, to: SLOW_FROM - 1, tip: 'Emo trap beats' },
  { name: 'Slow', from: SLOW_FROM, to: GUITAR_FROM - 1, tip: 'Slow emo ballads' },
  { name: 'Guitar', from: GUITAR_FROM, to: BEAT_COUNT, tip: 'Melodic guitar only, no piano: emo / pain style, fingerpicked' },
];
const FIRST_SET = 500; // beats #1–500 keep exactly the sound they always had; #501+ also use the extra lists below
const MINOR = [0, 2, 3, 5, 7, 8, 10];

// small seeded random generator (mulberry32): the beat number decides everything
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];

// the sound of each beat: main loop instrument, how it's played, a pad and the hook melody sound
const VIBES = [
  { id: 'guitar', name: 'Heartbreak guitar', main: 'sf_eclean', patterns: ['broken', 'updown', 'up'], rates: [2, 4], pad: 'sf_warmpad', lead: 'sf_nylon', bpm: [140, 168] },
  { id: 'acoustic', name: 'Sad acoustic', main: 'sf_nylon', patterns: ['updown', 'broken', 'down'], rates: [2, 3], pad: 'sf_strings', lead: 'sf_vibes', bpm: [136, 160] },
  { id: 'rock', name: 'Emo rock', main: 'sf_overdrive', patterns: ['pulse'], rates: [2], pad: null, lead: 'sf_eclean', bpm: [150, 176], power: true },
  { id: 'piano', name: 'Midnight guitar', main: 'sf_nylon', patterns: ['broken', 'updown', 'block'], rates: [2, 4], pad: 'sf_strings', lead: 'sf_eclean', bpm: [130, 160] },
  { id: 'bells', name: 'Dark guitar', main: 'sf_eclean', patterns: ['up', 'updown', 'random'], rates: [4], pad: 'sf_warmpad', lead: 'sf_vibes', bpm: [140, 165] },
  { id: 'dreamy', name: 'Dreamy guitar', main: 'sf_eclean', patterns: ['updown', 'down', 'random'], rates: [3, 4], pad: 'sf_choir', lead: 'sf_flute', bpm: [138, 160] },
  { id: 'keys', name: 'Lonely acoustic', main: 'sf_steel', patterns: ['broken', 'block'], rates: [2], pad: 'sf_warmpad', lead: 'sf_eclean', bpm: [130, 150] },
];
// sad minor chord loops (scale degrees, one chord per bar)
const PROGS = [[0, 5, 2, 6], [0, 3, 5, 4], [5, 6, 0, 0], [0, 6, 5, 6], [0, 4, 5, 3], [5, 3, 0, 6], [0, 5, 3, 4], [3, 5, 0, 6], [0, 2, 5, 6], [5, 2, 6, 0]];
const WORDS_A = ['Broken', 'Faded', 'Cold', 'Midnight', 'Silent', 'Neon', 'Hollow', 'Velvet', 'Lonely', 'Glass', 'Paper', 'Frozen', 'Fallen', 'Ghost', 'Static', 'Purple', 'Burning', 'Endless', 'Restless', 'Shattered', 'Distant', 'Grey', 'Wired', 'Last'];
const WORDS_B = ['Hearts', 'Skies', 'Promises', 'Letters', 'Roses', 'Rain', 'Memories', 'Halos', 'Shadows', 'Nights', 'Angels', 'Sirens', 'Mirrors', 'Tears', 'Stars', 'Wings', 'Streets', 'Signals', 'Pills', 'Seasons', 'Rooms', 'Lights', 'Voices', 'Goodbyes'];

// kick / 808 rhythms over one bar of 16 steps (half-time trap: the clap is on step 8)
const KICKS = ['x......x..x.....', 'x.....x...x.....', 'x......x...x..x.', 'x.........x.....', 'x.....x.x.......', 'x..x......x..x..'];

// extra sounds for beats #501–1000 (more vibes, chord loops, rhythms and names)
const MORE_VIBES = [
  { id: 'harp', name: 'Fairytale harp', main: 'sf_harp', patterns: ['updown', 'up'], rates: [4], pad: 'sf_strings', lead: 'sf_eclean', bpm: [136, 158] },
  { id: 'kalimba', name: 'Kalimba sorrow', main: 'sf_kalimba', patterns: ['broken', 'random'], rates: [2, 4], pad: 'sf_warmpad', lead: 'sf_flute', bpm: [140, 164] },
  { id: 'jazzgtr', name: 'Late-night jazz guitar', main: 'sf_ejazz', patterns: ['broken', 'down'], rates: [2, 3], pad: 'sf_warmpad', lead: 'sf_vibes', bpm: [132, 152] },
  { id: 'strings', name: 'Cinematic strings', main: 'sf_strings', patterns: ['block'], rates: [2], pad: 'sf_choir', lead: 'sf_eclean', bpm: [134, 156] },
  { id: 'steel', name: 'Steel-string ballad', main: 'sf_steel', patterns: ['updown', 'broken'], rates: [2, 3], pad: 'sf_strings', lead: 'sf_eclean', bpm: [138, 160] },
  { id: 'grunge', name: 'Grunge heartbreak', main: 'sf_distortion', patterns: ['pulse'], rates: [2], pad: null, lead: 'sf_eclean', bpm: [150, 172], power: true },
  { id: 'marimba', name: 'Night marimba', main: 'sf_marimba', patterns: ['up', 'random'], rates: [4], pad: 'sf_warmpad', lead: 'sf_eclean', bpm: [140, 166] },
  { id: 'vibes', name: 'Glass vibes', main: 'sf_vibes', patterns: ['updown', 'broken'], rates: [2, 4], pad: 'sf_choir', lead: 'sf_flute', bpm: [136, 158] },
];
// slow emo ballads (#1001–1500): calmer tempo, long 808s, more space and reverb
const SLOW_VIBES = [
  { id: 'slowgtr', name: 'Slow heartbreak guitar', main: 'sf_eclean', patterns: ['broken', 'updown'], rates: [2], pad: 'sf_warmpad', lead: 'sf_nylon', bpm: [116, 132] },
  { id: 'pianoballad', name: 'Guitar ballad', main: 'sf_nylon', patterns: ['broken', 'updown', 'block'], rates: [2], pad: 'sf_strings', lead: 'sf_vibes', bpm: [110, 128] },
  { id: 'tears', name: 'Acoustic tears', main: 'sf_nylon', patterns: ['updown', 'broken'], rates: [2, 3], pad: 'sf_strings', lead: 'sf_flute', bpm: [112, 130] },
  { id: 'slowkeys', name: 'Late-night guitar', main: 'sf_eclean', patterns: ['block', 'broken'], rates: [2], pad: 'sf_warmpad', lead: 'sf_vibes', bpm: [108, 124] },
  { id: 'strballad', name: 'String ballad', main: 'sf_strings', patterns: ['block'], rates: [2], pad: 'sf_choir', lead: 'sf_nylon', bpm: [108, 122] },
  { id: 'dreamslow', name: 'Floating guitar', main: 'sf_eclean', patterns: ['updown', 'down'], rates: [3, 4], pad: 'sf_choir', lead: 'sf_flute', bpm: [114, 130] },
  { id: 'harpslow', name: 'Lullaby harp', main: 'sf_harp', patterns: ['updown'], rates: [2, 3], pad: 'sf_strings', lead: 'sf_kalimba', bpm: [110, 126] },
];
// melodic guitar set (#1501–2000): guitars and strings only, the "melodic guitar / emo / pain" type beats
const GUITAR_VIBES = [
  { id: 'gtrclean', name: 'Melodic guitar', main: 'sf_eclean', pad: 'sf_strings', lead: 'sf_nylon', bpm: [140, 166], pick: true },
  { id: 'gtracoustic', name: 'Emo acoustic', main: 'sf_steel', pad: 'sf_warmpad', lead: 'sf_eclean', bpm: [140, 164], pick: true },
  { id: 'gtrnylon', name: 'Sad nylon', main: 'sf_nylon', pad: 'sf_strings', lead: 'sf_eclean', bpm: [142, 168], pick: true },
  { id: 'gtrpain', name: 'Pain (soul guitar)', main: 'sf_eclean', pad: 'sf_choir', lead: 'sf_ejazz', bpm: [146, 172], pick: true },
  { id: 'gtrjazz', name: 'Smooth guitar', main: 'sf_ejazz', pad: 'sf_warmpad', lead: 'sf_nylon', bpm: [140, 160], pick: true },
  { id: 'gtrrock', name: 'Emo rock guitar', main: 'sf_overdrive', pad: null, lead: 'sf_eclean', bpm: [150, 172], power: true },
];
const SLOW_KICKS = ['x.........x.....', 'x.......x.......', 'x..........x....', 'x.....x.........', 'x.........x..x..'];
const MORE_PROGS = [[0, 6, 3, 5], [5, 4, 0, 0], [0, 3, 6, 5], [3, 0, 5, 6], [0, 5, 6, 4], [2, 5, 0, 6]];
const MORE_KICKS = ['x.......x..x....', 'x.....x....x..x.', 'x..x....x.x.....', 'x......x.x......'];
const MORE_A = ['Lost', 'Crimson', 'Silver', 'Numb', 'Hazy', 'Wasted', 'Quiet', 'Sleepless', 'Blurry', 'Tainted', 'Rusted', 'Haunted'];
const MORE_B = ['Oceans', 'Highways', 'Flowers', 'Echoes', 'Summers', 'Winters', 'Bridges', 'Secrets', 'Clouds', 'Diaries', 'Feathers', 'Embers'];

// everything about beat #n, without building it (for the list)
export function beatInfo(n) {
  const r = rng(n * 7919 + 17);
  const more = n > FIRST_SET;
  const guitar = n >= GUITAR_FROM;
  const slow = n >= SLOW_FROM && !guitar;
  const vibes = guitar ? GUITAR_VIBES : slow ? SLOW_VIBES : more ? [...VIBES, ...MORE_VIBES] : VIBES;
  const PROGS_ = more ? [...PROGS, ...MORE_PROGS] : PROGS;
  const KICKS_ = slow ? SLOW_KICKS : guitar ? [...KICKS, ...MORE_KICKS] : more ? [...KICKS, ...MORE_KICKS] : KICKS;
  const vibe = vibes[Math.floor(r() * vibes.length)];
  const key = Math.floor(r() * 12);
  const bpm = vibe.bpm[0] + 2 * Math.floor(r() * ((vibe.bpm[1] - vibe.bpm[0]) / 2 + 1));
  const prog = pick(r, PROGS_);
  const name = `${pick(r, more ? [...WORDS_A, ...MORE_A] : WORDS_A)} ${pick(r, more ? [...WORDS_B, ...MORE_B] : WORDS_B)}`;
  const pattern = vibe.patterns ? pick(r, vibe.patterns) : 'pick';
  const rate = vibe.rates ? pick(r, vibe.rates) : 2;
  const kick = pick(r, KICKS_);
  const kickB = pick(r, KICKS_);
  const roll = r(); // how busy the hi-hats are
  // arrangement: about 3 minutes, in sections of 4 bars
  const bar = 240 / bpm;
  const total = Math.round(180 / bar / 4) * 4;
  const verse = Math.max(8, Math.min(32, Math.round((total - 64) / 8) * 4));
  const plan = [['Intro', 4], ['Hook', 16], ['Verse', verse], ['Hook', 16], ['Verse', verse], ['Bridge', 8], ['Hook', 16], ['Outro', 4]];
  const bars = plan.reduce((s, [, b]) => s + b, 0);
  return { n, name, vibe, key, bpm, prog, pattern, rate, kick, kickB, roll: slow ? roll * 0.5 : roll, slow, guitar, plan, bars, seconds: Math.round(bars * bar), seed: n * 104729 + 3 };
}

const scaleNote = (key, deg, oct) => 12 * oct + key + MINOR[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);

// fingerpicked guitar, like the melodic guitar loops in type beats: a bass note on the 1, then the
// strings picked in a pattern and left ringing, a small pickup every 4th bar, human timing
const PICKS = [[0, 2, 1, 2, 3, 2, 1, 2], [0, 1, 2, 3, 2, 1, 2, 1], [0, 2, 3, 1, 2, 3, 1, 2], [0, 3, 2, 1, 0, 2, 1, 3], [0, 2, 1, 3, 1, 2, 0, 2]];
function pickedNotes(info, bars, beat) {
  const r = rng(info.seed + 31);
  const pat = PICKS[Math.floor(r() * PICKS.length)];
  const out = [];
  for (let b = 0; b < bars; b += 1) {
    const deg = info.prog[b % info.prog.length];
    const bass = scaleNote(info.key, deg, 3);
    const strings = [deg, deg + 2, deg + 4, deg + 7].map((d) => scaleNote(info.key, d, 4));
    out.push({ m: bass, t: b * 4 * beat, d: beat * 3.6, v: 0.8 });
    const pickup = b % 4 === 3;
    for (let e = 0; e < 8; e += 1) {
      const jitter = r() * 0.012; // a real player is never exactly on the grid
      if (pickup && e >= 6) { // two 16ths into the next bar
        for (let k = 0; k < 2; k += 1) out.push({ m: strings[(pat[e] + k) % 4] + (k ? 12 : 0), t: (b * 4 + e / 2 + k / 4) * beat + jitter, d: beat * 0.5, v: 0.6 });
        continue;
      }
      if (e === 0) continue; // the bass note is there
      out.push({ m: strings[pat[e]], t: (b * 4 + e / 2) * beat + jitter, d: beat * (e % 2 ? 0.9 : 1.4), v: (e % 2 ? 0.55 : 0.68) + r() * 0.08 });
    }
  }
  return out;
}
function mainNotes(info, bars, beat, opts) {
  if (info.vibe.pick) return pickedNotes(info, bars, beat);
  let main;
  if (info.vibe.power) {
    main = [];
    for (let b = 0; b < bars; b += 1) {
      const root = scaleNote(info.key, info.prog[b % info.prog.length], 3);
      for (let e = 0; e < 8; e += 1) for (const m of [root, root + 7, root + 12]) main.push({ m, t: (b * 4 + e / 2) * beat, d: beat * 0.42, v: e % 2 ? 0.6 : 0.78 });
    }
  } else main = progressionNotes(info.prog, { ...opts, bars }).notes;
  return main;
}

// drums for one section (as Beat-maker pad notes: 0 kick, 1 snare, 2 clap, 3 hat, 4 open hat, 12 crash)
function drumNotes(info, kind, bars, r, beat) {
  const six = beat / 4;
  const out = [];
  const hit = (pad, t, v, o) => out.push({ m: pad, t, d: six, v, ...(o ? { o } : {}) });
  const full = kind === 'Hook';
  for (let b = 0; b < bars; b += 1) {
    const t0 = b * 16 * six;
    const last = b === bars - 1;
    const kick = full || b % 2 === 0 ? info.kick : info.kickB;
    // a trap "drop": the last half bar before the next section goes silent (except hats)
    const drop = last && kind !== 'Bridge' && r() < 0.6;
    for (let s = 0; s < 16; s += 1) {
      if (drop && s >= 8) break;
      if (kind !== 'Bridge' && kick[s] === 'x') hit(KIT.kick, t0 + s * six, s === 0 ? 0.95 : 0.8);
      // the trap snare: a real snare layered with a clap, on beat 3 (half-time)
      if (s === 8 && kind !== 'Bridge') { hit(KIT.clap, t0 + s * six, 0.8); hit(KIT.snare, t0 + s * six, full ? 0.85 : 0.72); }
    }
    if (b === 0 && full) hit(KIT.crash, t0, 0.5);
    // hi-hats: 8ths, with 16th / triplet rolls at the end of every 2nd bar (more in hooks)
    const busy = (full ? 0.55 : 0.3) + info.roll * 0.35;
    for (let s = 0; s < 16; s += 2) {
      if (kind === 'Bridge' && s % 4) continue;
      if (info.slow && kind === 'Verse' && s % 4) continue; // slow beats: calmer hats in the verses
      const rollHere = s >= 12 && b % 2 === 1 && r() < busy;
      if (rollHere) {
        const n = r() < 0.5 ? 3 : 4; // triplet or 32nd roll
        for (let k = 0; k < n; k += 1) hit(KIT.hat, t0 + s * six + (k * 2 * six) / n, 0.42 + 0.12 * k);
      } else hit(KIT.hat, t0 + s * six, s % 4 === 0 ? 0.68 : 0.48);
    }
    if (full && b % 2 === 1 && r() < 0.7) hit(KIT.open, t0 + 14 * six, 0.4);
  }
  return out;
}

// 808s: on the kicks, tuned to the root of each chord, each one ringing until the next
function bassNotes(info, kind, bars, r, beat, barOffset, r2 = Math.random) {
  if (kind === 'Bridge' || kind === 'Intro' || kind === 'Outro') return [];
  const six = beat / 4;
  const hits = [];
  for (let b = 0; b < bars; b += 1) {
    const deg = info.prog[(barOffset + b) % info.prog.length];
    let root = scaleNote(info.key, deg, 2);
    while (root > 40) root -= 12;
    while (root < 29) root += 12;
    const kick = kind === 'Hook' || b % 2 === 0 ? info.kick : info.kickB;
    const lastHalf = b === bars - 1;
    for (let s = 0; s < 16; s += 1) {
      if (lastHalf && s >= 8) break;
      if (kick[s] === 'x') hits.push({ t: (b * 16 + s) * six, note: s >= 10 && r() < 0.18 ? root + 12 : root }); // sometimes jumps an octave
    }
  }
  return hits.map((x, i) => {
    const next = hits[i + 1]?.t ?? x.t + beat * 2;
    const len = Math.min(info.slow ? 3 : 2.2, Math.max(0.2, next - x.t));
    const prev = hits[i - 1];
    // the signature glide: slide up / down from the last 808 when the note changes
    const from = prev && prev.note !== x.note && x.t - prev.t < beat * 2.5 && r2() < 0.45 ? prev.note : undefined;
    return { m: KIT.bass, t: x.t, d: len, v: 0.95, o: { note: x.note, len, ...(from != null ? { from } : {}) } };
  });
}

// the hook melody: a 2-bar idea on chord tones, repeated with a different ending
function hookMelody(info, bars, r, beat) {
  const rhythms = [[0, 1, 1.5, 2.5, 3], [0, 0.5, 1, 2, 3.5], [0, 1.5, 2, 3], [0.5, 1, 2, 2.5, 3.5], [0, 0.75, 1.5, 3]];
  const rhythm = [pick(r, rhythms), pick(r, rhythms)];
  const ideas = rhythm.map((rh) => rh.map(() => Math.floor(r() * 5) - 1)); // steps around the chord
  const out = [];
  for (let b = 0; b < bars; b += 1) {
    const deg = info.prog[b % info.prog.length];
    const half = b % 2;
    const rh = rhythm[half];
    const idea = (b % 8 >= 6 && half) ? ideas[half].map((x) => -x) : ideas[half];
    rh.forEach((at, i) => {
      const strong = at % 1 === 0;
      const step = strong ? [0, 2, 4][Math.abs(idea[i]) % 3] : idea[i];
      const m = scaleNote(info.key, deg + step, 5);
      const next = rh[i + 1] ?? 4;
      out.push({ m, t: (b * 4 + at) * beat, d: Math.max(0.2, (next - at) * beat * 0.9), v: strong ? 0.78 : 0.62 });
    });
  }
  return out;
}

// a short listen before building: one hook (8 bars ≈ 12–15 s, played twice) with every part,
// rendered to audio in the background (cached, so going back to a beat is instant)
const previews = new Map();
export const clearPreviews = () => previews.clear(); // after the drum kit changes
export async function renderPreview(n, custom = null) {
  if (previews.has(n)) return previews.get(n);
  const info = beatInfo(n);
  const r = rng(info.seed);
  const beat = 60 / info.bpm;
  const bars = 8;
  const parts = [];
  const opts = { key: info.key, scale: 'minor', bpm: info.bpm, pattern: info.pattern, rate: info.rate, octaves: info.vibe.power ? 1 : 2 };
  const main = mainNotes(info, bars, beat, opts);
  parts.push({ inst: info.vibe.main, notes: main, vol: 0.62 });
  if (info.vibe.pad) parts.push({ inst: info.vibe.pad, notes: progressionNotes(info.prog, { ...opts, pattern: 'block', bars }).notes.map((x) => ({ ...x, m: x.m + 12, v: 0.5 })), vol: 0.3 });
  parts.push({ inst: 'pads', notes: drumNotes(info, 'Hook', bars, r, beat), vol: 0.85 });
  parts.push({ inst: 'pads', notes: bassNotes(info, 'Hook', bars + 1, r, beat, 0, rng(info.seed + 77)).filter((x) => x.t < bars * 4 * beat), vol: 0.9 });
  parts.push({ inst: info.vibe.lead, notes: hookMelody(info, bars, r, beat), vol: 0.36 });
  const job = (async () => {
    await loadKit();
    for (const p of parts) { const sid = INSTRUMENTS[p.inst]?.sampled; if (sid) await loadInstrument(sid).catch(() => {}); }
    const len = bars * 4 * beat;
    const ctx = offline(len * 2 + 1.5);
    const out = makeOut(ctx);
    for (const p of parts) {
      const g = ctx.createGain();
      g.gain.value = p.vol;
      g.connect(out);
      for (let rep = 0; rep < 2; rep += 1) {
        for (const x of p.notes) {
          const t = x.t + rep * len;
          if (p.inst === 'pads') playPad(ctx, g, t, x.m, custom, { vel: x.v ?? 1, ...(x.o || {}) });
          else (INSTRUMENTS[p.inst] || INSTRUMENTS.piano).on(ctx, g, t, x.m, x.v ?? 0.8).stop(t + x.d);
        }
      }
    }
    return ctx.startRendering();
  })();
  previews.set(n, job);
  job.catch(() => previews.delete(n));
  if (previews.size > 12) previews.delete(previews.keys().next().value); // keep memory small
  return job;
}

// builds beat #n into a new song (song = app.song, set = app.set); say(text) shows progress
export async function buildEmoBeat(n, { song, set, say }) {
  const info = beatInfo(n);
  const r = rng(info.seed);
  const r2 = rng(info.seed + 77); // new choices (808 glides) — kept apart so each beat's melody never changes
  const beat = 60 / info.bpm;
  const bar = beat * 4;
  say('Loading the drum kit…');
  await loadKit();
  song.newSong(`${info.name} (beat #${n})`);
  set({ bpm: info.bpm, key: info.key, scale: 'minor' });
  const sections = [];
  let at = 0;
  for (const [name, b] of info.plan) { sections.push({ name, start: at * bar, end: (at + b) * bar, bars: b, from: at }); at += b; }
  song.setSections(sections.map(({ name, start, end }) => ({ name, start, end })));
  const opts = { key: info.key, scale: 'minor', bpm: info.bpm, pattern: info.pattern, rate: info.rate, octaves: info.vibe.power ? 1 : 2 };

  // the main loop (guitar / piano / bells): the whole song
  say('Playing the main loop…');
  const main = mainNotes(info, info.bars, beat, opts); // emo rock: chugging power chords · guitar set: fingerpicked
  const intro = sections[0].end; const outroAt = sections[sections.length - 1].start;
  const mc = await song.addNotes({ notes: main.map((x) => ({ ...x, v: (x.v ?? 0.7) * (x.t < intro || x.t >= outroAt ? 0.75 : 1) })), inst: info.vibe.main, at: 0, name: info.vibe.name, kind: 'keys', bars: info.bars, human: 0.25 });
  // mix like a finished beat: the loop wide and roomy, its low end cut so the 808 owns the bottom
  song.patchTrackOf(mc.id, { name: info.vibe.name, vol: 0.6, rev: info.slow ? 0.34 : 0.26, dbl: 0.35, eqLow: -6, eqHigh: 2 });

  // pad under the hooks and the bridge
  if (info.vibe.pad) {
    say('Adding the pad…');
    let padTrack = null;
    for (const s of sections.filter((x) => x.name === 'Hook' || x.name === 'Bridge')) {
      const p = progressionNotes(info.prog, { ...opts, pattern: 'block', bars: s.bars }).notes.map((x) => ({ ...x, m: x.m + 12, v: 0.5 }));
      const c = await song.addNotes({ notes: p, inst: info.vibe.pad, at: s.start, name: 'Pad', kind: 'keys', bars: s.bars, track: padTrack });
      padTrack = song.trackIdOf(c.id);
      song.patchTrackOf(c.id, { name: 'Pad', vol: 0.28, pump: 0.35, eqLow: -8, rev: 0.3 });
    }
  }

  // drums and 808 per section (each section is its own clip: easy to edit, mute or move)
  let drumTrack = null; let bassTrack = null;
  for (const [si, s] of sections.entries()) {
    if (s.name === 'Intro' || s.name === 'Outro') continue;
    say(`Drums: ${s.name}…`);
    const dn = drumNotes(info, s.name, s.bars, r, beat);
    // a reverse cymbal swelling into the next hook
    if (sections[si + 1]?.name === 'Hook') dn.push({ m: KIT.rev, t: Math.max(0, s.bars * bar - 2.15), d: 2.2, v: 0.75 });
    const d = await song.addNotes({ notes: dn, inst: 'pads', at: s.start, name: `Drums · ${s.name}`, kind: 'beat', bars: s.bars, track: drumTrack });
    drumTrack = song.trackIdOf(d.id);
    song.patchTrackOf(d.id, { name: 'Drums', vol: 0.9, eqHigh: 2 });
    const b = bassNotes(info, s.name, s.bars, r, beat, s.from, r2);
    if (b.length) {
      const c = await song.addNotes({ notes: b, inst: 'pads', at: s.start, name: `808 · ${s.name}`, kind: 'beat', bars: s.bars, track: bassTrack });
      bassTrack = song.trackIdOf(c.id);
      song.patchTrackOf(c.id, { name: '808', vol: 1 });
    }
  }

  // the hook melody (hooks only)
  say('Writing the hook melody…');
  const mel = hookMelody(info, 16, r, beat);
  let leadTrack = null;
  for (const s of sections.filter((x) => x.name === 'Hook')) {
    const c = await song.addNotes({ notes: mel, inst: info.vibe.lead, at: s.start, name: 'Hook melody', kind: 'keys', bars: 16, track: leadTrack });
    leadTrack = song.trackIdOf(c.id);
    song.patchTrackOf(c.id, { name: 'Hook melody', vol: 0.34, pan: 0.15, rev: 0.36, dbl: 0.25, eqLow: -4 });
  }

  song.addVoiceTrack({ name: 'Vocals', fx: 'clear', tune: 'strong' });
  song.finishTemplate();
  return info;
}
