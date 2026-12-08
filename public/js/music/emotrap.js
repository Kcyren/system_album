// Emo trap beat machine: 500 original melodic emo-rap beats (the late-2010s "type beat" sound:
// sad minor guitar / piano loops, half-time trap drums with hi-hat rolls, gliding 808s), each about
// 3 minutes with a full arrangement. Nothing is stored: beat #N is generated from its number, so
// the same number always gives the same beat, and every part lands in the song as editable notes.
import { progressionNotes } from './chords.js';
import { offline, makeOut, INSTRUMENTS, loadInstrument, playPad } from './engine.js';

export const BEAT_COUNT = 1000;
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
  { id: 'guitar', name: 'Heartbreak guitar', main: 'sf_eclean', patterns: ['broken', 'updown', 'up'], rates: [2, 4], pad: 'sf_warmpad', lead: 'bell', bpm: [140, 168] },
  { id: 'acoustic', name: 'Sad acoustic', main: 'sf_nylon', patterns: ['updown', 'broken', 'down'], rates: [2, 3], pad: 'sf_strings', lead: 'sf_vibes', bpm: [136, 160] },
  { id: 'rock', name: 'Emo rock', main: 'sf_overdrive', patterns: ['pulse'], rates: [2], pad: null, lead: 'sf_eclean', bpm: [150, 176], power: true },
  { id: 'piano', name: 'Midnight piano', main: 'sf_grand', patterns: ['broken', 'updown', 'block'], rates: [2, 4], pad: 'sf_strings', lead: 'bell', bpm: [130, 160] },
  { id: 'bells', name: 'Dark bells', main: 'pluck', patterns: ['up', 'updown', 'random'], rates: [4], pad: 'sf_warmpad', lead: 'sf_vibes', bpm: [140, 165] },
  { id: 'dreamy', name: 'Dreamy guitar', main: 'sf_eclean', patterns: ['updown', 'down', 'random'], rates: [3, 4], pad: 'sf_choir', lead: 'sf_flute', bpm: [138, 160] },
  { id: 'keys', name: 'Lonely keys', main: 'sf_rhodes', patterns: ['broken', 'block'], rates: [2], pad: 'sf_warmpad', lead: 'sf_grand', bpm: [130, 150] },
];
// sad minor chord loops (scale degrees, one chord per bar)
const PROGS = [[0, 5, 2, 6], [0, 3, 5, 4], [5, 6, 0, 0], [0, 6, 5, 6], [0, 4, 5, 3], [5, 3, 0, 6], [0, 5, 3, 4], [3, 5, 0, 6], [0, 2, 5, 6], [5, 2, 6, 0]];
const WORDS_A = ['Broken', 'Faded', 'Cold', 'Midnight', 'Silent', 'Neon', 'Hollow', 'Velvet', 'Lonely', 'Glass', 'Paper', 'Frozen', 'Fallen', 'Ghost', 'Static', 'Purple', 'Burning', 'Endless', 'Restless', 'Shattered', 'Distant', 'Grey', 'Wired', 'Last'];
const WORDS_B = ['Hearts', 'Skies', 'Promises', 'Letters', 'Roses', 'Rain', 'Memories', 'Halos', 'Shadows', 'Nights', 'Angels', 'Sirens', 'Mirrors', 'Tears', 'Stars', 'Wings', 'Streets', 'Signals', 'Pills', 'Seasons', 'Rooms', 'Lights', 'Voices', 'Goodbyes'];

// kick / 808 rhythms over one bar of 16 steps (half-time trap: the clap is on step 8)
const KICKS = ['x......x..x.....', 'x.....x...x.....', 'x......x...x..x.', 'x.........x.....', 'x.....x.x.......', 'x..x......x..x..'];

// extra sounds for beats #501–1000 (more vibes, chord loops, rhythms and names)
const MORE_VIBES = [
  { id: 'harp', name: 'Fairytale harp', main: 'sf_harp', patterns: ['updown', 'up'], rates: [4], pad: 'sf_strings', lead: 'bell', bpm: [136, 158] },
  { id: 'kalimba', name: 'Kalimba sorrow', main: 'sf_kalimba', patterns: ['broken', 'random'], rates: [2, 4], pad: 'sf_warmpad', lead: 'sf_flute', bpm: [140, 164] },
  { id: 'jazzgtr', name: 'Late-night jazz guitar', main: 'sf_ejazz', patterns: ['broken', 'down'], rates: [2, 3], pad: 'sf_warmpad', lead: 'sf_vibes', bpm: [132, 152] },
  { id: 'strings', name: 'Cinematic strings', main: 'sf_strings', patterns: ['block'], rates: [2], pad: 'sf_choir', lead: 'sf_grand', bpm: [134, 156] },
  { id: 'steel', name: 'Steel-string ballad', main: 'sf_steel', patterns: ['updown', 'broken'], rates: [2, 3], pad: 'sf_strings', lead: 'sf_eclean', bpm: [138, 160] },
  { id: 'grunge', name: 'Grunge heartbreak', main: 'sf_distortion', patterns: ['pulse'], rates: [2], pad: null, lead: 'sf_eclean', bpm: [150, 172], power: true },
  { id: 'marimba', name: 'Night marimba', main: 'sf_marimba', patterns: ['up', 'random'], rates: [4], pad: 'sf_warmpad', lead: 'bell', bpm: [140, 166] },
  { id: 'vibes', name: 'Glass vibes', main: 'sf_vibes', patterns: ['updown', 'broken'], rates: [2, 4], pad: 'sf_choir', lead: 'sf_flute', bpm: [136, 158] },
];
const MORE_PROGS = [[0, 6, 3, 5], [5, 4, 0, 0], [0, 3, 6, 5], [3, 0, 5, 6], [0, 5, 6, 4], [2, 5, 0, 6]];
const MORE_KICKS = ['x.......x..x....', 'x.....x....x..x.', 'x..x....x.x.....', 'x......x.x......'];
const MORE_A = ['Lost', 'Crimson', 'Silver', 'Numb', 'Hazy', 'Wasted', 'Quiet', 'Sleepless', 'Blurry', 'Tainted', 'Rusted', 'Haunted'];
const MORE_B = ['Oceans', 'Highways', 'Flowers', 'Echoes', 'Summers', 'Winters', 'Bridges', 'Secrets', 'Clouds', 'Diaries', 'Feathers', 'Embers'];

// everything about beat #n, without building it (for the list)
export function beatInfo(n) {
  const r = rng(n * 7919 + 17);
  const more = n > FIRST_SET;
  const vibes = more ? [...VIBES, ...MORE_VIBES] : VIBES;
  const PROGS_ = more ? [...PROGS, ...MORE_PROGS] : PROGS;
  const KICKS_ = more ? [...KICKS, ...MORE_KICKS] : KICKS;
  const vibe = vibes[Math.floor(r() * vibes.length)];
  const key = Math.floor(r() * 12);
  const bpm = vibe.bpm[0] + 2 * Math.floor(r() * ((vibe.bpm[1] - vibe.bpm[0]) / 2 + 1));
  const prog = pick(r, PROGS_);
  const name = `${pick(r, more ? [...WORDS_A, ...MORE_A] : WORDS_A)} ${pick(r, more ? [...WORDS_B, ...MORE_B] : WORDS_B)}`;
  const pattern = pick(r, vibe.patterns);
  const rate = pick(r, vibe.rates);
  const kick = pick(r, KICKS_);
  const kickB = pick(r, KICKS_);
  const roll = r(); // how busy the hi-hats are
  // arrangement: about 3 minutes, in sections of 4 bars
  const bar = 240 / bpm;
  const total = Math.round(180 / bar / 4) * 4;
  const verse = Math.max(8, Math.min(32, Math.round((total - 64) / 8) * 4));
  const plan = [['Intro', 4], ['Hook', 16], ['Verse', verse], ['Hook', 16], ['Verse', verse], ['Bridge', 8], ['Hook', 16], ['Outro', 4]];
  const bars = plan.reduce((s, [, b]) => s + b, 0);
  return { n, name, vibe, key, bpm, prog, pattern, rate, kick, kickB, roll, plan, bars, seconds: Math.round(bars * bar), seed: n * 104729 + 3 };
}

const scaleNote = (key, deg, oct) => 12 * oct + key + MINOR[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);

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
      if (kind !== 'Bridge' && kick[s] === 'x') hit(0, t0 + s * six, s === 0 ? 1 : 0.85);
      if (s === 8 && kind !== 'Bridge') { hit(2, t0 + s * six, 0.95); if (full) hit(1, t0 + s * six, 0.5); }
    }
    if (b === 0 && full) hit(12, t0, 0.7);
    // hi-hats: 8ths, with 16th / triplet rolls at the end of every 2nd bar (more in hooks)
    const busy = (full ? 0.55 : 0.3) + info.roll * 0.35;
    for (let s = 0; s < 16; s += 2) {
      if (kind === 'Bridge' && s % 4) continue;
      const rollHere = s >= 12 && b % 2 === 1 && r() < busy;
      if (rollHere) {
        const n = r() < 0.5 ? 3 : 4; // triplet or 32nd roll
        for (let k = 0; k < n; k += 1) hit(3, t0 + s * six + (k * 2 * six) / n, 0.5 + 0.12 * k);
      } else hit(3, t0 + s * six, s % 4 === 0 ? 0.75 : 0.55);
    }
    if (full && b % 2 === 1 && r() < 0.7) hit(4, t0 + 14 * six, 0.45);
  }
  return out;
}

// 808s: on the kicks, tuned to the root of each chord, each one ringing until the next
function bassNotes(info, kind, bars, r, beat, barOffset) {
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
    const len = Math.min(2.2, Math.max(0.2, next - x.t));
    return { m: 5, t: x.t, d: len, v: 0.95, o: { note: x.note, len } };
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
export async function renderPreview(n) {
  if (previews.has(n)) return previews.get(n);
  const info = beatInfo(n);
  const r = rng(info.seed);
  const beat = 60 / info.bpm;
  const bars = 8;
  const parts = [];
  const opts = { key: info.key, scale: 'minor', bpm: info.bpm, pattern: info.pattern, rate: info.rate, octaves: info.vibe.power ? 1 : 2 };
  let main;
  if (info.vibe.power) {
    main = [];
    for (let b = 0; b < bars; b += 1) {
      const root = scaleNote(info.key, info.prog[b % info.prog.length], 3);
      for (let e = 0; e < 8; e += 1) for (const m of [root, root + 7, root + 12]) main.push({ m, t: (b * 4 + e / 2) * beat, d: beat * 0.42, v: e % 2 ? 0.6 : 0.78 });
    }
  } else main = progressionNotes(info.prog, { ...opts, bars }).notes;
  parts.push({ inst: info.vibe.main, notes: main, vol: 0.62 });
  if (info.vibe.pad) parts.push({ inst: info.vibe.pad, notes: progressionNotes(info.prog, { ...opts, pattern: 'block', bars }).notes.map((x) => ({ ...x, m: x.m + 12, v: 0.5 })), vol: 0.3 });
  parts.push({ inst: 'pads', notes: drumNotes(info, 'Hook', bars, r, beat), vol: 0.85 });
  parts.push({ inst: 'pads', notes: bassNotes(info, 'Hook', bars + 1, r, beat, 0).filter((x) => x.t < bars * 4 * beat), vol: 0.8 });
  parts.push({ inst: info.vibe.lead, notes: hookMelody(info, bars, r, beat), vol: 0.36 });
  const job = (async () => {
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
          if (p.inst === 'pads') playPad(ctx, g, t, x.m, null, { vel: x.v ?? 1, ...(x.o || {}) });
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
  const beat = 60 / info.bpm;
  const bar = beat * 4;
  song.newSong(`${info.name} (beat #${n})`);
  set({ bpm: info.bpm, key: info.key, scale: 'minor' });
  const sections = [];
  let at = 0;
  for (const [name, b] of info.plan) { sections.push({ name, start: at * bar, end: (at + b) * bar, bars: b, from: at }); at += b; }
  song.setSections(sections.map(({ name, start, end }) => ({ name, start, end })));
  const opts = { key: info.key, scale: 'minor', bpm: info.bpm, pattern: info.pattern, rate: info.rate, octaves: info.vibe.power ? 1 : 2 };

  // the main loop (guitar / piano / bells): the whole song
  say('Playing the main loop…');
  let main;
  if (info.vibe.power) { // emo rock: chugging 8th-note power chords (root + fifth + octave)
    main = [];
    for (let b = 0; b < info.bars; b += 1) {
      const root = scaleNote(info.key, info.prog[b % info.prog.length], 3);
      for (let e = 0; e < 8; e += 1) for (const m of [root, root + 7, root + 12]) main.push({ m, t: (b * 4 + e / 2) * beat, d: beat * 0.42, v: e % 2 ? 0.6 : 0.78 });
    }
  } else main = progressionNotes(info.prog, { ...opts, bars: info.bars }).notes;
  const intro = sections[0].end; const outroAt = sections[sections.length - 1].start;
  const mc = await song.addNotes({ notes: main.map((x) => ({ ...x, v: (x.v ?? 0.7) * (x.t < intro || x.t >= outroAt ? 0.75 : 1) })), inst: info.vibe.main, at: 0, name: info.vibe.name, kind: 'keys', bars: info.bars, human: 0.25 });
  song.patchTrackOf(mc.id, { name: info.vibe.name, vol: 0.62, rev: 0.25 });

  // pad under the hooks and the bridge
  if (info.vibe.pad) {
    say('Adding the pad…');
    let padTrack = null;
    for (const s of sections.filter((x) => x.name === 'Hook' || x.name === 'Bridge')) {
      const p = progressionNotes(info.prog, { ...opts, pattern: 'block', bars: s.bars }).notes.map((x) => ({ ...x, m: x.m + 12, v: 0.5 }));
      const c = await song.addNotes({ notes: p, inst: info.vibe.pad, at: s.start, name: 'Pad', kind: 'keys', bars: s.bars, track: padTrack });
      padTrack = song.trackIdOf(c.id);
      song.patchTrackOf(c.id, { name: 'Pad', vol: 0.3, pump: 0.3 });
    }
  }

  // drums and 808 per section (each section is its own clip: easy to edit, mute or move)
  let drumTrack = null; let bassTrack = null;
  for (const s of sections) {
    if (s.name === 'Intro' || s.name === 'Outro') continue;
    say(`Drums: ${s.name}…`);
    const d = await song.addNotes({ notes: drumNotes(info, s.name, s.bars, r, beat), inst: 'pads', at: s.start, name: `Drums · ${s.name}`, kind: 'beat', bars: s.bars, track: drumTrack });
    drumTrack = song.trackIdOf(d.id);
    song.patchTrackOf(d.id, { name: 'Drums', vol: 0.85 });
    const b = bassNotes(info, s.name, s.bars, r, beat, s.from);
    if (b.length) {
      const c = await song.addNotes({ notes: b, inst: 'pads', at: s.start, name: `808 · ${s.name}`, kind: 'beat', bars: s.bars, track: bassTrack });
      bassTrack = song.trackIdOf(c.id);
      song.patchTrackOf(c.id, { name: '808', vol: 0.8 });
    }
  }

  // the hook melody (hooks only)
  say('Writing the hook melody…');
  const mel = hookMelody(info, 16, r, beat);
  let leadTrack = null;
  for (const s of sections.filter((x) => x.name === 'Hook')) {
    const c = await song.addNotes({ notes: mel, inst: info.vibe.lead, at: s.start, name: 'Hook melody', kind: 'keys', bars: 16, track: leadTrack });
    leadTrack = song.trackIdOf(c.id);
    song.patchTrackOf(c.id, { name: 'Hook melody', vol: 0.36, pan: 0.18, rev: 0.3 });
  }

  song.addVoiceTrack({ name: 'Vocals', fx: 'clear', tune: 'strong' });
  song.finishTemplate();
  return info;
}
