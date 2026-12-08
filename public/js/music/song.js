// Song view: a multitrack studio. Import instrumentals, record vocals,
// split / move / trim clips, voice effects + auto-tune per track, mix, export.
import {
  audio, liveMaster, makeOut, offline, voiceChain, VOICE_FX, TUNE_STYLES, processVoice, encodeWav, deEss, phraseEnds,
  analyseSong, cleanVoice, wavePeaks, recorderNode, roomsFor, loadRooms, store, load, liveTuneSettings, bufferToStore, bufferFromStore, NOTE_NAMES, playPad, INSTRUMENTS, sends,
} from './engine.js';
import { micPanel } from './app.js';
import { findBeatPanel } from './findbeat.js';
import { pianoRoll } from './pianoroll.js';
import { lyricsPanel } from './lyrics.js';
import { libraryPanel } from './library.js';
import { loadInstrument, trackTone, masterBuffer, encodeMp3, makeZip, grooveNotes, schedulePump, fitBuffer } from './engine.js';
import { chordHelper } from './chords.js';
import { templatesPanel } from './templates.js';
import { referencePanel } from './reference.js';
import { practicePanel } from './practice.js';
import { videoPanel } from './video.js';
import { ideasPanel } from './ideas.js';
import { L, ic, setL } from './icons.js';
import { volText } from './sliders.js';
import { knob as makeKnob } from './knob.js';
import { fader, info } from './fader.js';

const COLORS = ['#5b86ff', '#ff5d73', '#7ee0a1', '#ffb347', '#b07cff', '#5fd0c9', '#ff7aa8', '#ffd36b'];
const KIND_ICON = { beat: 'drum', voice: 'mic', keys: 'piano', audio: 'music' };
let HEAD = 196; // width of the track headers (px); narrower on phones
let uid = 0;
const newId = (p) => `${p}${Date.now().toString(36)}${(uid += 1).toString(36)}`;
const fmtTime = (t) => `${t < 0 ? '-' : ''}${Math.floor(Math.abs(t) / 60)}:${(Math.abs(t) % 60).toFixed(1).padStart(4, '0')}`;
const cleanName = (n) => n.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').slice(0, 40) || 'Audio';

// automation lanes: what each line controls, its range and how a value reads
// filter: 0..1 → 60 Hz..20 kHz (equal steps sound equal: the sweep is exponential)
const filtHz = (v) => 60 * 2 ** (Math.max(0, Math.min(1, v)) * 8.35);
const AUTO = {
  vol: { key: 'auto', name: 'Volume', min: 0, max: 1.5, def: (t) => t.vol ?? 1, fmt: (v) => `${Math.round(v * 100)}%`, tip: 'Volume line on: click the line to add points, drag them up/down. Double-click a point to remove it.' },
  filter: { key: 'autoF', name: 'Filter', min: 0, max: 1, def: () => 1, fmt: (v) => (v >= 0.995 ? 'open' : `${filtHz(v) >= 1000 ? `${(filtHz(v) / 1000).toFixed(1)} kHz` : `${Math.round(filtHz(v))} Hz`}`), tip: 'Filter line on: drag it down to make the track dull and far away (great for intros and before the drop), up to open it again.' },
  pan: { key: 'autoP', name: 'Left / right', min: -1, max: 1, def: (t) => t.pan || 0, fmt: (v) => (Math.abs(v) < 0.03 ? 'centre' : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? 'left' : 'right'}`), tip: 'Left/right line on: top = right speaker, bottom = left. Move a sound across the speakers over time.' },
};
const AUTO_KEYS = Object.values(AUTO).map((a) => a.key);
// what each control does, in plain words (shown by the "!" buttons)
const GUIDE = {
  pan: 'Moves the sound to the left or right speaker. C = in the middle. Turn left for the left speaker, right for the right one. Double-click = back to the middle.',
  rev: 'Adds the sound of a room around the track. A little = more natural. A lot = far away or in a big hall. 0% = dry (no room).',
  echo: 'Repeats the sound a few times, in time with the beat (like shouting in a valley). 0% = no echo.',
  eqLow: 'Bass: the deep, heavy part of the sound (boom). Turn right for more bass, left for less. Cut it on vocals that sound muddy. 0 dB = unchanged.',
  eqMid: 'Middle: the body of a voice or instrument. Turn right to bring it forward, left if it sounds boxy or like a phone. 0 dB = unchanged.',
  eqHigh: 'Treble: the bright, crisp part ("s" sounds, cymbals, air). Turn right for brighter and clearer, left if it hurts your ears. 0 dB = unchanged.',
  comp: 'Compressor: makes quiet parts louder and loud parts softer, so the track sounds steady and up-front. Great on vocals: try 30–60%.',
  pump: 'Pump: the track ducks (gets quieter) on every beat, then swells back, so the kick punches through. The "breathing" sound in dance and trap. Try 30–60% on chords, pads and bass.',
  mute: 'Mute turns this track OFF so you can’t hear it. The button lights red while it’s off. Click again to turn the track back on. Nothing is deleted.',
  solo: 'Solo plays ONLY this track (and any other soloed tracks) so you can hear it alone. The button lights yellow. Click again to hear every track.',
  fader: 'Volume of this track. Push up = louder, pull down = quieter. 0 dB is the volume it was recorded at; at the bottom (-∞) it’s silent. The bar next to it moves while the song plays: green is good, yellow is loud, red is too loud. Double-click = back to 0 dB.',
  master: 'Volume of the WHOLE song (all tracks together). Keep its meter out of the red, or the song will crackle. Double-click = back to 0 dB.',
  eq: 'EQ = tone. It makes a sound brighter, warmer or deeper without making it louder overall. 0 dB = unchanged.',
  fx: 'Effects that add space (reverb, echo) and control how steady (comp) or bouncy (pump) the track is. 0% = off.',
  outmon: 'Shows what goes to your speakers. PEAK: the loudest moment in dB — keep it under −3 (green / yellow). LUFS: how loud it feels — about −14 is the streaming standard (Spotify, YouTube); −10 is very loud. LIMIT: how much the safety limiter is turning the mix down (0 = not at all; past −3 it starts to sound squashed). Your speakers are always protected by the limiter, so it can never blast. Too hot? Lower the Master, or press Fix levels. CLIP lights up if the mix went over 0 dB — click it to reset.',
  trackVol: 'How loud this track is in the song. 0 = off, 67 = normal, 100 = loudest. Slide right = louder. Double-click = back to normal. The same volume is the fader in the Mixer.',
  snap: 'Snap ON: when you drag a clip it jumps to the nearest beat, so it is always in time. Snap OFF: place clips anywhere (good for fixing a voice that is a little late). Hold Shift while dragging to flip it for one move.',
  mixer: 'Opens the mixer: one column per track, like a real mixing desk. There you set each track’s volume, left / right, EQ and effects, and mute or solo tracks.',
};
// one-tap vocal chains: effect + tone + de-esser / doubler / delay throws
const VOCAL_PRESETS = [
  { name: 'Trap vocal', help: 'bright, doubled, echo on line ends (pair with Hard auto-tune)', set: { fx: 'trap', deess: 0.5, dbl: 0.35, throw: 0.55, eqHigh: 3, comp: 0.5 } },
  { name: 'R&B airy', help: 'warm and silky with air on top, soft doubles and a long tail', set: { fx: 'warm', deess: 0.45, dbl: 0.25, throw: 0.35, eqHigh: 4, comp: 0.35, rev: 0.35 } },
  { name: 'Drill', help: 'hard, upfront and gritty with short throws', set: { fx: 'drill', deess: 0.5, dbl: 0.4, throw: 0.45, eqHigh: 2, comp: 0.6 } },
  { name: 'Pop clean', help: 'clear and bright, a touch of width', set: { fx: 'pop', deess: 0.45, dbl: 0.15, throw: 0.25, eqHigh: 2, comp: 0.4 } },
  { name: 'Rap punchy', help: 'dry and in your face, no doubles', set: { fx: 'rap', deess: 0.4, dbl: 0, throw: 0.3, eqHigh: 1, comp: 0.7 } },
  { name: 'Ballad', help: 'natural, roomy, gentle echo', set: { fx: 'studio', deess: 0.35, dbl: 0.1, throw: 0.2, eqHigh: 1, comp: 0.3, rev: 0.4 } },
];

export function songView(app) {
  const { h, toast } = app;
  const bufs = new Map(); // bufId -> AudioBuffer (original audio)
  const peakCache = new Map();
  const WAVE_MAX = 12000; // widest waveform canvas (device pixels); zoomed in further, only the visible part is drawn
  const waveWin = new WeakMap(); // waveform canvas → what it shows (for redraws on scroll / resize)
  const TRACK_H = { s: 64, m: 100, l: 150, xl: 220 };
  const trackH = () => TRACK_H[app.settings.trackH] || TRACK_H.s;
  const chipTab = new Map(); // effect / auto-tune list → { track, group }: the tab you browsed stays open
  const procCache = new Map(); // `${bufId}|${key}` -> processed AudioBuffer
  const procJobs = new Map();
  const busy = new Map(); // trackId -> progress 0..1
  let project = { tracks: [] };
  let sel = { track: null, clip: null, section: null };
  let lyr = null; // lyrics teleprompter (created below)
  let pos = 0;
  let pps = 40;
  const undoStack = [];
  const redoStack = [];
  // undo steps: { s: the song before the change, label: what the change was, at: when }
  const remember = (label = 'Edit') => { undoStack.push({ s: JSON.stringify(project), label, at: Date.now() }); if (undoStack.length > 80) undoStack.shift(); redoStack.length = 0; };

  const trackById = (id) => project.tracks.find((t) => t.id === id) || null;
  const clipById = (id) => {
    for (const t of project.tracks) { const c = t.clips.find((x) => x.id === id); if (c) return [t, c]; }
    return [null, null];
  };
  const songEnd = () => Math.max(0, ...project.tracks.flatMap((t) => t.clips.map((c) => c.start + c.dur)));
  const beatSec = () => 60 / app.settings.bpm;
  const barSec = () => beatSec() * 4;
  const snapT = (t) => (app.settings.snap ? Math.round(t / (beatSec() / 4)) * (beatSec() / 4) : t);

  // ---------------------------------------------------- processed audio
  const procKey = (t) => {
    const shift = VOICE_FX[t.fx]?.shift || 0;
    const formant = VOICE_FX[t.fx]?.formant || 0;
    const de = t.deess > 0 ? Math.round(t.deess * 20) / 20 : 0;
    if ((t.tune || 'off') === 'off' && !shift && !formant && !de) return null;
    return `${t.tune || 'off'}|${shift}|${formant}|${app.settings.key}|${app.settings.scale}|${de}`;
  };
  const clipBuf = (t, c) => {
    const k = procKey(t);
    return (k && procCache.get(`${c.bufId}|${k}`)) || bufs.get(c.bufId);
  };
  async function prepare(t) {
    const k = procKey(t);
    if (!k) return;
    const todo = [...new Set(t.clips.map((c) => c.bufId))].filter((b) => bufs.has(b) && !procCache.has(`${b}|${k}`));
    if (!todo.length) return;
    const jobKey = `${t.id}|${k}`;
    if (procJobs.has(jobKey)) return procJobs.get(jobKey);
    const [tune, shift, formant, , , de] = k.split('|');
    const pitchWork = tune !== 'off' || Number(shift) || Number(formant);
    const job = (async () => {
      busy.set(t.id, 0);
      renderHeads();
      for (let i = 0; i < todo.length; i += 1) {
        let out = pitchWork ? await processVoice(bufs.get(todo[i]), {
          key: app.settings.key, scale: app.settings.scale, style: tune, shift: Number(shift), formant: Number(formant),
          onProgress: (p) => { busy.set(t.id, (i + p) / todo.length); renderHeads(); },
        }) : bufs.get(todo[i]);
        if (Number(de)) out = deEss(out, Number(de)); // softer s / t sounds
        procCache.set(`${todo[i]}|${k}`, out);
      }
      busy.delete(t.id);
      procJobs.delete(jobKey);
      renderHeads();
      if (live && !rec) play(now()); // hear the change straight away
    })();
    procJobs.set(jobKey, job);
    return job;
  }
  const usedRooms = () => roomsFor(project.tracks.map((t) => t.fx || 'clean'), project.tracks.some((t) => t.rev > 0));
  // the real recorded rooms the tracks use; playback restarts once they arrive so you hear them
  let roomsWaiting = '';
  function loadUsedRooms() {
    const ids = usedRooms();
    const sig = ids.join(',');
    if (!ids.length || sig === roomsWaiting) return;
    roomsWaiting = sig;
    loadRooms(ids, audio().sampleRate).then(() => { if (roomsWaiting === sig) roomsWaiting = ''; if (mon) { mon.chain.output.disconnect(); mon.tuner?.disconnect(); mon = null; } if (app.settings.monitor) app.mic.monitor(true); if (live && !rec) play(now()); });
  }
  const prepareAll = () => { project.tracks.forEach((t) => prepare(t)); loadUsedRooms(); };
  app.onChange((patch) => {
    if ('key' in patch || 'scale' in patch) prepareAll();
    if ('bpm' in patch || 'snap' in patch || 'studioMode' in patch) render();
  });

  // ---------------------------------------------------------- saving
  let saveTimer = 0;
  const persistLocal = () => store('project', JSON.parse(JSON.stringify(project)));
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistLocal, 400);
    app.changed?.(); // online autosave (cloud.js)
  };
  const saveBuf = (id) => store(`buf:${id}`, bufferToStore(bufs.get(id)));
  async function restore() {
    const p = await load('project');
    if (!p?.tracks?.length) return;
    for (const t of p.tracks) {
      for (const c of t.clips) {
        if (!bufs.has(c.bufId)) { const b = bufferFromStore(await load(`buf:${c.bufId}`)); if (b) bufs.set(c.bufId, b); }
      }
      t.clips = t.clips.filter((c) => bufs.has(c.bufId) || c.notes);
    }
    project = p;
    render();
    prepareAll();
    ensureNotes();
    lyr?.reload();
    app.song.onOpen?.();
  }

  // ---------------------------------------------------------- tracks
  function addTrack({ name, kind = 'audio', fx = 'clean', tune = 'off' }) {
    const n = project.tracks.filter((t) => t.kind === kind).length + 1;
    const t = { id: newId('t'), name: name || `${kind === 'voice' ? 'Voice' : kind === 'keys' ? 'Keys' : kind === 'beat' ? 'Beat' : 'Audio'} ${n}`, kind, color: COLORS[project.tracks.length % COLORS.length], vol: kind === 'voice' ? 1 : 0.85, pan: 0, mute: false, solo: false, fx, tune, clips: [] };
    project.tracks.push(t);
    return t;
  }
  // used by Beat maker / Keys to drop audio into the song
  function addBuffer(buffer, { name, kind = 'audio', fx = 'clean', at = null, track = null } = {}) {
    remember('Add audio');
    const bufId = newId('b');
    bufs.set(bufId, buffer);
    saveBuf(bufId);
    const t = track || addTrack({ name, kind, fx });
    const start = at ?? (project.tracks.some((x) => x.clips.length) ? Math.max(0, pos) : 0);
    const c = { id: newId('c'), bufId, start, offset: 0, dur: buffer.duration, name: name || t.name };
    t.clips.push(c);
    sel = { track: t.id, clip: c.id };
    render();
    save();
    return { track: t, clip: c };
  }
  // ---- melody / drum clips made of notes (editable in the piano roll)
  async function renderNotes(c) {
    const pads = c.inst === 'pads';
    // a note may name its own sound (chord helper preview: chords + bass together)
    const insts = pads ? [] : [...new Set([c.inst, ...c.notes.map((n) => n.inst).filter(Boolean)])];
    for (const id of insts) { const sid = INSTRUMENTS[id]?.sampled; if (sid) await loadInstrument(sid).catch(() => {}); }
    // swing / humanize (set in the piano roll) are applied here, so the notes stay on the grid
    const notes = grooveNotes(c.notes, { swing: c.swing || 0, human: c.human || 0, bpm: app.settings.bpm, seed: c.notes.length + 1 });
    const end = Math.max(c.dur || 0, ...notes.map((n) => n.t + n.d));
    const ctx = offline(end + 2);
    const out = makeOut(ctx);
    for (const n of notes) {
      if (pads) playPad(ctx, out, n.t, n.m, app.customPads, { vel: n.v ?? 1, ...(n.o || {}) });
      else (INSTRUMENTS[n.inst || c.inst] || INSTRUMENTS.piano).on(ctx, out, n.t, n.m, n.v ?? 0.8).stop(n.t + n.d);
    }
    return ctx.startRendering();
  }
  async function rerender(c) {
    const buf = await renderNotes(c);
    const id = newId('n');
    bufs.set(id, buf);
    saveBuf(id);
    c.bufId = id;
    render();
    save();
  }
  async function ensureNotes() {
    const todo = project.tracks.flatMap((t) => t.clips).filter((c) => c.notes && !bufs.has(c.bufId));
    for (const c of todo) {
      const buf = await renderNotes(c);
      bufs.set(c.bufId, buf);
    }
    if (todo.length) render();
  }
  // a new clip from notes (Keys recording, "Record what I play", "New melody")
  async function addNotes({ notes, inst, at, name, kind = 'keys', open = false, bars = 1, track = null, swing = 0, human = 0 }) {
    const bar = barSec();
    const end = Math.max(bar * bars, ...notes.map((n) => n.t + n.d));
    const clipDraft = { notes, inst, swing, human, dur: Math.max(1, Math.ceil(end / bar - 0.001)) * bar };
    const buf = await renderNotes(clipDraft);
    const { clip } = addBuffer(buf, { name, kind, at, track: track ? trackById(track) : null });
    Object.assign(clip, { notes, inst, dur: clipDraft.dur });
    if (swing) clip.swing = swing;
    if (human) clip.human = human;
    render();
    save();
    if (open) openRoll(clip);
    return clip;
  }
  function clearRange(t, a, b) {
    const out = [];
    for (const c of t.clips) {
      const s = c.start;
      const e = c.start + c.dur;
      if (e <= a || s >= b) { out.push(c); continue; }
      if (s < a) out.push({ ...c, id: newId('c'), dur: a - s, fo: 0 });
      if (e > b) out.push({ ...c, id: newId('c'), start: b, offset: c.offset + (b - s), dur: e - b, fi: 0 });
    }
    t.clips = out;
  }

  // ---------------------------------------------------- audio graph
  function buildGraph(ctx, out, from, when, only = null, meters = null, nodes = null) {
    const anySolo = project.tracks.some((t) => t.solo);
    const sources = [];
    for (const t of project.tracks) {
      if (!t.clips.length) continue;
      if (only ? t.id !== only : (t.mute || (anySolo && !t.solo))) continue;
      const vc = voiceChain(ctx, t.fx || 'clean');
      const g = ctx.createGain();
      g.gain.value = (t.vol ?? 1) * (duck.get(t.id) ?? 1); // karaoke practice turns the guide vocal down
      const p = ctx.createStereoPanner();
      p.pan.value = t.pan || 0;
      // effect → tone (bass/mid/treble, compression) → volume line → volume → left/right
      const tone = trackTone(ctx, t);
      const auto = ctx.createGain();
      scheduleAuto(auto.gain, t.auto, from, when);
      vc.output.connect(tone.input);
      // sidechain pump: dips on every beat as if the kick pushed this track down
      const pump = ctx.createGain();
      if (t.pump > 0) schedulePump(pump.gain, { depth: Math.min(0.95, t.pump), from, when, until: songEnd() + 4, beat: beatSec() });
      // filter line (automation): a low-pass you can sweep closed and open again
      let head = tone.output;
      if (t.autoF?.length) {
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.Q.value = 0.9;
        scheduleAuto(f.frequency, t.autoF, from, when, filtHz, true);
        head = tone.output.connect(f);
      }
      if (t.autoP?.length) scheduleAuto(p.pan, t.autoP, from, when);
      head.connect(auto).connect(pump).connect(g).connect(p).connect(out);
      if (t.dbl > 0) doubler(ctx, g, out, t.dbl);
      if (t.throw > 0) delayThrows(ctx, g, out, t, from, when);
      nodes?.set(t.id, { g, p });
      if (meters) { const an = ctx.createAnalyser(); an.fftSize = 512; p.connect(an); meters.set(t.id, an); }
      if (t.rev || t.echo) { const fx = sends(ctx, t.rev, t.echo, app.settings.bpm); vc.output.connect(fx.input); fx.output.connect(auto); }
      for (const c of t.clips) {
        const buf = clipBuf(t, c);
        if (!buf || c.start + c.dur <= from + 0.001) continue;
        const skip = Math.max(0, from - c.start);
        const at = when + Math.max(0, c.start - from);
        const len = c.dur - skip;
        const s = ctx.createBufferSource();
        s.buffer = buf;
        const cg = ctx.createGain();
        const fi = c.fi ? Math.min(c.fi, c.dur / 2) : 0.005;
        const fo = c.fo ? Math.min(c.fo, c.dur / 2) : 0.005;
        cg.gain.setValueAtTime(skip < fi ? skip / fi : 1, at);
        if (skip < fi) cg.gain.linearRampToValueAtTime(1, at + (fi - skip));
        const foStart = at + Math.max(fi - skip, len - fo, 0);
        cg.gain.setValueAtTime(1, foStart);
        cg.gain.linearRampToValueAtTime(0, at + len);
        s.connect(cg).connect(vc.input);
        s.start(at, c.offset + skip, len);
        sources.push(s);
      }
    }
    return sources;
  }
  // volume line (automation): points { t, v } in seconds / 0..1.5, straight lines between them
  const autoAt = (pts, x) => {
    const s = [...pts].sort((a, b) => a.t - b.t);
    if (x <= s[0].t) return s[0].v;
    for (let i = 1; i < s.length; i += 1) if (x <= s[i].t) return s[i - 1].v + ((s[i].v - s[i - 1].v) * (x - s[i - 1].t)) / ((s[i].t - s[i - 1].t) || 1);
    return s[s.length - 1].v;
  };
  // map: line value → parameter value; exp: sweep exponentially (filters sound even that way)
  function scheduleAuto(param, pts, from, when, map = (v) => v, exp = false) {
    if (!pts?.length) return;
    param.setValueAtTime(map(autoAt(pts, Math.max(0, from))), when);
    for (const pt of [...pts].sort((a, b) => a.t - b.t)) {
      if (pt.t <= from) continue;
      if (exp) param.exponentialRampToValueAtTime(Math.max(1e-3, map(pt.v)), when + (pt.t - from));
      else param.linearRampToValueAtTime(map(pt.v), when + (pt.t - from));
    }
  }
  // ---- vocal chain extras (after the track's fader, so they follow its volume)
  const duck = new Map(); // track id → level while practising karaoke (the guide vocal quieter)
  // doubler: two slightly late, slightly wobbling copies, hard left and right
  function doubler(ctx, src, out, amt) {
    for (const [sec, pan, rate] of [[0.011, -0.85, 0.27], [0.017, 0.85, 0.21]]) {
      const d = ctx.createDelay(0.05);
      d.delayTime.value = sec;
      const o = ctx.createOscillator();
      o.frequency.value = rate;
      const depth = ctx.createGain();
      depth.gain.value = 0.0012;
      o.connect(depth).connect(d.delayTime);
      o.start();
      const thin = ctx.createBiquadFilter();
      thin.type = 'highpass';
      thin.frequency.value = 180;
      const g = ctx.createGain();
      g.gain.value = amt * 0.55;
      const pn = ctx.createStereoPanner();
      pn.pan.value = pan;
      src.connect(d).connect(thin).connect(g).connect(pn).connect(out);
    }
  }
  // where each sung line ends (cached per clip), in song time
  const endsCache = new Map();
  function phraseEndsOf(t) {
    const all = [];
    for (const c of t.clips) {
      if (c.notes || !bufs.has(c.bufId)) continue;
      const k = `${c.bufId}|${c.offset}|${c.dur}`;
      if (!endsCache.has(k)) endsCache.set(k, phraseEnds(bufs.get(c.bufId), c.offset, c.dur));
      for (const e of endsCache.get(k)) all.push(c.start + e);
    }
    return all.sort((a, b) => a - b);
  }
  // delay throws: an echo only on the last word of each line (a dotted-eighth echo that fades out)
  function delayThrows(ctx, src, out, t, from, when) {
    const ends = phraseEndsOf(t).filter((e) => e > from + 0.05);
    if (!ends.length) return;
    const send = ctx.createGain();
    send.gain.value = 0;
    const dl = ctx.createDelay(2);
    dl.delayTime.value = Math.min(1.9, beatSec() * 0.75);
    const fb = ctx.createGain();
    fb.gain.value = 0.45;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 350;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4500;
    src.connect(send).connect(dl).connect(hp).connect(lp);
    lp.connect(fb).connect(dl);
    lp.connect(out);
    const amt = Math.min(1, t.throw) * 0.9;
    for (const e of ends) {
      const at = when + (e - from);
      const open = Math.max(when, at - 0.32);
      send.gain.setValueAtTime(0, open);
      send.gain.linearRampToValueAtTime(amt, open + 0.05);
      send.gain.setValueAtTime(amt, Math.max(open + 0.05, at - 0.02));
      send.gain.linearRampToValueAtTime(0, at + 0.1);
    }
  }
  function clicks(ctx, out, from, when, until) {
    const b = beatSec();
    for (let k = Math.ceil(from / b - 1e-6); k * b < until && k < 4000; k += 1) {
      const t = when + (k * b - from);
      const o = ctx.createOscillator();
      o.frequency.value = ((k % 4) + 4) % 4 === 0 ? 1600 : 1000;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.08);
    }
  }

  // ---------------------------------------------------------- transport
  let live = null; // { bus, sources, t0, pos0 }
  let rec = null;
  let raf = 0;
  let onTick = null; // (song time) → used by live collaboration (shared playhead)
  let listenRef = false; // A/B: true = hear the reference track instead of your mix
  const playHooks = new Set(); // { play(from, when), stop() } — e.g. the reference track (A/B)
  const now = () => (live ? live.pos0 + (audio().currentTime - live.t0) : pos);
  function play(from = pos, { countFrom = null } = {}) {
    stopPlayback(false);
    const ctx = audio();
    const bus = ctx.createGain();
    const ab = ctx.createGain(); // A/B with a reference track: B silences your mix here
    ab.gain.value = listenRef ? 0 : 1;
    bus.connect(ab).connect(liveMaster());
    const when = ctx.currentTime + 0.08;
    const start = countFrom ?? from;
    bus.gain.value = project.master ?? 1;
    const meters = new Map();
    const nodes = new Map();
    const sources = buildGraph(ctx, bus, start, when, null, meters, nodes);
    const masterMeter = ctx.createAnalyser();
    masterMeter.fftSize = 1024;
    bus.connect(masterMeter);
    meters.set('master', masterMeter);
    // loudness (LUFS) like streaming services measure it: K-weighting = a treble lift + a deep low cut
    const kShelf = ctx.createBiquadFilter(); kShelf.type = 'highshelf'; kShelf.frequency.value = 1500; kShelf.gain.value = 4;
    const kLow = ctx.createBiquadFilter(); kLow.type = 'highpass'; kLow.frequency.value = 38; kLow.Q.value = 0.5;
    const kAn = ctx.createAnalyser(); kAn.fftSize = 2048;
    bus.connect(kShelf).connect(kLow).connect(kAn);
    meters.set('loud', kAn);
    const clickBus = ctx.createGain();
    clickBus.gain.value = 0.7;
    clickBus.connect(bus);
    if (countFrom !== null) clicks(ctx, clickBus, start, when, from);
    if (app.settings.metronome) clicks(ctx, clickBus, Math.max(start, countFrom !== null ? from : start), when + Math.max(0, (countFrom !== null ? from : start) - start), songEnd() + 120);
    live = { bus, ab, sources, meters, nodes, t0: when, pos0: start, startedAt: from };
    for (const hk of playHooks) hk.play?.(start, when, live);
    setL(playBtn, 'pause', 'Pause');
    app.lp?.refresh();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function stopPlayback(keep = true) {
    if (!live) return;
    if (keep) pos = Math.max(0, now());
    for (const s of live.sources) { try { s.stop(); } catch { /* fine */ } }
    live.bus.disconnect();
    live.ab.disconnect();
    live = null;
    for (const hk of playHooks) hk.stop?.();
    showMeters(null);
    outMon.update(null);
    setL(playBtn, 'play', 'Play');
    app.lp?.refresh();
    drawPlayhead();
  }
  function tick() {
    if (!live) return;
    const t = now();
    const lp = project.loop;
    if (lp?.on && !rec && lp.b > lp.a + 0.2 && t >= lp.b && live.startedAt < lp.b) { play(lp.a); return; }
    if (rec && rec.out !== null && t >= rec.out + 0.15 && !rec.stopping) { rec.stopping = true; stopRecording(); return; }
    if (rec?.loop && !rec.stopping && t >= rec.loop.b) {
      play(rec.loop.a);
      rec.passes.push({ t0: live.t0, pos0: live.pos0 });
      const label = rec.el?.querySelector('.ms-clip-name');
      if (label) label.textContent = `Recording… take ${rec.passes.length}`;
      return;
    }
    onTick?.(t);
    if (!rec && songEnd() > 0 && t > songEnd() + 0.4) {
      const back = live.startedAt;
      stopPlayback(false);
      pos = back;
      drawPlayhead();
      return;
    }
    drawPlayhead(t);
    showMeters(live.meters);
    outMon.update(live.meters);
    if (rec?.el) rec.el.style.width = `${Math.max(2, (rec.loop ? Math.min(t - rec.punch, rec.loop.b - rec.loop.a) : t - rec.punch) * pps)}px`;
    raf = requestAnimationFrame(tick);
  }
  // level meters (track headers + master in the studio LCD), with a short hold on the peak
  const meterBuf = new Float32Array(1024);
  const meterHold = new Map();
  function showMeters(meters) {
    for (const m of tl.querySelectorAll('[data-meter]')) setMeter(m, meters?.get(m.dataset.meter));
    if (!mixBox.hidden) for (const m of mixBox.querySelectorAll('[data-meter]')) setMeter(m, meters?.get(m.dataset.meter));
    setMeter(lcdMeter, meters?.get('master'));
  }
  function setMeter(el, an) {
    let peak = 0;
    if (an) {
      const d = meterBuf.subarray(0, an.fftSize);
      an.getFloatTimeDomainData(d);
      for (let i = 0; i < d.length; i += 1) { const v = Math.abs(d[i]); if (v > peak) peak = v; }
    }
    const db = 20 * Math.log10(peak || 1e-6);
    const pct = Math.max(0, Math.min(100, ((db + 48) / 48) * 100));
    const k = el.dataset.meter ? `${el.closest('.ms-mixer') ? 'mx' : 'tl'}|${el.dataset.meter}` : 'lcd';
    const held = Math.max(pct, (meterHold.get(k) || 0) - 1.2);
    meterHold.set(k, an ? held : 0);
    el.style.setProperty('--lvl', `${pct}%`);
    el.style.setProperty('--hold', `${an ? held : 0}%`);
    el.classList.toggle('clip', peak > 0.99);
  }
  const togglePlay = () => { if (rec) return stopRecording(); if (live) stopPlayback(); else play(pos); };
  // Space: one tap = play / pause from where you are · two quick taps = play from the start
  let lastSpace = 0;
  function spaceKey(e) {
    if (e.repeat) return;
    const t = performance.now();
    if (!rec && t - lastSpace < 350) { lastSpace = 0; pos = 0; play(0); drawPlayhead(); tl.scrollLeft = 0; return; }
    lastSpace = t;
    togglePlay();
  }

  // ---------------------------------------------------------- recording
  async function startRecording() {
    if (rec) return;
    if (!(await app.mic.ensure())) return;
    micBox.refresh();
    const ctx = audio();
    let node;
    try { node = await recorderNode(ctx); } catch {
      toast('This browser can’t record here. Try Chrome, Edge or Safari 15+.');
      return;
    }
    let t = trackById(sel.track);
    let created = false;
    if (!t || t.kind !== 'voice') { t = addTrack({ kind: 'voice', fx: 'studio' }); created = true; }
    sel = { track: t.id, clip: null };
    // punch in/out: record only inside the punch range; the music starts a bar before it
    const pr = project.punch?.on && project.punch.b > project.punch.a + 0.2 ? project.punch : null;
    // loop recording: with Loop on (and no punch), every pass round the loop becomes its own take
    const lr = !pr && project.loop?.on && project.loop.b > project.loop.a + 0.5 ? { a: project.loop.a, b: project.loop.b } : null;
    const punch = pr ? pr.a : lr ? lr.a : Math.max(0, pos);
    const chunks = [];
    node.port.onmessage = (e) => chunks.push(e.data);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    app.mic.input.connect(node);
    node.connect(sink).connect(ctx.destination);
    rec = { node, sink, chunks, track: t.id, created, punch, out: pr ? pr.b : null, el: null, loop: lr, passes: [] };
    render();
    const lane = tl.querySelector(`[data-lane="${t.id}"]`);
    if (lane) { rec.el = h('div', { class: 'ms-clip rec', style: `left:${punch * pps}px;width:2px` }, h('span', { class: 'ms-clip-name' }, 'Recording…')); lane.append(rec.el); }
    setL(recBtn, 'stop', 'Stop');
    recBtn.classList.add('recording');
    app.mic.monitor(app.settings.monitor);
    play(punch, { countFrom: app.settings.countIn || pr ? punch - barSec() : null });
    if (lr && live) { rec.passes.push({ t0: live.t0, pos0: live.pos0 }); toast('Loop recording: sing it again every time round — each pass is a new take. Press Stop when you have enough.'); }
    if (pr) toast(`Punch-in: the music starts a bar early, recording runs from bar ${Math.round(pr.a / barSec()) + 1} to bar ${Math.round(pr.b / barSec())} and stops by itself.`);
  }
  async function stopRecording() {
    const r = rec;
    if (!r) return;
    r.node.port.postMessage('stop');
    await new Promise((res) => setTimeout(res, 160));
    const snap = live ? { t0: live.t0, pos0: live.pos0 } : null;
    stopPlayback(false);
    rec = null;
    pos = r.punch;
    setL(recBtn, 'record', 'Record');
    recBtn.classList.remove('recording');
    try { app.mic.input?.disconnect(r.node); } catch { /* already gone */ }
    r.node.disconnect();
    const ctx = audio();
    const total = r.chunks.reduce((n, ch) => n + ch.d.reduce((m, a) => m + a.length, 0), 0);
    const t = trackById(r.track);
    if (!t) { render(); return; }
    if (!snap || total < ctx.sampleRate * 0.4) {
      if (r.created && t && !t.clips.length) project.tracks = project.tracks.filter((x) => x !== t);
      render();
      toast('Recording too short — nothing added.');
      return;
    }
    const data = new Float32Array(total);
    let o = 0;
    for (const ch of r.chunks) for (const a of ch.d) { data.set(a, o); o += a.length; }
    levelCheck(data);
    const comp = (ctx.outputLatency || ctx.baseLatency || 0) + app.mic.inputLatency() + app.settings.latencyMs / 1000;
    if (r.loop && r.passes.length) { finishLoopTakes(r, t, data, comp, ctx.sampleRate); return; }
    let start = snap.pos0 + (r.chunks[0].t - snap.t0) - comp;
    let offset = 0;
    if (start < r.punch) { offset = r.punch - start; start = r.punch; }
    const buf = new AudioBuffer({ length: total, numberOfChannels: 1, sampleRate: ctx.sampleRate });
    buf.copyToChannel(data, 0);
    if (app.settings.cleanUp) cleanVoice(buf);
    let dur = buf.duration - offset;
    if (r.out !== null) dur = Math.min(dur, r.out - start); // punch-out: nothing after the range
    if (dur < 0.2) { render(); toast('Recording too short — nothing added.'); return; }
    remember('Record take');
    const bufId = newId('b');
    bufs.set(bufId, buf);
    saveBuf(bufId);
    const c = { id: newId('c'), bufId, start, offset, dur, name: `Take ${t.clips.length + 1}` };
    // the parts the new take covers are kept as earlier takes (Swap take brings them back)
    t.takes = t.takes || [];
    for (const old of t.clips) if (old.start < c.start + c.dur && old.start + old.dur > c.start) t.takes.push({ ...old, id: newId('k'), takeAt: Date.now() });
    t.takes = t.takes.slice(-20);
    clearRange(t, c.start, c.start + c.dur); // like punch-in: the new take replaces what was there
    t.clips.push(c);
    keepTake(t, { ...c, takeAt: Date.now() }); // listed under the track for comping
    sel = { track: t.id, clip: c.id };
    render();
    save();
    prepare(t);
    toast('Take saved. Press Play to hear it — not happy? Record that part again.');
  }
  // after each recording: tell straight away if it clipped (distorted) or came in very quiet
  function levelCheck(data) {
    let peak = 0; let over = 0;
    for (let i = 0; i < data.length; i += 1) { const v = Math.abs(data[i]); if (v > peak) peak = v; if (v >= 0.985) over += 1; }
    const db = Math.round(20 * Math.log10(peak || 1e-6));
    let msg = '';
    if (over > 8) msg = `This recording clipped (hit 0 dB ${over > 400 ? 'many times' : 'a few times'}) — those parts can sound harsh. Turn the gain down a little (on a Scarlett: the Gain knob, ring green) and record again.`;
    else if (db < -24) msg = `This recording is quiet (loudest part ${db} dB). Turn the gain up a little: aim for the loudest part around −12 to −6 dB.`;
    if (msg) setTimeout(() => toast(msg), 1600);
  }
  // loop recording: the recorder ran the whole time; cut out each pass round the loop
  // song time s of pass p was sung at audio time p.t0 + (s - p.pos0); the recorder hears it `comp` later
  function finishLoopTakes(r, t, data, comp, sr) {
    const { a, b } = r.loop;
    const c0 = r.chunks[0].t;
    const loopLen = Math.round((b - a) * sr);
    const made = [];
    r.passes.forEach((p, i) => {
      const i0 = Math.round((p.t0 + (a - p.pos0) + comp - c0) * sr);
      const from = Math.max(0, i0);
      const to = Math.min(data.length, i0 + loopLen);
      if (to - from < sr * 1.5) return; // stopped right after it came round: not a take
      const buf = new AudioBuffer({ length: to - i0 > 0 ? to - i0 : 1, numberOfChannels: 1, sampleRate: sr });
      buf.copyToChannel(data.subarray(from, to), 0, from - i0);
      if (app.settings.cleanUp) cleanVoice(buf);
      const bufId = newId('b');
      bufs.set(bufId, buf);
      saveBuf(bufId);
      made.push({ id: newId('k'), bufId, start: a, offset: 0, dur: buf.duration, name: `Take ${i + 1}`, takeAt: Date.now() + i, full: to - i0 >= loopLen - sr * 0.05 });
    });
    if (!made.length) {
      if (r.created && !t.clips.length) project.tracks = project.tracks.filter((x) => x !== t);
      render();
      toast('Recording too short — nothing added.');
      return;
    }
    remember(`Loop recording (${made.length} take${made.length > 1 ? 's' : ''})`);
    for (const c of t.clips) if (!c.notes && c.start < b && c.start + c.dur > a) keepTake(t, c);
    for (const k of made) { const { full, ...take } = k; keepTake(t, take); }
    // the last complete pass plays in the song; swap any bar from the others
    const best = [...made].reverse().find((k) => k.full) || made[made.length - 1];
    clearRange(t, a, a + best.dur);
    const c = { id: newId('c'), bufId: best.bufId, start: a, offset: 0, dur: best.dur, name: best.name, fi: 0.01, fo: 0.01 };
    t.clips.push(c);
    t.showTakes = true;
    sel = { track: t.id, clip: c.id };
    render();
    save();
    prepare(t);
    toast(`${made.length} take${made.length > 1 ? 's' : ''} recorded. ${best.name} is in the song — under the track, tap a bar (or drag across) on any other take to use that part instead.`);
  }
  // what you hear in the headphones while singing (optionally with the track's effect)
  let mon = null;
  app.song = {
    addBuffer,
    addNotes,
    // ---- for online saving (cloud.js)
    meta: () => project,
    // the audio to keep online: every clip, and the takes under each track (comping)
    bufIds: () => [...new Set(project.tracks.flatMap((t) => [...t.clips.filter((c) => !c.notes), ...(t.takes || [])].map((c) => c.bufId)))].filter((id) => bufs.has(id)),
    getBuffer: (id) => bufs.get(id),
    exportData: () => { const copy = JSON.parse(JSON.stringify(project)); delete copy.cloudAudio; delete copy.cloudId; return copy; },
    persistLocal,
    openProject(p, map, kept) {
      stopPlayback(false);
      for (const [id, b] of map) { bufs.set(id, b); if (!kept?.has(id)) saveBuf(id); }
      for (const t of p.tracks || []) t.clips = (t.clips || []).filter((c) => bufs.has(c.bufId) || c.notes);
      project = { tracks: [], ...p };
      sel = { track: null, clip: null };
      pos = 0;
      undoStack.length = 0;
      redoStack.length = 0;
      render();
      clearTimeout(saveTimer);
      persistLocal();
      prepareAll();
      ensureNotes();
      lyr?.reload();
      app.song.onOpen?.();
    },
    position: () => (live ? now() : pos),
    renderMix: (master = app.settings.master !== false) => renderAudio({ master }), // DJ decks, reference A/B
    title: () => songName(),
    isPlaying: () => Boolean(live),
    play: (from) => { if (rec) return null; play(from ?? pos); return live && { t0: live.t0, pos0: live.pos0 }; },
    stop: () => stopPlayback(),
    record: () => (rec ? stopRecording() : startRecording()),
    songEnd,
    // ---- for templates and the chord helper
    newSong(title) {
      stopPlayback(false);
      project = { tracks: [], title };
      sel = { track: null, clip: null, section: null };
      pos = 0;
      undoStack.length = 0;
      redoStack.length = 0;
      render();
      app.song.onOpen?.();
    },
    setSections(list) { project.sections = list.map((s) => ({ id: newId('s'), ...s })); render(); save(); },
    patchTrack(id, patch) { const t = trackById(id); if (t) { Object.assign(t, patch); render(); save(); } },
    trackIdOf: (clipId) => clipById(clipId)[0]?.id || null,
    patchTrackOf(clipId, patch) { const [t] = clipById(clipId); if (t) { Object.assign(t, patch); render(); save(); } },
    rerenderClip: (c) => rerender(c),
    addVoiceTrack(opts) { const t = addTrack({ kind: 'voice', fx: 'studio', ...opts }); if (opts.name) t.name = opts.name; sel = { track: t.id, clip: null }; render(); save(); prepare(t); return t; },
    finishTemplate() { pos = 0; undoStack.length = 0; tl.scrollLeft = 0; zoomTo((tl.clientWidth - HEAD - 20) / Math.max(10, songEnd() + 4)); loadUsedRooms(); save(); },
    // ---- listening to a reference track instead of your mix (A/B)
    setListenRef(on) { listenRef = Boolean(on); live?.ab.gain.setTargetAtTime(listenRef ? 0 : 1, audio().currentTime, 0.01); },
    addPlayHook(hk) { playHooks.add(hk); if (live) hk.play?.(now(), audio().currentTime, live); return () => playHooks.delete(hk); },
    // ---- live collaboration
    onTick(fn) { onTick = fn; },
    layout: () => ({ tl, head: HEAD, pps, rowTop: (id) => { const r = tl.querySelector(`[data-lane="${id}"]`); return r ? r.offsetTop : null; } }),
    tracks: () => project.tracks.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    selection: () => ({ ...sel }),
    isRecording: () => Boolean(rec),
    // apply a teammate's change without resetting your playhead, selection or undo
    applyRemote(p, map) {
      for (const [id, b] of map) { bufs.set(id, b); saveBuf(id); }
      const keep = { cloudId: project.cloudId, cloudAudio: { ...(project.cloudAudio || {}), ...(p.cloudAudio || {}) } };
      for (const t of p.tracks || []) t.clips = (t.clips || []).filter((c) => bufs.has(c.bufId) || c.notes);
      remember('Change from jam partner');
      project = { tracks: [], ...p, ...keep };
      if (sel.track && !trackById(sel.track)) sel = { track: null, clip: null, section: null };
      if (sel.clip && !clipById(sel.clip)[1]) sel.clip = null;
      render();
      persistLocal();
      prepareAll();
      ensureNotes();
      lyr?.reload();
      app.song.onOpen?.();
      if (live && !rec) play(now());
    },
    knownBuf: (id) => bufs.has(id),
    // ---- karaoke practice + lyric video
    setDuck(id, level) { if (level == null || level >= 1) duck.delete(id); else duck.set(id, level); if (live && !rec) play(now()); },
    trackAudio: (id) => (trackById(id)?.clips || []).map((c) => ({ start: c.start, offset: c.offset, dur: c.dur, buffer: bufs.get(c.bufId) || null, notes: c.notes || null })),
    lyrics: () => project.lyrics || { text: '', times: [] },
    sections: () => [...(project.sections || [])].sort((a, b) => a.start - b.start),
    allTracks: () => project.tracks.map((t) => ({ id: t.id, name: t.name, kind: t.kind, color: t.color, audio: t.clips.some((c) => !c.notes), notes: t.clips.some((c) => c.notes) })),
    seek(t) { pos = Math.max(0, t); drawPlayhead(); },
    monitorInput() {
      const t = trackById(sel.track);
      const fx = app.settings.monitorFx ? (t?.kind === 'voice' ? t.fx : 'studio') : 'clean';
      const tune = app.settings.monitorTune && t?.kind === 'voice' ? (t.tune || 'off') : 'off';
      const sig = `${fx}|${tune}|${app.settings.key}|${app.settings.scale}`;
      if (!mon || mon.sig !== sig) {
        mon?.chain.output.disconnect();
        mon?.tuner?.disconnect();
        const ctx = audio();
        const chainNodes = voiceChain(ctx, fx);
        chainNodes.output.connect(liveMaster());
        let tuner = null;
        if (tune !== 'off') {
          try {
            tuner = new AudioWorkletNode(ctx, 'sa-live-tune', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: liveTuneSettings(tune, app.settings.key, app.settings.scale) });
            tuner.connect(chainNodes.input);
          } catch { tuner = null; } // processor not loaded yet: plain monitoring
        }
        mon = { sig, chain: chainNodes, tuner };
      }
      return mon.tuner || mon.chain.input;
    },
  };

  // ---------------------------------------------------------- import
  const fileIn = h('input', { type: 'file', accept: 'audio/*,video/mp4,video/webm,video/quicktime', multiple: true, hidden: true });
  fileIn.addEventListener('change', async () => {
    const files = [...fileIn.files];
    fileIn.value = '';
    for (const f of files) await importFile(f);
  });
  async function importFile(file) {
    toast(`Opening ${file.name}…`);
    let buf;
    try { buf = await audio().decodeAudioData(await file.arrayBuffer()); } catch {
      toast(`Couldn’t read ${file.name}. Try an MP3 or WAV.`);
      return;
    }
    const first = !project.tracks.some((t) => t.clips.length);
    const added = addBuffer(buf, { name: cleanName(file.name), kind: 'beat', at: first ? 0 : Math.max(0, pos) });
    if (first) suggestKeyTempo(buf);
    else suggestFit(added.track, added.clip); // a sample / loop: offer to fit it to the song
    toast('Imported. Want only the beat or only the vocals? Press “Separate / remove vocals” under the timeline.');
  }
  // tempo guess that also trusts the length of a loop (2 s at 120 BPM = exactly 1 bar)
  function loopBpm(dur, detected) {
    const opts = [];
    for (const bars of [0.5, 1, 2, 4, 8, 16]) { const b = (240 * bars) / dur; if (b >= 60 && b <= 190) opts.push(b); }
    if (!opts.length || dur > 40) return detected;
    const near = opts.reduce((a, b) => (Math.abs(b - detected) < Math.abs(a - detected) ? b : a));
    return Math.abs(near - detected) / detected < 0.06 ? Math.round(near * 10) / 10 : detected;
  }
  // "This sample is 128 BPM in E minor — fit it to your song?"
  async function suggestFit(t, c) {
    const src = bufs.get(c.bufId);
    if (!src) return;
    suggest.replaceChildren(h('span', {}, L('search', 'Listening to the sample to find its key and tempo…')));
    suggest.hidden = false;
    const r = await analyseSong(src);
    const bpm = loopBpm(src.duration, r.bpm);
    let ratio = app.settings.bpm / bpm;
    while (ratio > 1.45) ratio /= 2;
    while (ratio < 0.69) ratio *= 2;
    // key: compare the home notes (minor keys via their relative major)
    const tonic = (k, s) => (s === 'minor' ? (k + 3) % 12 : k);
    let semis = (tonic(app.settings.key, app.settings.scale) - tonic(r.key, r.scale) + 12) % 12;
    if (semis > 6) semis -= 12;
    const tonal = r.confidence > 0.55;
    const label = `${tonal ? `${NOTE_NAMES[r.key]} ${r.scale} · ` : ''}${bpm} BPM`;
    const close = Math.abs(ratio - 1) < 0.01 && (!tonal || semis === 0);
    const fit = async (withKey) => {
      suggest.replaceChildren(h('span', {}, L('wave', 'Fitting it to your song… (sound quality stays the same)')));
      try {
        const out = await fitBuffer(src, { tempoRatio: ratio, semis: withKey ? semis : 0 });
        remember('Fit sample to song');
        const bufId = newId('b');
        bufs.set(bufId, out);
        saveBuf(bufId);
        c.bufId = bufId;
        c.offset /= ratio;
        c.dur = Math.max(0.05, Math.min(out.duration - c.offset, c.dur / ratio));
        c.name = `${c.name || t.name} (fit)`.slice(0, 40);
        suggest.hidden = true;
        render();
        save();
        toast(`Fitted: now ${app.settings.bpm} BPM${withKey && semis ? `, moved ${semis > 0 ? '+' : ''}${semis} to ${app.keyLabel()}` : ''}. Undo brings the original back.`);
      } catch (e) { suggest.hidden = true; toast(`Couldn’t fit it: ${e.message}`); }
    };
    suggest.replaceChildren(
      h('span', {}, ...L('target', 'This sample sounds like '), h('b', {}, label), close ? ' — it already fits your song.' : ` · your song is ${app.settings.bpm} BPM in ${app.keyLabel()}.`),
      close ? null : h('button', { class: 'btn small primary', type: 'button', onclick: () => fit(tonal) }, tonal ? 'Fit tempo & key' : 'Fit tempo'),
      close || !tonal || !semis ? null : h('button', { class: 'btn small', type: 'button', onclick: () => fit(false) }, 'Tempo only'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { suggest.hidden = true; app.set({ key: r.key, scale: r.scale, bpm: Math.round(bpm) }); toast(`Song set to ${label}`); } }, 'Use its key & tempo for the song'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { suggest.hidden = true; } }, 'Ignore'),
      h('span', { class: 'hint' }, 'Fit = the sample is stretched to your tempo and moved to your key, without sounding sped-up. Drums have no key, so only their tempo changes.'));
  }
  async function suggestKeyTempo(buf) {
    suggest.replaceChildren(h('span', {}, L('search', 'Listening to the beat to find its key and tempo…')));
    suggest.hidden = false;
    const r = await analyseSong(buf);
    const label = `${NOTE_NAMES[r.key]} ${r.scale} · ${r.bpm} BPM`;
    suggest.replaceChildren(
      h('span', {}, ...L('target', 'This beat sounds like '), h('b', {}, label), r.bpm < 100 ? ` (or ${r.bpm * 2} BPM)` : ''),
      h('button', { class: 'btn small primary', type: 'button', onclick: () => { app.set({ key: r.key, scale: r.scale, bpm: r.bpm }); suggest.hidden = true; toast(`Song set to ${label}`); } }, 'Use these'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { suggest.hidden = true; } }, 'Ignore'),
      h('span', { class: 'hint' }, 'Auto-tune uses the key, so it should match the beat. If auto-tune sounds wrong, try the relative key (e.g. C major ↔ A minor) at the top.'),
    );
  }

  // ---------------------------------------------------------- editing
  function selectedClip() { const [t, c] = clipById(sel.clip); return c ? { t, c } : null; }
  function splitClip() {
    const s = selectedClip();
    const at = now();
    const target = s && at > s.c.start + 0.02 && at < s.c.start + s.c.dur - 0.02 ? s
      : (() => { // no clip selected: split the clip under the playhead on the selected track
        const t = trackById(sel.track);
        const c = t?.clips.find((x) => at > x.start + 0.02 && at < x.start + x.dur - 0.02);
        return c ? { t, c } : null;
      })();
    if (!target) return toast('Put the playhead (tap the timeline) on a clip, then press Split.');
    remember('Split clip');
    const { t, c } = target;
    if (c.notes) { saveBuf(c.bufId); delete c.notes; delete c.inst; }
    const left = { ...c, dur: at - c.start, fo: 0 };
    const right = { ...c, id: newId('c'), start: at, offset: c.offset + (at - c.start), dur: c.start + c.dur - at, fi: 0 };
    t.clips.splice(t.clips.indexOf(c), 1, left, right);
    sel = { track: t.id, clip: right.id };
    render();
    save();
  }
  function deleteClip() {
    const s = selectedClip();
    if (!s) return toast('Tap a clip first.');
    remember('Delete clip');
    s.t.clips = s.t.clips.filter((c) => c !== s.c);
    sel.clip = null;
    render();
    save();
  }
  function duplicateClip() {
    const s = selectedClip();
    if (!s) return;
    remember('Duplicate clip');
    const c = { ...s.c, id: newId('c'), start: s.c.start + s.c.dur };
    s.t.clips.push(c);
    sel.clip = c.id;
    render();
    save();
  }
  // undo / redo one step, or several at once (the History list)
  function undo(steps = 1) {
    roll?.close();
    let n = 0;
    for (; n < steps && undoStack.length; n += 1) {
      const e = undoStack.pop();
      redoStack.push({ s: JSON.stringify(project), label: e.label, at: e.at });
      project = JSON.parse(e.s);
    }
    if (!n) return;
    render();
    save();
  }
  function redo(steps = 1) {
    roll?.close();
    let n = 0;
    for (; n < steps && redoStack.length; n += 1) {
      const e = redoStack.pop();
      undoStack.push({ s: JSON.stringify(project), label: e.label, at: e.at });
      project = JSON.parse(e.s);
    }
    if (!n) return;
    render();
    save();
  }
  // ---- History: every change you made, newest first; tap one to go back to just before it
  const histBox = h('div', { class: 'ms-hist', hidden: true, role: 'dialog', 'aria-label': 'History' });
  const clock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  function showHistory(toggleIt = true) {
    if (toggleIt && !histBox.hidden) { histBox.hidden = true; return; }
    const undone = redoStack.map((e, i) => h('li', { class: 'undone' }, h('button', {
      type: 'button', title: 'Bring this change back (redo)',
      onclick: () => { redo(redoStack.length - i); showHistory(false); },
    }, h('span', {}, e.label), h('small', {}, 'undone · tap to redo'))));
    const done = [];
    for (let i = undoStack.length - 1; i >= 0; i -= 1) {
      const e = undoStack[i];
      const steps = undoStack.length - i;
      done.push(h('li', {}, h('button', {
        type: 'button', title: `Go back to just before “${e.label}”${steps > 1 ? ` (undoes ${steps} changes)` : ''}`,
        onclick: () => { undo(steps); showHistory(false); toast(`Back to before “${e.label}”. Changed your mind? Tap it again under “undone”, or press Redo.`); },
      }, h('span', {}, e.label), h('small', {}, clock(e.at)))));
    }
    histBox.replaceChildren(
      h('div', { class: 'ms-hist-head' }, h('b', {}, L('reset', 'History')), h('small', { class: 'muted' }, 'Tap a change to go back to just before it'), tbtn(L('x'), 'Close', () => { histBox.hidden = true; })),
      h('ol', {}, ...undone, h('li', { class: 'now' }, h('b', {}, 'Now'), h('small', {}, 'what you hear')), ...done),
      done.length || undone.length ? null : h('p', { class: 'muted small' }, 'Nothing changed yet. Every edit you make shows up here.'));
    histBox.hidden = false;
  }

  // ---------------------------------------------------------- export
  // the whole song (or one track for stems) as audio
  async function renderAudio({ only = null, master = app.settings.master !== false } = {}) {
    const end = songEnd();
    if (!end) { toast('Add or record something first.'); return null; }
    exportNote.textContent = 'Preparing effects…';
    await Promise.all(project.tracks.map((t) => prepare(t)));
    await loadRooms(usedRooms(), 44100); // real reverbs in the file too
    exportNote.textContent = only ? `Rendering ${trackById(only)?.name || 'track'}…` : 'Mixing your song…';
    const ctx = offline(end + 2.5, 44100);
    const masterGain = ctx.createGain();
    masterGain.gain.value = only ? 1 : project.master ?? 1;
    masterGain.connect(makeOut(ctx));
    buildGraph(ctx, masterGain, 0, 0, only);
    let mixed = await ctx.startRendering();
    if (master && !only) {
      exportNote.textContent = 'Mastering (making it loud and clear)…';
      mixed = (await masterBuffer(mixed)).buffer;
    }
    return mixed;
  }
  async function songFile(format) {
    const buf = await renderAudio();
    if (!buf) return null;
    if (format === 'mp3') {
      try {
        exportNote.textContent = 'Making the MP3…';
        const mp3 = await encodeMp3(buf, 320, (p) => { exportNote.textContent = `Making the MP3… ${Math.round(p * 100)}%`; });
        exportNote.textContent = '';
        return new File([mp3], `${songName()}.mp3`, { type: 'audio/mpeg' });
      } catch (e) {
        toast(`${e.message} — using WAV instead.`);
      }
    }
    exportNote.textContent = '';
    return new File([encodeWav(buf, 24)], `${songName()}.wav`, { type: 'audio/wav' }); // 24-bit: full detail
  }
  const saveFile = (blob, name) => { const a = h('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  async function exportStems() {
    const used = project.tracks.filter((t) => t.clips.length);
    if (!used.length) return toast('Add or record something first.');
    const files = [];
    for (const t of used) {
      const buf = await renderAudio({ only: t.id, master: false });
      files.push({ name: `${String(files.length + 1).padStart(2, '0')} ${t.name.replace(/[\/:*?"<>|]/g, '')}.wav`, blob: encodeWav(buf, 24) });
    }
    exportNote.textContent = 'Packing the ZIP…';
    saveFile(await makeZip(files), `${songName()} - stems.zip`);
    exportNote.textContent = '';
    toast(`${files.length} stems saved (each track on its own, same length, effects included).`);
  }
  // raw vocals for another DAW: every vocal track as one WAV from the song's start (drops in
  // exactly in time), the recordings as they are — no effects, no volume or mixing. Optionally
  // with the track's auto-tune (pitch correction) but still no other effects.
  async function exportDryVocals(withTune) {
    const vox = project.tracks.filter((t) => t.kind === 'voice' && t.clips.some((c) => !c.notes && bufs.has(c.bufId)));
    if (!vox.length) return toast('No recorded vocals yet.');
    const end = songEnd();
    const files = [];
    for (const t of vox) {
      exportNote.textContent = `Vocals: ${t.name}…`;
      if (withTune) await prepare(t);
      const clips = t.clips.filter((c) => !c.notes && bufs.has(c.bufId));
      const sr = bufs.get(clips[0].bufId).sampleRate;
      const ctx = offline(end + 0.5, sr);
      for (const c of clips) {
        const s = ctx.createBufferSource();
        s.buffer = withTune ? clipBuf(t, c) : bufs.get(c.bufId);
        const g = ctx.createGain(); // only the tiny edge fades, so cuts between takes don't click
        const fi = Math.min(c.fi || 0.005, c.dur / 2); const fo = Math.min(c.fo || 0.005, c.dur / 2);
        g.gain.setValueAtTime(0, c.start);
        g.gain.linearRampToValueAtTime(1, c.start + fi);
        g.gain.setValueAtTime(1, c.start + c.dur - fo);
        g.gain.linearRampToValueAtTime(0, c.start + c.dur);
        s.connect(g).connect(ctx.destination);
        s.start(c.start, c.offset, c.dur);
      }
      const out = await ctx.startRendering();
      const mono = new AudioBuffer({ length: out.length, numberOfChannels: 1, sampleRate: sr });
      mono.copyToChannel(out.getChannelData(0), 0);
      files.push({ name: `${String(files.length + 1).padStart(2, '0')} ${t.name.replace(/[/:*?"<>|]/g, '')} (${withTune ? 'tuned' : 'dry'}).wav`, blob: encodeWav(mono, 24) });
    }
    exportNote.textContent = '';
    if (files.length === 1) saveFile(files[0].blob, `${songName()} - ${files[0].name}`);
    else saveFile(await makeZip(files), `${songName()} - vocals (${withTune ? 'tuned' : 'dry'}).zip`);
    toast(`${files.length} vocal file${files.length > 1 ? 's' : ''} saved: 24-bit WAV, ${Math.round(bufs.get(vox[0].clips.find((c) => bufs.has(c.bufId)).bufId).sampleRate / 100) / 10} kHz. Drop ${files.length > 1 ? 'them' : 'it'} at the very start (bar 1) of your DAW and ${files.length > 1 ? 'they line' : 'it lines'} up with the beat.`);
  }
  const songName = () => project.title || `My song ${new Date().toISOString().slice(0, 10)}`;

  // ---------------------------------------------------------- UI
  const playBtn = h('button', { class: 'btn primary', type: 'button', onclick: togglePlay, title: 'Play / pause (Space) · double-tap Space: play from the start' }, L('play', 'Play'));
  const recBtn = h('button', { class: 'btn ms-rec', type: 'button', onclick: () => (rec ? stopRecording() : startRecording()), title: 'Record your voice (R)' }, L('record', 'Record'));
  const timeOut = h('span', { class: 'ms-time' });
  // studio-mode counter: bars:beats:ticks + clock + tempo/key, like a hardware display
  const lcdBars = h('b', { class: 'ms-lcd-bars' });
  const lcdClock = h('span', { class: 'ms-lcd-clock' });
  const lcdInfo = h('span', { class: 'ms-lcd-info' });
  const lcdMeter = h('i', { class: 'ms-lcd-meter', title: 'Master level' });
  const lcd = h('div', { class: 'ms-lcd', 'aria-hidden': 'true' }, h('div', { class: 'ms-lcd-main' }, lcdBars, lcdClock), h('div', { class: 'ms-lcd-side' }, lcdInfo, lcdMeter));
  const tbtn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, 'aria-label': title, onclick }, label);
  // clear on/off switches: the label says what it is AND whether it's on
  const toggle = (key, iconName, label, title) => {
    const state = h('b', { class: 'ms-switch-state' });
    const b = h('button', { type: 'button', class: 'ms-switch', title, 'aria-label': label }, ic(iconName), h('span', {}, label), state);
    const show = () => { const on = Boolean(app.settings[key]); state.textContent = on ? 'On' : 'Off'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); };
    b.addEventListener('click', () => { app.set({ [key]: !app.settings[key] }); if (live && !rec) play(now()); });
    app.onChange((p) => { if (key in p) show(); });
    show();
    return b;
  };
  // ---------------------------------------------------- mixer (console)
  // One channel strip per track, like a desk: tone, sends, left/right, Mute/Solo,
  // a fader and a level meter; plus the master fader. Faders and pans change the
  // sound live; tone and sends restart playback from the same spot.
  const mixBox = h('div', { class: 'ms-mixer', hidden: true, role: 'region', 'aria-label': 'Mixer' });
  const dbText = (v) => (v <= 0.001 ? '-∞' : `${(20 * Math.log10(v)).toFixed(1)}`);
  function renderMixer() {
    if (mixBox.hidden) return;
    const replay = () => { if (live && !rec) play(now()); };
    const small = (t, key, label, min, max, step, fmt, help) => {
      const r = h('input', { type: 'range', min, max, step, value: String(t[key] || 0), 'aria-label': `${t.name} ${label}` });
      r.addEventListener('input', () => { t[key] = Number(r.value); save(); });
      r.addEventListener('change', replay);
      const k = makeKnob(r, { label, format: fmt, size: 30, color: t.color, help });
      k.classList.add('small');
      return k;
    };
    const db = (v) => `${v > 0 ? '+' : ''}${v}`;
    const pct = (v) => `${Math.round(v * 100)}%`;
    const panFmt = (v) => (!v ? 'C' : `${Math.round(Math.abs(v) * 100)}${v < 0 ? 'L' : 'R'}`);
    const sec = (name, help, ...kids) => h('div', { class: 'mx-sec' }, h('div', { class: 'mx-sec-name' }, h('span', {}, name), info(name, help)), ...kids);
    // the level readout under a fader: dB (like a real desk) and the simple 0–100 number
    const readout = (v) => [h('b', {}, v <= 0.0005 ? 'OFF' : `${dbText(v)} dB`), h('small', {}, volText(v))];
    const strips = project.tracks.map((t, i) => {
      const vol = h('input', { type: 'range', min: '0', max: '1.5', step: '0.01', value: String(t.vol ?? 1), 'aria-label': `${t.name} volume` });
      const read = h('output', { class: 'mx-read' }, ...readout(t.vol ?? 1));
      vol.addEventListener('input', () => { t.vol = Number(vol.value); read.replaceChildren(...readout(t.vol)); live?.nodes?.get(t.id)?.g.gain.setTargetAtTime(t.vol * (duck.get(t.id) ?? 1), audio().currentTime, 0.02); save(); });
      vol.addEventListener('change', () => {
        // the mixer redraws: keep the keyboard on the same fader
        const had = mixBox.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
        render();
        if (had) [...mixBox.querySelectorAll('[aria-label]')].find((n) => n.getAttribute('aria-label') === had)?.focus();
      });
      const pan = h('input', { type: 'range', min: '-1', max: '1', step: '0.05', value: String(t.pan || 0), 'aria-label': `${t.name} left / right` });
      pan.addEventListener('input', () => { t.pan = Number(pan.value); live?.nodes?.get(t.id)?.p.pan.setTargetAtTime(t.pan, audio().currentTime, 0.02); save(); });
      const sw = (label, on, cls, help, fn) => h('div', { class: 'mx-sw-wrap' },
        h('button', { type: 'button', class: `mx-sw ${cls}${on ? ' on' : ''}`, 'aria-pressed': String(Boolean(on)), title: on ? `${label} is ON — click to turn it off` : `${label} is off — click to turn it on`, onclick: fn }, h('i', { class: 'mx-led' }), label),
        info(label, help));
      const meter = h('i', { class: 'ms-vmeter', 'data-meter': t.id, title: 'Level while playing: green = good · yellow = loud · red = too loud' });
      return h('div', { class: `ms-strip${sel.track === t.id ? ' sel' : ''}${t.mute ? ' muted' : ''}${t.solo ? ' soloed' : ''}`, style: `--c:${t.color}` },
        h('button', { type: 'button', class: 'ms-strip-name', title: 'Select this track (all its effects & auto-tune open below the timeline)', onclick: () => { sel = { track: t.id, clip: null }; render(); insp.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } }, h('b', {}, String(i + 1)), h('span', {}, t.name)),
        h('small', { class: 'ms-strip-fx', title: 'Voice effect · auto-tune' }, [VOICE_FX[t.fx]?.name, t.tune && t.tune !== 'off' ? (TUNE_STYLES[t.tune]?.name || '').replace(/ \(.*\)/, '') : null].filter((x) => x && x !== 'Clean (no effect)').join(' · ') || 'No effects'),
        sec('EQ', GUIDE.eq, h('div', { class: 'mx-knobs k3' },
          small(t, 'eqHigh', 'High', '-12', '12', '1', db, GUIDE.eqHigh), small(t, 'eqMid', 'Mid', '-12', '12', '1', db, GUIDE.eqMid), small(t, 'eqLow', 'Low', '-12', '12', '1', db, GUIDE.eqLow))),
        sec('Effects', GUIDE.fx, h('div', { class: 'mx-knobs k4' },
          small(t, 'rev', 'Reverb', '0', '1', '0.05', pct, GUIDE.rev), small(t, 'echo', 'Echo', '0', '1', '0.05', pct, GUIDE.echo),
          small(t, 'comp', 'Comp', '0', '1', '0.05', pct, GUIDE.comp), small(t, 'pump', 'Pump', '0', '1', '0.05', pct, GUIDE.pump))),
        h('div', { class: 'mx-panms' },
          (() => { const k = makeKnob(pan, { label: 'Pan', format: panFmt, size: 30, color: t.color, help: GUIDE.pan }); k.classList.add('small'); return k; })(),
          h('div', { class: 'mx-sws' },
            sw('Mute', t.mute, 'mute', GUIDE.mute, () => { remember(t.mute ? 'Unmute' : 'Mute'); t.mute = !t.mute; save(); render(); replay(); }),
            sw('Solo', t.solo, 'solo', GUIDE.solo, () => { remember(t.solo ? 'Unsolo' : 'Solo'); t.solo = !t.solo; save(); render(); replay(); }))),
        h('div', { class: 'mx-fadersec' }, fader(vol, { color: t.color, meter, label: `${t.name} volume`, height: 170 }), info('Volume fader', GUIDE.fader)),
        read);
    });
    const mvol = h('input', { type: 'range', min: '0', max: '1.5', step: '0.01', value: String(project.master ?? 1), 'aria-label': 'Master volume' });
    const mread = h('output', { class: 'mx-read' }, ...readout(project.master ?? 1));
    // a master at OFF silences the whole song: say so plainly
    const mwarn = h('p', { class: 'mx-warn', role: 'status', hidden: (project.master ?? 1) > 0.0005 }, 'Master is OFF, so you will hear nothing. Double-click the fader (or drag it up) to turn it back on.');
    mvol.addEventListener('input', () => { project.master = Number(mvol.value); mwarn.hidden = project.master > 0.0005; mread.replaceChildren(...readout(project.master)); live?.bus.gain.setTargetAtTime(project.master, audio().currentTime, 0.02); save(); });
    const master = h('div', { class: 'ms-strip master' },
      h('div', { class: 'ms-strip-name' }, h('span', {}, 'Master')),
      h('small', { class: 'ms-strip-fx' }, app.settings.master !== false ? 'Mastered on export' : 'No mastering'),
      h('div', { class: 'mx-fadersec' }, fader(mvol, { color: '#ffd36b', meter: h('i', { class: 'ms-vmeter', 'data-meter': 'master' }), label: 'Master volume', height: 250 }), info('Master volume', GUIDE.master)),
      mread, mwarn);
    mixBox.replaceChildren(
      h('div', { class: 'ms-mixer-strips' }, ...(strips.length ? strips : [h('p', { class: 'muted small ms-mixer-empty' }, 'Add or record a track to see its channel here.')]), master),
      h('p', { class: 'hint mx-legend' }, h('b', {}, 'How it works: '), 'each column is one track. Fader up = louder. ', h('b', {}, 'Mute'), ' = turn the track off (red). ', h('b', {}, 'Solo'), ' = hear only this track (yellow). ', h('b', {}, 'Pan'), ' = left / right speaker. Knobs light up in the track’s colour when they’re doing something. Press any ', h('b', {}, '!'), ' to see what a control does.'));
  }
  const mixBtn = tbtn(L('sliders', 'Mixer'), 'Show the mixer: a channel strip for every track', () => { mixBox.hidden = !mixBox.hidden; mixBtn.classList.toggle('primary', !mixBox.hidden); renderMixer(); if (!mixBox.hidden) mixBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  // taller tracks = bigger, more detailed waveforms
  const heightSel = h('select', { class: 'ms-hsel', 'aria-label': 'Track height', title: 'Track height: taller tracks show more detail in the waveform' },
    ...[['s', 'Height: S'], ['m', 'Height: M'], ['l', 'Height: L'], ['xl', 'Height: XL']].map(([v, n]) => h('option', { value: v }, n)));
  heightSel.value = TRACK_H[app.settings.trackH] ? app.settings.trackH : 's';
  heightSel.addEventListener('change', () => { app.set({ trackH: heightSel.value }); render(); });
  const zoomTo = (z) => {
    const t = live ? now() : pos;
    const x = HEAD + t * pps - tl.scrollLeft;
    pps = Math.min(20000, Math.max(6, z)); // far enough in to see the wave itself
    render();
    tl.scrollLeft = HEAD + t * pps - x;
  };
  // ---- Output monitor: what actually goes to your speakers / headphones, like a hardware unit.
  // PEAK (dBFS) · LOUDNESS (LUFS, streaming target about −14) · LIMIT (how much the safety limiter
  // is turning down). The speakers are always protected by that limiter; this shows when to turn down.
  const outMon = (() => {
    const bar = h('i', { class: 'om-led' });
    const lamp = h('span', { class: 'om-clip', title: 'Lights up if the mix went over 0 dB. Click to reset.' }, 'CLIP');
    const peakN = h('b', {}, '—'); const loudN = h('b', {}, '—'); const limN = h('b', {}, '0');
    const word = h('span', { class: 'om-word' }, 'Press play');
    const buf = new Float32Array(2048);
    let held = -96; let heldAt = 0; let ms = 0; let last = 0; let over = false; let shown = 0;
    lamp.addEventListener('click', () => { over = false; lamp.classList.remove('on'); });
    const pct = (d) => Math.max(0, Math.min(100, ((d + 48) / 48) * 100));
    const el = h('div', { class: 'ms-outmon', title: 'Output monitor: green = good, yellow = loud, red = too loud. Your speakers are protected by a safety limiter.' },
      h('div', { class: 'om-top' }, h('small', {}, 'OUTPUT'), h('span', { class: 'om-meter' }, bar, h('span', { class: 'om-scale', 'aria-hidden': 'true' }, ...[-48, -24, -12, -6, -3, 0].map((d) => h('em', { style: `left:${pct(d)}%` }, String(d))))), lamp),
      h('div', { class: 'om-read' }, h('span', {}, h('small', {}, 'PEAK'), peakN), h('span', {}, h('small', {}, 'LUFS'), loudN), h('span', {}, h('small', {}, 'LIMIT'), limN), word));
    function update(meters) {
      const an = meters?.get('master'); const k = meters?.get('loud');
      if (!an) { bar.style.setProperty('--lvl', '0%'); bar.style.setProperty('--hold', '0%'); held = -96; ms = 0; last = 0; if (word.textContent !== 'Press play') { word.textContent = 'Press play'; word.className = 'om-word'; peakN.textContent = '—'; loudN.textContent = '—'; limN.textContent = '0'; } return; }
      const d = buf.subarray(0, an.fftSize); an.getFloatTimeDomainData(d);
      let p = 0; for (let i = 0; i < d.length; i += 1) { const v = Math.abs(d[i]); if (v > p) p = v; }
      const db = 20 * Math.log10(p || 1e-6);
      const t = performance.now();
      if (db >= held) { held = db; heldAt = t; } else if (t - heldAt > 1500) held = Math.max(db, held - 0.5);
      if (p >= 1) { over = true; lamp.classList.add('on'); }
      // short-term loudness: the K-weighted power, smoothed over about 3 seconds
      if (k) {
        const kd = buf.subarray(0, k.fftSize); k.getFloatTimeDomainData(kd);
        let s = 0; for (let i = 0; i < kd.length; i += 1) s += kd[i] * kd[i];
        const dt = last ? Math.min(0.25, (t - last) / 1000) : 0.016; last = t;
        ms += ((s / kd.length) - ms) * (dt / 3);
      }
      bar.style.setProperty('--lvl', `${pct(db)}%`);
      bar.style.setProperty('--hold', `${pct(held)}%`);
      if (t - shown < 200) return; // numbers 5× a second: easy to read
      shown = t;
      const lufs = ms > 1e-10 ? -0.691 + 10 * Math.log10(ms) + 3.01 : -99;
      const red = liveMaster().comp?.reduction || 0;
      peakN.textContent = held < -90 ? '—' : held.toFixed(1);
      loudN.textContent = lufs < -70 ? '—' : lufs.toFixed(1);
      limN.textContent = red < -0.3 ? red.toFixed(1) : '0';
      const [w, cls] = over || held > -1 || red < -6 ? ['Too hot — turn the Master down', 'bad']
        : red < -2.5 || held > -3 ? ['Loud — limiter is squeezing it', 'warn']
          : held < -24 ? ['Quiet — turn up or press Fix levels', 'warn']
            : ['Good level ✓', 'ok'];
      if (word.textContent !== w) { word.textContent = w; word.className = `om-word ${cls}`; }
    }
    return { el, update };
  })();

  // ---- Fix levels: measures every track and sets the volumes so each sits at a healthy level
  // (vocals a little on top), the mix peaks with headroom and nothing has to be dragged to "Low".
  async function autoLevel(btn) {
    const used = project.tracks.filter((t) => t.clips.length && !t.mute);
    if (!used.length) return toast('Add or record something first.');
    btn.disabled = true;
    try {
      await Promise.all(used.map((t) => prepare(t)));
      await loadRooms(usedRooms(), 44100);
      const from = Math.max(0, Math.min(...used.flatMap((t) => t.clips.map((c) => c.start))));
      const len = Math.min(150, songEnd() - from) + 1; // up to 2½ minutes is plenty to judge
      const res = [];
      for (let i = 0; i < used.length; i += 1) {
        const t = used[i];
        exportNote.textContent = `Measuring ${t.name} (${i + 1} of ${used.length})…`;
        const ctx = offline(len, 44100);
        buildGraph(ctx, ctx.destination, from, 0, t.id);
        const out = await ctx.startRendering();
        // loudness of the parts where the track plays (100 ms windows above −50 dB), and its peak
        const L = out.getChannelData(0); const R = out.getChannelData(1);
        const win = 4410; let pow = 0; let wins = 0; let peak = 0;
        for (let s = 0; s + win <= L.length; s += win) {
          let e = 0;
          for (let j = s; j < s + win; j += 1) { const v = (L[j] + R[j]) / 2; e += v * v; const a = Math.max(Math.abs(L[j]), Math.abs(R[j])); if (a > peak) peak = a; }
          e /= win;
          if (e > 1e-5) { pow += e; wins += 1; }
        }
        if (!wins) continue;
        res.push({ t, rms: 10 * Math.log10(pow / wins), peak: 20 * Math.log10(peak || 1e-6) });
      }
      if (!res.length) return toast('Nothing loud enough to measure.');
      remember('Fix levels');
      const target = (t) => (t.kind === 'voice' ? -17 : t.kind === 'beat' ? -19 : -21); // lead vocal on top
      let sum = 0;
      for (const r of res) {
        const v0 = r.t.vol ?? 1;
        let change = target(r.t) - r.rms;
        change = Math.min(change, -5 - r.peak); // keep each track's peaks below −5 dB
        const v = Math.max(0.05, Math.min(1.5, v0 * 10 ** (change / 20)));
        r.t.vol = Math.round(v * 100) / 100;
        sum += 10 ** ((r.rms + 20 * Math.log10(v / v0)) / 10);
      }
      // master: the whole mix around −15 dB average, so it's full but has room before the limiter
      const mix = 10 * Math.log10(sum);
      project.master = Math.round(Math.max(0.3, Math.min(1.2, 10 ** ((-15 - mix) / 20))) * 100) / 100;
      save();
      render();
      if (!mixBox.hidden) renderMixer();
      if (live && !rec) play(now());
      toast(`Levels fixed for ${res.length} track${res.length > 1 ? 's' : ''}: vocals on top, everything in the green, master ${Math.round((project.master / 1.5) * 100)}. Undo (Ctrl+Z) if you liked it before.`);
    } catch (e) { toast(`Couldn’t fix levels: ${e.message}`); } finally { exportNote.textContent = ''; btn.disabled = false; }
  }
  const levelBtn = tbtn(L('sliders', 'Fix levels'), 'Measures every track and sets all the volumes for you: vocals on top, every meter in the green, the mix loud but never clipping (Undo puts it back)', (e) => autoLevel(e.currentTarget));

  const transport = h('div', { class: 'ms-transport' },
    tbtn(L('skipback'), 'Back to start (Home)', () => { pos = 0; if (live) play(0); drawPlayhead(); tl.scrollLeft = 0; }),
    playBtn, recBtn, timeOut, lcd, outMon.el, levelBtn, info('Output monitor', GUIDE.outmon),
    h('span', { class: 'ms-sep' }),
    tbtn(L('undo'), 'Undo (Ctrl+Z)', () => undo()), tbtn(L('redo'), 'Redo (Ctrl+Y)', () => redo()),
    tbtn(L('reset', 'History'), 'See every change you made and go back to any of them (H)', () => showHistory()),
    h('span', { class: 'ms-sep' }),
    toggle('metronome', 'tuner', 'Metronome', 'A tick-tock sound on every beat while playing and recording — helps you stay in time. It is never in your exported song.'),
    toggle('snap', 'grid', 'Snap to beat', 'When you drag a clip it lines up exactly with the beat. Turn Off to place clips freely (e.g. to fix a voice that is a little late).'),
    info('Snap to beat', GUIDE.snap),
    mixBtn, info('Mixer', GUIDE.mixer),
    h('span', { class: 'ms-zoom' }, heightSel, tbtn(L('zoomout'), 'Zoom out', () => zoomTo(pps / 1.5)), tbtn(L('zoomin'), 'Zoom in', () => zoomTo(pps * 1.5)), tbtn(L('fit', 'Fit'), 'Fit the whole song', () => zoomTo((tl.clientWidth - HEAD - 20) / Math.max(10, songEnd() + 4)))),
  );
  const addBar = h('div', { class: 'ms-addbar' },
    tbtn(L('import', 'Import song / instrumental'), 'MP3, WAV, M4A… (several at once is fine)', () => fileIn.click(), 'btn small primary'),
    tbtn(L('mic', 'New voice track'), 'Add an empty track to record on', () => { remember('New voice track'); const t = addTrack({ kind: 'voice', fx: 'studio' }); sel = { track: t.id, clip: null }; render(); save(); }),
    tbtn(L('drum', 'Make a beat'), 'Open the Beat maker', () => app.go('beats')),
    tbtn(L('piano', 'Add keys / melody'), 'Open the Keys', () => app.go('keys')),
    tbtn(L('target', 'Practice (karaoke)'), 'Sing along with your song and get a pitch score for every line', () => practice.toggle()),
    fileIn);
  const findBeat = findBeatPanel(app, { onImport: () => fileIn.click(), importFile: (f) => importFile(f) });
  addBar.append(tbtn(L('search', 'Find a beat (YouTube)'), 'Search YouTube / BeatStars for type beats with a free download, preview them here, then import the file', () => findBeat.toggle()));
  const suggest = h('div', { class: 'ms-suggest', hidden: true });
  const tl = h('div', { class: 'ms-tl', tabindex: '-1' });
  // ---------------------------------------------- separate a song into parts
  const STEMS = {
    instrumental: 'Remove vocals (instrumental)',
    vocals: 'Vocals only (acapella)',
    drums: 'Drums only',
    nodrums: 'Remove drums',
    bass: 'Bass only',
    music: 'Music only (no vocals, no drums)',
  };
  const sepBox = h('div', { class: 'ms-stems', hidden: true });
  function openSeparate(t, c) {
    const mute = h('input', { type: 'checkbox', checked: true });
    const status = h('span', { class: 'muted small', role: 'status' });
    const bar = h('div', { class: 'progress', hidden: true }, h('i'));
    const run = async (stem, btn) => {
      sepBox.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      bar.hidden = false;
      status.textContent = `${STEMS[stem]}… this can take a little while for a full song.`;
      try {
        const buf = bufs.get(c.bufId);
        const L = buf.getChannelData(0).slice();
        const R = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
        const worker = new Worker('/js/music/separate-worker.js');
        const res = await new Promise((resolve, reject) => {
          worker.onmessage = (e) => {
            if (e.data.progress !== undefined) bar.firstChild.style.width = `${Math.round(e.data.progress * 100)}%`;
            else resolve(e.data);
          };
          worker.onerror = (e) => reject(new Error(e.message || 'worker failed'));
          worker.postMessage({ L, R, sr: buf.sampleRate, stem }, [L.buffer, R.buffer]);
        });
        worker.terminate();
        const out = new AudioBuffer({ length: buf.length, numberOfChannels: 2, sampleRate: buf.sampleRate });
        out.copyToChannel(res.L, 0);
        out.copyToChannel(res.R, 1);
        remember('Separate track');
        const bufId = newId('b');
        bufs.set(bufId, out);
        saveBuf(bufId);
        const nt = addTrack({ name: `${STEMS[stem].replace(/ \(.*\)/, '')} – ${t.name}`.slice(0, 30), kind: stem === 'vocals' ? 'voice' : 'beat', fx: 'clean' });
        project.tracks.splice(project.tracks.indexOf(nt), 1);
        project.tracks.splice(project.tracks.indexOf(t) + 1, 0, nt);
        nt.clips.push({ ...c, id: newId('c'), bufId, name: STEMS[stem] });
        if (mute.checked) t.mute = true;
        sel = { track: nt.id, clip: null };
        sepBox.hidden = true;
        render();
        save();
        toast(res.stereo ? `Done — “${STEMS[stem]}” is on a new track${mute.checked ? ' (the original is muted)' : ''}.` : 'Done, but this file is mono (no left/right), so vocals can’t be separated well. Drums/bass work best on mono files.');
      } catch (e) {
        status.textContent = `Couldn’t separate: ${e.message}`;
        sepBox.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        bar.hidden = true;
      }
    };
    sepBox.replaceChildren(
      h('div', { class: 'ms-stems-head' }, h('b', {}, L('layers', `Separate “${c.name || t.name}”`)), tbtn(L('x'), 'Close', () => { sepBox.hidden = true; })),
      h('p', { class: 'hint' }, 'Pick what you want to keep. The result goes on a new track at the same place, so you can still mix them. Best on stereo songs from streaming/MP3; it’s done on this device and nothing is uploaded.'),
      h('div', { class: 'ms-chips' }, ...Object.entries(STEMS).map(([id, name]) => h('button', { type: 'button', class: 'ms-chip', onclick: (e) => run(id, e.target) }, name))),
      h('label', { class: 'check' }, mute, 'Mute the original track'),
      bar, status);
    sepBox.hidden = false;
  }

  // ---- piano roll (opens under the timeline)
  const rollBox = h('div', { class: 'ms-rollbox' });
  let roll = null;
  function openRoll(c) {
    roll?.close();
    let pending = 0;
    roll = pianoRoll(app, {
      clip: c,
      onChange: (before) => {
        if (before) { remember('Edit notes'); return; }
        clearTimeout(pending);
        pending = setTimeout(() => rerender(c), 250);
      },
      onPlay: () => { pos = c.start; play(c.start); },
      onClose: () => { roll = null; render(); },
    });
    rollBox.replaceChildren(roll.el);
    requestAnimationFrame(() => rollBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }
  async function newNotesClip(kind) {
    const at = Math.round(Math.max(0, pos) / barSec()) * barSec();
    if (kind === 'pads') await addNotes({ notes: [], inst: 'pads', at, name: 'Drums', kind: 'beat', bars: 2, open: true });
    else await addNotes({ notes: [], inst: app.view('keys').api.inst?.() || 'sf_grand', at, name: 'Melody', kind: 'keys', bars: 4, open: true });
    toast('Click in the grid to add notes. Press Play to hear them.');
  }
  const clipBar = h('div', { class: 'ms-clipbar' });
  const insp = h('div', { class: 'ms-insp' });
  const exportNote = h('span', { class: 'muted small', role: 'status' });
  const micBox = micPanel(app);
  const exportBar = h('div', { class: 'ms-export' },
    tbtn(L('send', 'Publish as a new track'), 'Mix the song and open it in “New recording” so you can publish it', async (e) => {
      e.target.disabled = true;
      try { const file = await songFile('mp3'); if (file) app.useFile(file); } finally { e.target.disabled = false; }
    }, 'btn primary'),
    tbtn(L('download', 'Download MP3'), 'Small file, great for sharing (320 kbps)', async (e) => {
      e.target.disabled = true;
      try { const f = await songFile('mp3'); if (f) saveFile(f, f.name); } finally { e.target.disabled = false; }
    }),
    tbtn(L('download', 'Download WAV'), 'Best quality (24-bit, every detail), for release and distributors', async (e) => {
      e.target.disabled = true;
      try { const f = await songFile('wav'); if (f) saveFile(f, f.name); } finally { e.target.disabled = false; }
    }),
    tbtn(L('palette', 'Make a video'), 'A lyric / visualizer video for Reels, TikTok, Shorts or YouTube', () => video.toggle()),
    tbtn(L('send', 'Share for feedback'), 'Make a private listen link: friends or a producer can listen and leave comments at a moment in the song', async (e) => {
      e.target.disabled = true;
      try { await shareForFeedback(); } catch (err) { exportNote.textContent = ''; toast(`Couldn’t share: ${err.message}`); } finally { e.target.disabled = false; }
    }),
    tbtn(L('layers', 'Download stems (ZIP)'), 'Every track as its own WAV file, for a mix engineer', async (e) => {
      e.target.disabled = true;
      try { await exportStems(); } finally { e.target.disabled = false; }
    }),
    tbtn(L('mic', 'Vocals for my DAW (dry WAV)'), 'Your vocal tracks exactly as recorded: no effects, no mixing, 24-bit WAV from the song start, so you can add your own plugins in Ableton / FL / Logic', async (e) => {
      e.target.disabled = true;
      try { await exportDryVocals(false); } catch (err) { exportNote.textContent = ''; toast(`Couldn’t export: ${err.message}`); } finally { e.target.disabled = false; }
    }),
    tbtn(L('mic', 'Vocals + auto-tune only'), 'The same, but with each track’s auto-tune (pitch correction) — still no other effects', async (e) => {
      e.target.disabled = true;
      try { await exportDryVocals(true); } catch (err) { exportNote.textContent = ''; toast(`Couldn’t export: ${err.message}`); } finally { e.target.disabled = false; }
    }),
    (() => {
      const c = h('input', { type: 'checkbox' });
      c.checked = app.settings.master !== false;
      c.addEventListener('change', () => app.set({ master: c.checked }));
      return h('label', { class: 'check', title: 'Glue compression, a little shine and streaming loudness (about -14 LUFS) with a limiter so it never distorts' }, c, 'Master my song (loud & clear, like streaming)');
    })(),
    exportNote);

  function drawPlayhead(t = live ? now() : pos) {
    lyr?.update(t);
    const ph = tl.querySelector('.ms-playhead');
    if (ph) ph.style.transform = `translateX(${HEAD + Math.max(0, t) * pps}px)`;
    const bar = Math.floor(Math.max(0, t) / barSec()) + 1;
    const beat = Math.floor((Math.max(0, t) % barSec()) / beatSec()) + 1;
    timeOut.textContent = `${fmtTime(t)}  ·  bar ${bar}.${beat}`;
    const tick = Math.floor(((Math.max(0, t) % beatSec()) / beatSec()) * 960);
    lcdBars.textContent = `${String(bar).padStart(3, '0')}:${String(beat).padStart(2, '0')}:${String(tick).padStart(3, '0')}`;
    lcdClock.textContent = fmtTime(t);
    lcdInfo.textContent = `${app.settings.bpm} BPM · ${app.keyLabel()}`;
    if (live) {
      const x = HEAD + t * pps;
      if (x > tl.scrollLeft + tl.clientWidth - 40) tl.scrollLeft = x - HEAD - 40;
      else if (x < tl.scrollLeft + HEAD) tl.scrollLeft = Math.max(0, x - HEAD - 40);
    }
  }

  function drawClip(canvas, c, color) {
    if (c.notes) {
      const w = Math.min(8000, Math.max(1, Math.round(c.dur * pps)));
      const hh = 44;
      canvas.width = w;
      canvas.height = hh;
      const g = canvas.getContext('2d');
      g.fillStyle = color;
      const ms = c.notes.map((n) => n.m);
      const lo = Math.min(...ms, 60);
      const hi = Math.max(...ms, lo + 6);
      for (const n of c.notes) {
        const x = ((n.t - c.offset) / c.dur) * w;
        const y = 4 + (1 - (n.m - lo) / (hi - lo || 1)) * (hh - 10);
        g.fillRect(x, y, Math.max(2, (n.d / c.dur) * w - 1), 3);
      }
      return;
    }
    const buf = bufs.get(c.bufId);
    if (!buf) return;
    if (!peakCache.has(c.bufId)) peakCache.set(c.bufId, wavePeaks(buf));
    const { perSec, ch } = peakCache.get(c.bufId);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    // which part to draw: the whole clip, or (zoomed far in) what's on screen plus a screen each side
    let s0 = 0; let s1 = c.dur;
    if (c.dur * pps * dpr > WAVE_MAX && tl.clientWidth) {
      const vw = tl.clientWidth;
      const st = c.start ?? 0;
      s0 = Math.max(0, (tl.scrollLeft - vw) / pps - st);
      s1 = Math.min(c.dur, s0 + WAVE_MAX / dpr / pps);
      if (s1 <= s0) { s0 = Math.max(0, c.dur - WAVE_MAX / dpr / pps); s1 = c.dur; }
      canvas.dataset.win = '1';
      canvas.style.left = `${s0 * pps}px`;
      canvas.style.width = `${(s1 - s0) * pps}px`;
    } else {
      delete canvas.dataset.win;
      canvas.style.left = '';
      canvas.style.width = '';
    }
    waveWin.set(canvas, { c, color, s0, s1 });
    const segDur = s1 - s0;
    const w = Math.min(WAVE_MAX, Math.max(1, Math.round(segDur * pps * dpr)));
    const cssH = canvas.clientHeight || (trackH() - (app.settings.studioMode ? 22 : 26));
    const hh = Math.max(20, Math.round(cssH * dpr));
    canvas.width = w;
    canvas.height = hh;
    const g = canvas.getContext('2d');
    const band = hh / ch.length;
    const sr = buf.sampleRate;
    const t0 = c.offset + s0; // seconds into the recording at the canvas's left edge
    const spp = (segDur * sr) / w; // recorded samples per canvas pixel
    const raw = spp < 220; // zoomed in: read the real samples, not the overview
    const len = ch[0].max.length;
    const lo = new Float32Array(w); const hi = new Float32Array(w); const rm = new Float32Array(w);
    for (let k = 0; k < ch.length; k += 1) {
      const mid = band * (k + 0.5);
      const amp = band * 0.47;
      g.fillStyle = '#00000040';
      g.fillRect(0, Math.round(mid), w, Math.max(1, dpr));
      if (raw && spp < 2) {
        // so close you see the wave itself: a line through the samples (dots when very close)
        const d = buf.getChannelData(Math.min(k, buf.numberOfChannels - 1));
        g.strokeStyle = color;
        g.lineWidth = Math.max(1, dpr * 1.2);
        g.beginPath();
        for (let x = 0; x < w; x += 1) {
          const p = t0 * sr + x * spp;
          const i = Math.floor(p); const f = p - i;
          const v = (d[i] || 0) * (1 - f) + (d[i + 1] || 0) * f;
          if (x) g.lineTo(x, mid - v * amp); else g.moveTo(x, mid - v * amp);
        }
        g.stroke();
        if (spp < 0.35) {
          g.fillStyle = '#fff';
          for (let i = Math.ceil(t0 * sr); i <= (t0 + segDur) * sr; i += 1) g.fillRect((i - t0 * sr) / spp - dpr, mid - (d[i] || 0) * amp - dpr, dpr * 2, dpr * 2);
        }
        if (k) { g.fillStyle = '#0000005a'; g.fillRect(0, Math.round(band * k), w, Math.max(1, dpr)); }
        continue;
      }
      if (raw) {
        const d = buf.getChannelData(Math.min(k, buf.numberOfChannels - 1));
        for (let x = 0; x < w; x += 1) {
          const i0 = Math.floor(t0 * sr + x * spp);
          const i1 = Math.max(i0 + 1, Math.floor(t0 * sr + (x + 1) * spp));
          let l = Infinity; let u = -Infinity; let sq = 0; let n = 0;
          for (let i = Math.max(0, i0); i < i1 && i < d.length; i += 1) { const v = d[i]; if (v < l) l = v; if (v > u) u = v; sq += v * v; n += 1; }
          if (!n) { l = 0; u = 0; }
          lo[x] = l; hi[x] = u; rm[x] = n ? Math.sqrt(sq / n) : 0;
        }
      } else {
        const { min, max, rms } = ch[k];
        for (let x = 0; x < w; x += 1) {
          const a = (t0 + (x / w) * segDur) * perSec;
          const i0 = Math.floor(a);
          const i1 = Math.max(i0 + 1, Math.floor((t0 + ((x + 1) / w) * segDur) * perSec));
          let l = 0; let u = 0; let r = 0;
          for (let i = i0; i < i1 && i < len; i += 1) { if (min[i] < l) l = min[i]; if (max[i] > u) u = max[i]; if (rms[i] > r) r = rms[i]; }
          lo[x] = l; hi[x] = u; rm[x] = r;
        }
      }
      const shape = (top, bottom) => {
        g.beginPath();
        g.moveTo(0, mid - top(0) * amp);
        for (let x = 1; x < w; x += 1) g.lineTo(x, mid - top(x) * amp);
        for (let x = w - 1; x >= 0; x -= 1) g.lineTo(x, mid - bottom(x) * amp);
        g.closePath();
        g.fill();
      };
      // Sonar-style: the outline is the peak (min..max), the brighter core is the RMS (how loud it sounds)
      g.fillStyle = color;
      if (raw && spp < 40) {
        // zoomed in: the true wave shape (each pixel spans only its own samples, at least a hairline thick)
        const px = dpr / amp;
        shape((x) => Math.max(hi[x], lo[x] + px), (x) => Math.min(lo[x], hi[x] - px));
      } else {
        shape((x) => Math.max(hi[x], 0.004), (x) => Math.min(lo[x], -0.004));
        g.fillStyle = '#ffffffa0';
        shape((x) => Math.min(rm[x], hi[x]), (x) => -Math.min(rm[x], -lo[x]));
      }
      // anything at full scale is clipping: mark it red like a DAW does
      g.fillStyle = '#ff3b3b';
      for (let x = 0; x < w; x += 1) if (hi[x] > 0.995 || lo[x] < -0.995) g.fillRect(x, band * k, 1, band);
      if (k) { g.fillStyle = '#0000005a'; g.fillRect(0, Math.round(band * k), w, Math.max(1, dpr)); }
    }
  }
  // waveforms are drawn before the page lays them out: redraw any whose real height differs (sharp, not stretched)
  function fixWaveHeights() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    for (const cv of tl.querySelectorAll('canvas.ms-wave')) {
      const a = waveWin.get(cv);
      if (a && cv.clientHeight && Math.abs(cv.height - Math.round(cv.clientHeight * dpr)) > 2) drawClip(cv, a.c, a.color);
    }
  }
  // zoomed far in, long clips draw only what's on screen: redraw as you scroll
  let waveRaf = 0;
  tl.addEventListener('scroll', () => {
    cancelAnimationFrame(waveRaf);
    waveRaf = requestAnimationFrame(() => {
      const vw = tl.clientWidth;
      for (const cv of tl.querySelectorAll('canvas[data-win]')) {
        const a = waveWin.get(cv);
        if (!a) continue;
        const st = a.c.start ?? 0;
        const need0 = Math.max(0, tl.scrollLeft / pps - st); const need1 = Math.min(a.c.dur, (tl.scrollLeft + vw) / pps - st);
        if (need1 > need0 && (need0 < a.s0 || need1 > a.s1)) drawClip(cv, a.c, a.color);
      }
    });
  }, { passive: true });

  // ---- while dragging near an edge of the timeline, the view scrolls along with you
  // (left/right always; up/down too when a clip can move to another track).
  // One small loop that runs only during a drag; stops as soon as you let go.
  function edgeScroll(onScroll) {
    let x = null; let y = null; let id = 0;
    const tick = () => {
      id = 0;
      if (x === null) return;
      const r = tl.getBoundingClientRect();
      const zone = 56;
      const left = r.left + HEAD; const right = r.right;
      let v = 0;
      if (x > right - zone) v = Math.min(1, (x - (right - zone)) / zone);
      else if (x < left + zone && tl.scrollLeft > 0) v = -Math.min(1, ((left + zone) - x) / zone);
      let vy = 0;
      if (y !== null) {
        const top = r.top + 30; const vz = 44;
        if (y > r.bottom - vz) vy = Math.min(1, (y - (r.bottom - vz)) / vz);
        else if (y < top + vz && tl.scrollTop > 0) vy = -Math.min(1, ((top + vz) - y) / vz);
      }
      if (!v && !vy) return;
      const beforeY = tl.scrollTop;
      if (vy) tl.scrollTop = Math.max(0, beforeY + Math.round(vy * 14));
      // near the end of the song: make the lanes longer so you can keep going
      if (v > 0 && tl.scrollLeft + tl.clientWidth >= tl.scrollWidth - 4) {
        const w = tl.scrollWidth - HEAD + 400;
        for (const n of tl.querySelectorAll('.ms-lane, .ms-ruler, .ms-seclane')) n.style.width = `${w}px`;
      }
      const before = tl.scrollLeft;
      if (v) tl.scrollLeft = Math.max(0, before + Math.round(v * 18));
      if (tl.scrollLeft !== before || tl.scrollTop !== beforeY) onScroll();
      id = requestAnimationFrame(tick);
    };
    return {
      at(clientX, clientY = null) { x = clientX; y = clientY; if (!id) id = requestAnimationFrame(tick); },
      stop() { x = null; y = null; cancelAnimationFrame(id); id = 0; },
    };
  }

  // ---- clip dragging: move, or trim with the edges
  function clipPointer(e, t, c, el) {
    if (e.target.dataset.fade) { fadePointer(e, t, c, el, e.target.dataset.fade); return; }
    e.stopPropagation();
    const edge = e.target.dataset.edge || null;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const sl0 = tl.scrollLeft;
    const st0 = tl.scrollTop;
    let lastEv = e;
    // a plain move can also go up/down onto another track: remember where every track's lane is
    const rows = edge ? [] : [...tl.querySelectorAll('.ms-lane[data-lane]')].map((n) => {
      const b = n.getBoundingClientRect();
      return { n, t: project.tracks.find((x) => x.id === n.dataset.lane), top: b.top, bottom: b.bottom };
    }).filter((r) => r.t);
    const home = rows.find((r) => r.t === t);
    let dest = home;
    const orig = { ...c };
    let before = null; // undo copy: taken when the drag really starts, so a tap costs nothing
    const bufDur = bufs.get(c.bufId)?.duration || c.offset + c.dur;
    let moved = false;
    try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    // Vocal edges trim freely (word-exact); everything else follows Snap. Shift flips it while dragging.
    const snapOn = (ev) => (edge && t.kind === 'voice' ? false : Boolean(app.settings.snap)) !== ev.shiftKey;
    const sn = (x, ev) => (snapOn(ev) ? Math.round(x / (beatSec() / 4)) * (beatSec() / 4) : x);
    // while trimming: the whole recording shows faded behind the clip (see the words you cut),
    // the clip's own waveform stays put under the edge, and a label shows the numbers
    const lane = el.parentElement;
    const wave = el.querySelector('canvas.ms-wave');
    let ghost = null;
    const tip = h('div', { class: 'ms-trimtip', role: 'status' });
    let paintRaf = 0;
    // smooth like a video editor: the clip follows the pointer once per screen frame, and a plain
    // move only slides the clip on the graphics card (no page re-layout) until you let go
    const paint = () => {
      paintRaf = 0;
      if (edge) {
        el.style.left = `${c.start * pps}px`;
        el.style.width = `${c.dur * pps}px`;
        if (wave) drawClip(wave, c, t.color);
      } else {
        el.style.transform = `translate3d(${(c.start - orig.start) * pps}px,${dest && home ? dest.top - home.top : 0}px,0)`;
        for (const r of rows) r.n.classList.toggle('drop-target', r === dest && r !== home);
      }
      showTip(lastEv);
    };
    const showTip = (ev) => {
      if (!tip.isConnected) lane.append(tip);
      const kept = Math.round((c.dur / bufDur) * 100);
      const cutL = c.offset; const cutR = Math.max(0, bufDur - c.offset - c.dur);
      tip.textContent = edge
        ? `${fmtTime(c.start)} – ${fmtTime(c.start + c.dur)} · length ${c.dur.toFixed(2)} s · keeps ${kept}% · cut ${(cutL + cutR).toFixed(2)} s (start ${cutL.toFixed(2)} s · end ${cutR.toFixed(2)} s)${snapOn(ev) ? ' · snap' : ''}`
        : `starts ${fmtTime(c.start)} · bar ${(Math.floor(c.start / barSec()) + 1)}.${Math.floor((c.start % barSec()) / beatSec()) + 1}${snapOn(ev) ? ' · snap' : ''}${dest && dest !== home ? ` · → ${dest.t.name}` : ''}`;
      tip.style.transform = !edge && dest && home ? `translateY(${dest.top - home.top}px)` : '';
      tip.style.left = `${Math.max(0, (edge === 'r' ? c.start + c.dur : c.start) * pps - (edge === 'r' ? tip.offsetWidth : 0))}px`;
    };
    const auto = edgeScroll(() => move(lastEv, true));
    const move = (ev, fromScroll) => {
      lastEv = ev;
      // count how far the view has scrolled too, so the clip stays under your finger
      const dx = ev.clientX - x0 + (tl.scrollLeft - sl0);
      const dy = ev.clientY - y0 + (tl.scrollTop - st0);
      if (!moved && Math.abs(dx) < 4 && (edge || Math.abs(dy) < 8)) return;
      if (fromScroll !== true) auto.at(ev.clientX, home ? ev.clientY : null);
      if (home) {
        // which track is under the pointer (in the positions measured at the start)
        const y = ev.clientY + (tl.scrollTop - st0);
        if (y < rows[0].top) dest = rows[0];
        else if (y >= rows[rows.length - 1].bottom) dest = rows[rows.length - 1];
        else dest = rows.find((r) => y >= r.top && y < r.bottom) || dest; // between lanes (take rows): stay
      }
      if (!moved) { before = JSON.stringify(project); el.classList.add('dragging'); }
      if (!moved && edge && !c.notes && bufs.has(c.bufId)) {
        const full = h('canvas', { class: 'ms-wave' });
        ghost = h('div', { class: 'ms-ghost', style: `left:${(orig.start - orig.offset) * pps}px;width:${bufDur * pps}px;--c:${t.color}` }, full);
        lane.insertBefore(ghost, el);
        drawClip(full, { ...c, start: orig.start - orig.offset, offset: 0, dur: bufDur }, t.color);
      }
      moved = true;
      const d = dx / pps;
      if (edge === 'l') {
        const ns = Math.min(orig.start + orig.dur - 0.05, Math.max(orig.start - orig.offset, sn(orig.start + d, ev), 0));
        c.offset = orig.offset + (ns - orig.start);
        c.dur = orig.dur - (ns - orig.start);
        c.start = ns;
      } else if (edge === 'r') {
        c.dur = Math.min(bufDur - c.offset, Math.max(0.05, sn(orig.start + orig.dur + d, ev) - orig.start));
      } else c.start = Math.abs(dx) < 4 ? orig.start : Math.max(0, sn(orig.start + d, ev)); // straight up/down keeps its timing
      if (!paintRaf) paintRaf = requestAnimationFrame(paint);
    };
    const up = (ev) => {
      auto.stop();
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      cancelAnimationFrame(paintRaf);
      el.classList.remove('dragging');
      for (const r of rows) r.n.classList.remove('drop-target');
      ghost?.remove();
      tip.remove();
      let to = t;
      if (moved) {
        // dropped on another track: the clip moves there (it takes that track's sound and effects)
        if (dest && dest.t !== t && ev.type === 'pointerup') {
          to = dest.t;
          const i = t.clips.indexOf(c);
          if (i >= 0) t.clips.splice(i, 1);
          to.clips.push(c);
        }
        undoStack.push({ s: before, label: edge ? 'Trim clip' : to !== t ? 'Move clip to another track' : 'Move clip', at: Date.now() });
        redoStack.length = 0;
        if (!edge && autoCross(to, c)) toast('The clips overlap, so they crossfade there (drag the little corner handles to change it).');
        if (to !== t) { prepare(to); toast(`Moved to “${to.name}”. Undo (Ctrl+Z) puts it back.`); if (live && !rec) play(now()); }
        save();
      } else {
        const r = el.getBoundingClientRect();
        pos = c.start + ((ev.clientX - r.left) / r.width) * c.dur;
        if (live) play(pos);
      }
      sel = { track: to.id, clip: c.id };
      render();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  function seekFromEvent(e, el) {
    const r = el.getBoundingClientRect();
    pos = Math.max(0, (e.clientX - r.left) / pps);
    if (live && !rec) play(pos);
    drawPlayhead();
  }

  // ---- automation lanes: draw how volume, a filter or left/right change over time
  const NS = 'http://www.w3.org/2000/svg';
  // which line a track is editing (older songs saved `true` = the volume line)
  const autoKind = (t) => (t.autoEdit === true ? 'vol' : AUTO[t.autoEdit] ? t.autoEdit : null);
  const autoVal = (a, v) => Math.max(a.min, Math.min(a.max, v));
  function drawAuto(lane, t, width) {
    lane.querySelectorAll('.ms-auto, .ms-autodot, .ms-autotag').forEach((n) => n.remove());
    const kind = autoKind(t);
    if (!kind) return;
    const a = AUTO[kind];
    const pts = [...(t[a.key] || [])].sort((p, q) => p.t - q.t);
    lane.dataset.auto = kind;
    lane.append(h('span', { class: 'ms-autotag' }, `${a.name} line · click to add a point · drag points · double-click removes`));
    if (!pts.length) return;
    const y = (v) => (1 - (v - a.min) / (a.max - a.min)) * 100;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ms-auto');
    svg.setAttribute('viewBox', `0 0 ${width} 100`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const line = document.createElementNS(NS, 'polyline');
    const drawLine = () => {
      const s = [...pts].sort((p, q) => p.t - q.t);
      line.setAttribute('points', [[0, y(s[0].v)], ...s.map((pt) => [pt.t * pps, y(pt.v)]), [width, y(s[s.length - 1].v)]].map((xy) => xy.join(',')).join(' '));
    };
    drawLine();
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(line);
    lane.append(svg);
    for (const pt of pts) {
      const dot = h('i', { class: 'ms-autodot', style: `left:${pt.t * pps}px;top:${y(pt.v)}%`, title: `${a.fmt(pt.v)} at ${fmtTime(pt.t)}` });
      dot.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        remember(`Move ${a.name.toLowerCase()} point`);
        try { dot.setPointerCapture(e.pointerId); } catch { /* fine */ }
        const r = lane.getBoundingClientRect();
        // move the dot and the line in place (re-creating the dot would end the drag)
        const move = (ev) => {
          pt.t = Math.max(0, (ev.clientX - r.left) / pps);
          pt.v = autoVal(a, a.min + (1 - (ev.clientY - r.top) / r.height) * (a.max - a.min));
          dot.style.left = `${pt.t * pps}px`;
          dot.style.top = `${y(pt.v)}%`;
          dot.title = `${a.fmt(pt.v)} at ${fmtTime(pt.t)}`;
          drawLine();
        };
        const up = () => { dot.removeEventListener('pointermove', move); save(); if (live && !rec) play(now()); };
        dot.addEventListener('pointermove', move);
        dot.addEventListener('pointerup', up, { once: true });
        dot.addEventListener('pointercancel', up, { once: true });
      });
      dot.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const list = t[a.key];
        if (list.length <= 2) return toast(`Keep at least two points (or press “Remove ${a.name.toLowerCase()} line”).`);
        remember('Remove automation point');
        list.splice(list.indexOf(pt), 1);
        save();
        drawAuto(lane, t, width);
        if (live && !rec) play(now());
      });
      lane.append(dot);
    }
  }
  function addAutoPoint(e, lane, t) {
    const kind = autoKind(t);
    if (!kind) return;
    const a = AUTO[kind];
    const r = lane.getBoundingClientRect();
    remember(`Add ${a.name.toLowerCase()} point`);
    t[a.key] = t[a.key] || [];
    t[a.key].push({ t: Math.max(0, (e.clientX - r.left) / pps), v: autoVal(a, a.min + (1 - (e.clientY - r.top) / r.height) * (a.max - a.min)) });
    save();
    drawAuto(lane, t, lane.offsetWidth);
    if (live && !rec) play(now());
  }

  function renderHeads() {
    for (const t of project.tracks) {
      const b = tl.querySelector(`[data-busy="${t.id}"]`);
      if (b) b.textContent = busy.has(t.id) ? `Tuning… ${Math.round(busy.get(t.id) * 100)}%` : '';
    }
    const ib = insp.querySelector('.ms-insp-busy');
    if (ib) ib.textContent = busy.has(sel.track) ? `Working on your voice… ${Math.round(busy.get(sel.track) * 100)}%` : '';
  }

  // ---- fades: the shape drawn on the clip + corner handles you drag
  function fadeLayer(c) {
    const w = Math.max(1, c.dur * pps);
    const fi = Math.min(c.fi || 0, c.dur) * pps;
    const fo = Math.min(c.fo || 0, c.dur) * pps;
    let shapes = '';
    if (fi > 0.5) shapes += `<polygon points="0,0 ${fi.toFixed(1)},0 0,100"/><line x1="0" y1="100" x2="${fi.toFixed(1)}" y2="0"/>`;
    if (fo > 0.5) shapes += `<polygon points="${(w - fo).toFixed(1)},0 ${w.toFixed(1)},0 ${w.toFixed(1)},100"/><line x1="${(w - fo).toFixed(1)}" y1="0" x2="${w.toFixed(1)}" y2="100"/>`;
    return h('span', { class: 'ms-fades', html: `<svg viewBox="0 0 ${w.toFixed(1)} 100" preserveAspectRatio="none">${shapes}</svg>` });
  }
  function fadePointer(e, t, c, el, key) {
    e.stopPropagation();
    e.preventDefault();
    const handle = e.target;
    const before = JSON.stringify(project);
    const x0 = e.clientX;
    const v0 = c[key] || 0;
    let moved = false;
    try { handle.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const move = (ev) => {
      const d = (ev.clientX - x0) / pps;
      if (!moved && Math.abs(ev.clientX - x0) < 2) return;
      moved = true;
      const other = key === 'fi' ? (c.fo || 0) : (c.fi || 0);
      let v = Math.max(0, Math.min(c.dur - other, v0 + (key === 'fi' ? d : -d)));
      if (v < 0.02) v = 0;
      c[key] = Math.round(v * 1000) / 1000;
      handle.style[key === 'fi' ? 'left' : 'right'] = `${c[key] * pps}px`;
      el.querySelector('.ms-fades')?.replaceWith(fadeLayer(c));
      handle.title = `${key === 'fi' ? 'Fade in' : 'Fade out'}: ${c[key].toFixed(2)} s`;
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      if (moved) {
        undoStack.push({ s: before, label: key === 'fi' ? 'Fade in' : 'Fade out', at: Date.now() });
        redoStack.length = 0;
        save();
        if (live && !rec) play(now());
      }
      sel = { track: t.id, clip: c.id };
      render();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
    handle.addEventListener('pointercancel', up, { once: true });
  }
  // two clips on one track that overlap get a crossfade over the overlap
  function autoCross(t, c) {
    let did = false;
    for (const o of t.clips) {
      if (o === c) continue;
      const a = Math.max(o.start, c.start);
      const b = Math.min(o.start + o.dur, c.start + c.dur);
      if (b - a < 0.01) continue;
      const [first, second] = o.start <= c.start ? [o, c] : [c, o];
      if (first.start + first.dur >= second.start + second.dur) continue; // one is inside the other: no crossfade
      const ov = b - a;
      first.fo = Math.min(ov, first.dur / 2);
      second.fi = Math.min(ov, second.dur / 2);
      did = true;
    }
    return did;
  }

  // ---- takes (comping): every recording of a track, shown under it; tap or swipe to use a part
  // one take = one recording; a recording keeps its place in time (anchor = where its first sample sits)
  const anchorOf = (k) => Math.round((k.start - k.offset) * 1000) / 1000;
  function takeGroups(t) {
    const groups = new Map();
    for (const k of [...(t.takes || []), ...t.clips]) {
      if (k.notes || !bufs.has(k.bufId)) continue;
      const id = `${k.bufId}|${anchorOf(k)}`;
      if (!groups.has(id)) groups.set(id, { id, bufId: k.bufId, anchor: anchorOf(k), name: k.name || 'Take', takeAt: k.takeAt || 0 });
      else if (k.takeAt && !groups.get(id).takeAt) groups.get(id).takeAt = k.takeAt;
    }
    return [...groups.values()].map((g) => {
      const dur = bufs.get(g.bufId).duration;
      return { ...g, start: Math.max(0, g.anchor), end: g.anchor + dur };
    }).filter((g) => g.end - g.start > 0.05);
  }
  const takeCount = (t) => (t.kind === 'voice' || t.takes?.length ? takeGroups(t).length : 0);
  // a recording stays listed under the track even when none of it is used
  function keepTake(t, c) {
    t.takes = t.takes || [];
    const id = `${c.bufId}|${anchorOf(c)}`;
    if (t.takes.some((k) => `${k.bufId}|${anchorOf(k)}` === id)) return;
    t.takes.push({ ...c, id: newId('k'), takeAt: c.takeAt || Date.now() });
    t.takes = t.takes.slice(-24);
  }
  function compTake(t, g, a, b) {
    const s = Math.max(a, g.start);
    const e = Math.min(b, g.end);
    if (e - s < 0.05) return;
    remember('Comp take');
    for (const c of t.clips) if (!c.notes) keepTake(t, c);
    clearRange(t, s, e);
    const piece = { id: newId('c'), bufId: g.bufId, start: s, offset: s - g.anchor, dur: e - s, name: g.name, fi: 0.012, fo: 0.012 };
    t.clips.push(piece);
    autoCross(t, piece);
    sel = { track: t.id, clip: piece.id };
    save();
    render();
    if (live && !rec) play(now());
  }
  function takeRows(t, width, gridBg) {
    const groups = takeGroups(t).sort((x, y) => (y.takeAt || 0) - (x.takeAt || 0));
    if (!groups.length) return [h('div', { class: 'ms-row ms-takerow' }, h('div', { class: 'ms-head ms-takehead' }, h('small', { class: 'muted' }, 'No takes yet: record on this track (turn Loop on to record many takes in a row).')), h('div', { class: 'ms-lane', style: `width:${width}px` }))];
    return groups.map((g, i) => {
      const lane = h('div', { class: 'ms-lane ms-takelane', style: `width:${width}px; ${gridBg}` });
      const canvas = h('canvas', { class: 'ms-wave' });
      const box = h('div', { class: 'ms-take', style: `left:${g.start * pps}px;width:${(g.end - g.start) * pps}px;--c:${t.color}` }, canvas);
      drawClip(canvas, { bufId: g.bufId, offset: g.start - g.anchor, dur: g.end - g.start, start: g.start }, t.color);
      // the parts of this take you are using now
      for (const c of t.clips) if (!c.notes && c.bufId === g.bufId && anchorOf(c) === g.anchor) box.append(h('i', { class: 'ms-take-on', style: `left:${(c.start - g.start) * pps}px;width:${c.dur * pps}px` }));
      lane.append(box);
      // tap = use this take for that bar; drag = use it for the stretch you swipe over
      lane.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        e.preventDefault();
        const r = lane.getBoundingClientRect();
        const t0 = Math.max(0, (e.clientX - r.left) / pps);
        const pick = h('i', { class: 'ms-take-pick', style: `left:${t0 * pps}px;width:0` });
        lane.append(pick);
        try { lane.setPointerCapture(e.pointerId); } catch { /* fine */ }
        let t1 = t0;
        const sl0 = tl.scrollLeft;
        let lastX = e.clientX;
        const draw = () => { t1 = Math.max(0, (lastX - r.left + (tl.scrollLeft - sl0)) / pps); pick.style.left = `${Math.min(t0, t1) * pps}px`; pick.style.width = `${Math.abs(t1 - t0) * pps}px`; };
        const auto = edgeScroll(draw);
        const move = (ev) => { lastX = ev.clientX; auto.at(lastX); draw(); };
        const up = () => {
          auto.stop();
          lane.removeEventListener('pointermove', move);
          pick.remove();
          if (Math.abs(t1 - t0) * pps < 6) {
            const bar = barSec();
            const a = Math.floor(t0 / bar) * bar;
            compTake(t, g, a, a + bar);
          } else compTake(t, g, snapT(Math.min(t0, t1)), snapT(Math.max(t0, t1)));
        };
        lane.addEventListener('pointermove', move);
        lane.addEventListener('pointerup', up, { once: true });
        lane.addEventListener('pointercancel', () => { auto.stop(); lane.removeEventListener('pointermove', move); pick.remove(); }, { once: true });
      });
      const used = t.clips.some((c) => c.bufId === g.bufId && anchorOf(c) === g.anchor);
      const head = h('div', { class: 'ms-head ms-takehead', style: `--c:${t.color}` },
        h('span', { class: 'ms-take-name' }, h('b', {}, g.name), h('small', {}, g.takeAt ? clock(g.takeAt) : '')),
        h('button', { type: 'button', class: 'ms-tbtn', title: 'Use this whole take', onclick: () => compTake(t, g, g.start, g.end) }, 'Use all'),
        h('button', { type: 'button', class: 'ms-tbtn', title: 'Play this take on its own from its start', onclick: () => auditionTake(g) }, ic('play')),
        used ? null : h('button', {
          type: 'button', class: 'ms-tbtn', title: 'Delete this take (it is not used in the song)', 'aria-label': 'Delete take',
          onclick: () => { remember('Delete take'); t.takes = (t.takes || []).filter((k) => `${k.bufId}|${anchorOf(k)}` !== g.id); save(); render(); },
        }, ic('x')));
      return h('div', { class: `ms-row ms-takerow${i === groups.length - 1 ? ' last' : ''}` }, head, lane);
    });
  }
  let takePreview = null;
  function auditionTake(g) {
    try { takePreview?.stop(); } catch { /* done */ }
    stopPlayback();
    const s = audio().createBufferSource();
    s.buffer = bufs.get(g.bufId);
    s.connect(liveMaster());
    s.start(audio().currentTime + 0.02, Math.max(0, g.start - g.anchor));
    takePreview = s;
    toast('Playing the take on its own — press Play or Space to stop it and hear the song.');
  }

  // ---- markers + jump bar
  function jumpTo(t) {
    try { takePreview?.stop(); } catch { /* done */ }
    pos = Math.max(0, t);
    if (live && !rec) play(pos);
    drawPlayhead();
    tl.scrollLeft = Math.max(0, pos * pps - 40);
  }
  function addMarker() {
    remember('Add marker');
    project.markers = project.markers || [];
    const at = live ? now() : pos;
    const m = { id: newId('m'), t: snapT(Math.max(0, at)), name: `Marker ${project.markers.length + 1}` };
    project.markers.push(m);
    save();
    render();
    toast(`${m.name} added at ${fmtTime(m.t)}. Double-click the flag on the ruler to rename it.`);
  }
  function renameMarker(m) {
    const name = prompt('Marker name (leave empty to remove it)', m.name);
    if (name === null) return;
    remember(name.trim() ? 'Rename marker' : 'Remove marker');
    if (name.trim()) m.name = name.trim().slice(0, 24);
    else project.markers = project.markers.filter((x) => x !== m);
    save();
    render();
  }
  function removeMarker(m) {
    remember('Remove marker');
    project.markers = (project.markers || []).filter((x) => x !== m);
    save();
    render();
  }
  // every place you can jump to: the start, each section, each marker
  const jumpPoints = () => [
    { t: 0, name: 'Start' },
    ...(project.sections || []).map((s) => ({ t: s.start, name: s.name, color: SECTION_COLORS[s.name] || '#5b86ff' })),
    ...(project.markers || []).map((m) => ({ t: m.t, name: m.name, marker: true })),
  ].sort((a, b) => a.t - b.t);
  function jumpStep(dir) {
    const at = live ? now() : pos;
    const pts = jumpPoints();
    const next = dir > 0 ? pts.find((p) => p.t > at + 0.05) : [...pts].reverse().find((p) => p.t < at - (live ? 0.6 : 0.05));
    if (next) jumpTo(next.t);
  }
  const jumpBar = h('div', { class: 'ms-jump', role: 'toolbar', 'aria-label': 'Jump to a part of the song' });
  function renderJump() {
    const pts = jumpPoints();
    jumpBar.replaceChildren(
      h('span', { class: 'ms-jump-label' }, 'Jump to'),
      ...pts.map((p) => h('button', { type: 'button', class: `ms-jump-chip${p.marker ? ' marker' : ''}`, style: p.color ? `--c:${p.color}` : '', title: `${p.name} · ${fmtTime(p.t)}`, onclick: () => jumpTo(p.t) }, p.marker ? ic('target') : null, p.name)),
      h('button', { type: 'button', class: 'ms-jump-chip add', title: 'Put a marker at the playhead (M)', onclick: addMarker }, ic('plus'), 'Marker'),
      h('small', { class: 'muted ms-jump-keys' }, '[ and ] jump back / forward'));
  }

  // ---- move a section (with its music) or remove it
  // cut every clip that crosses x in two, so a stretch of the song can move cleanly
  function cutAt(x) {
    for (const t of project.tracks) {
      const out = [];
      for (const c of t.clips) {
        if (x <= c.start + 0.001 || x >= c.start + c.dur - 0.001) { out.push(c); continue; }
        if (c.notes) { saveBuf(c.bufId); delete c.notes; delete c.inst; }
        out.push({ ...c, dur: x - c.start, fo: 0 });
        out.push({ ...c, id: newId('c'), start: x, offset: c.offset + (x - c.start), dur: c.start + c.dur - x, fi: 0 });
      }
      t.clips = out;
    }
  }
  // move everything by shift(time); drop(time) = true removes it (clips by their middle)
  function shiftSong(shift, drop = () => false) {
    for (const t of project.tracks) {
      t.clips = t.clips.filter((c) => !drop(c.start + c.dur / 2));
      for (const c of t.clips) c.start = Math.max(0, c.start + shift(c.start + c.dur / 2));
      for (const k of AUTO_KEYS) if (t[k]) { t[k] = t[k].filter((p) => !drop(p.t)); for (const p of t[k]) p.t = Math.max(0, p.t + shift(p.t)); }
      for (const k of t.takes || []) k.start = Math.max(0, k.start + shift(k.start + Math.min(k.dur, 0.5) / 2));
    }
    project.markers = (project.markers || []).filter((m) => !drop(m.t));
    for (const m of project.markers) m.t = Math.max(0, m.t + shift(m.t));
    project.sections = (project.sections || []).filter((s) => !drop((s.start + s.end) / 2));
    for (const s of project.sections) { const d = shift((s.start + s.end) / 2); s.start += d; s.end += d; }
    if (project.loop) project.loop.on = false;
    if (project.punch) project.punch.on = false;
  }
  function moveSection(s, dir) {
    const list = [...(project.sections || [])].sort((a, b) => a.start - b.start);
    const i = list.indexOf(s);
    const other = list[i + dir];
    if (!other) return;
    const [x, y] = dir < 0 ? [other, s] : [s, other];
    if (x.end > y.start + 0.01) return toast('These two sections overlap — make them not overlap first (change “Bars”).');
    remember(`Move ${s.name} ${dir < 0 ? 'earlier' : 'later'}`);
    const a = x.start; const b = x.end; const b2 = y.start; const c = y.end;
    for (const p of [a, b, b2, c]) cutAt(p);
    // y goes to where x started, then the gap, then x
    shiftSong((tm) => (tm >= a && tm < b ? c - b : tm >= b && tm < b2 ? (c - b2) - (b - a) : tm >= b2 && tm < c ? a - b2 : 0));
    save();
    render();
    if (live && !rec) play(now());
    toast(`${s.name} moved ${dir < 0 ? 'earlier' : 'later'} — with all its music. Undo puts it back.`);
  }
  function deleteSectionWithMusic(s) {
    if (!confirm(`Remove the ${s.name} and all the music in it? Everything after it moves up. (Undo brings it back.)`)) return;
    remember(`Delete ${s.name} with its music`);
    const a = s.start; const b = s.end;
    cutAt(a);
    cutAt(b);
    shiftSong((tm) => (tm >= b ? -(b - a) : 0), (tm) => tm >= a && tm < b);
    sel.section = null;
    save();
    render();
    toast(`${s.name} removed. Undo brings it back.`);
  }

  function render() {
    if (tl.clientWidth) HEAD = tl.clientWidth < 560 ? 116 : 196;
    const len = Math.max(60, songEnd() + 30, pos + 15);
    const width = Math.ceil(len * pps);
    const beatPx = beatSec() * pps;
    const barPx = beatPx * 4;
    const gridBg = `background-image: linear-gradient(to right, #ffffff14 1px, transparent 1px), linear-gradient(to right, #ffffff08 1px, transparent 1px); background-size: ${barPx}px 100%, ${beatPx}px 100%;`;
    const ruler = h('div', { class: 'ms-ruler', style: `width:${width}px; ${gridBg}` });
    const labelEvery = Math.max(1, Math.ceil(40 / barPx));
    for (let b = 0; b * barSec() < len; b += labelEvery) ruler.append(h('span', { style: `left:${b * barPx}px` }, String(b + 1)));
    // markers: little flags on the ruler (tap = jump there, double-click = rename, right-click = remove)
    for (const m of project.markers || []) {
      const flag = h('button', { type: 'button', class: 'ms-marker', style: `left:${m.t * pps}px`, title: `${m.name} · ${fmtTime(m.t)} — tap: jump here · double-click: rename · right-click: remove` }, m.name);
      flag.addEventListener('pointerdown', (e) => e.stopPropagation());
      flag.addEventListener('click', () => jumpTo(m.t));
      flag.addEventListener('dblclick', () => renameMarker(m));
      flag.addEventListener('contextmenu', (e) => { e.preventDefault(); removeMarker(m); });
      ruler.append(flag);
    }
    ruler.addEventListener('pointerdown', (e) => {
      ruler.setPointerCapture(e.pointerId);
      seekFromEvent(e, ruler);
      const mv = (ev) => seekFromEvent(ev, ruler);
      ruler.addEventListener('pointermove', mv);
      ruler.addEventListener('pointerup', () => ruler.removeEventListener('pointermove', mv), { once: true });
    });

    const rows = project.tracks.flatMap((t, ti) => {
      const lane = h('div', { class: 'ms-lane', 'data-lane': t.id, style: `width:${width}px; ${gridBg}` });
      lane.addEventListener('pointerdown', (e) => {
        if (autoKind(t) && !e.target.closest('.ms-autodot')) { addAutoPoint(e, lane, t); return; }
        if (e.target !== lane) return;
        sel = { track: t.id, clip: null };
        seekFromEvent(e, lane);
        render();
      });
      if (autoKind(t)) { lane.classList.add('auto-edit'); drawAuto(lane, t, width); }
      for (const c of t.clips) {
        const canvas = h('canvas', { class: 'ms-wave' });
        const el = h('div', {
          class: `ms-clip${sel.clip === c.id ? ' sel' : ''}`,
          style: `left:${c.start * pps}px;width:${c.dur * pps}px;--c:${t.color}`,
          title: `${c.name || t.name} · ${fmtTime(c.start)} – ${fmtTime(c.start + c.dur)}`,
        }, canvas, fadeLayer(c), h('span', { class: 'ms-clip-name' }, c.name || t.name), h('i', { class: 'ms-edge l', 'data-edge': 'l' }), h('i', { class: 'ms-edge r', 'data-edge': 'r' }),
        h('i', { class: 'ms-fadeh l', 'data-fade': 'fi', title: 'Fade in: drag to the right', style: `left:${Math.min(c.fi || 0, c.dur) * pps}px` }),
        h('i', { class: 'ms-fadeh r', 'data-fade': 'fo', title: 'Fade out: drag to the left', style: `right:${Math.min(c.fo || 0, c.dur) * pps}px` }));
        drawClip(canvas, c, t.color);
        el.addEventListener('pointerdown', (e) => clipPointer(e, t, c, el));
        lane.append(el);
      }
      const ctl = (label, title, on, fn) => h('button', { class: `ms-tbtn${on ? ' on' : ''}`, type: 'button', title, 'aria-pressed': String(Boolean(on)), onclick: (e) => { e.stopPropagation(); fn(); } }, label);
      const vol = h('input', { type: 'range', 'data-no-readout': '', min: '0', max: '1.5', step: '0.01', value: String(t.vol ?? 1), 'aria-label': `${t.name} volume`, title: 'Volume 0–100 (double-click: back to normal)' });
      const volOut = h('output', { class: 'ms-volnum', title: 'Volume: 0 = off · 67 = normal (as recorded) · 100 = max' }, volText(t.vol ?? 1));
      vol.addEventListener('input', () => { t.vol = Number(vol.value); volOut.textContent = volText(t.vol); live?.nodes?.get(t.id)?.g.gain.setTargetAtTime(t.vol, audio().currentTime, 0.02); save(); });
      vol.addEventListener('dblclick', (e) => { e.stopPropagation(); remember('Volume'); t.vol = 1; vol.value = '1'; volOut.textContent = volText(1); live?.nodes?.get(t.id)?.g.gain.setTargetAtTime(1, audio().currentTime, 0.02); save(); });
      vol.addEventListener('click', (e) => e.stopPropagation());
      const volScale = h('div', { class: 'ms-volscale', 'aria-hidden': 'true' }, ...['0', '25', '50', '75', '100'].map((n) => h('span', {}, n)));
      const headEl = h('div', { class: `ms-head${sel.track === t.id ? ' sel' : ''}`, style: `--c:${t.color}`, onclick: () => { sel = { track: t.id, clip: sel.clip && trackById(sel.track) === t ? sel.clip : null }; render(); } },
        h('div', { class: 'ms-head-top' },
          h('span', { class: 'ms-tnum' }, String(ti + 1)),
          h('span', { class: 'ms-name' }, ic(KIND_ICON[t.kind] || 'music'), t.name),
          ctl('Mute', 'Mute: silence this track', t.mute, () => { t.mute = !t.mute; save(); render(); if (live && !rec) play(now()); }),
          ctl('Solo', 'Solo: hear only this track', t.solo, () => { t.solo = !t.solo; save(); render(); if (live && !rec) play(now()); })),
        h('div', { class: 'ms-head-sub' },
          h('span', { class: 'ms-fxtag' }, [VOICE_FX[t.fx]?.name, t.tune && t.tune !== 'off' ? `Auto-tune: ${(TUNE_STYLES[t.tune]?.name || '').replace(/ \(.*\)/, '')}` : null].filter((x) => x && x !== 'Clean (no effect)').join(' + ') || 'No effects'),
          h('span', { class: 'ms-busy', 'data-busy': t.id }),
          takeCount(t) > 1 || t.showTakes ? ctl(`Takes ${takeCount(t)}`, 'Show every take under this track: tap a bar or drag across a take to use that part (comping)', t.showTakes, () => { t.showTakes = !t.showTakes; save(); render(); }) : null),
        h('div', { class: 'ms-head-mix' }, h('div', { class: 'ms-volrow' }, h('div', { class: 'ms-volwrap' }, vol, volScale), volOut, info('Track volume', GUIDE.trackVol)), h('i', { class: 'ms-hmeter', 'data-meter': t.id, title: 'Level' })));
      return [h('div', { class: 'ms-row' }, headEl, lane), ...(t.showTakes ? takeRows(t, width, gridBg) : [])];
    });
    const corner = h('div', { class: 'ms-corner' }, 'Bars');
    // sections (Intro / Verse / Hook…) + loop region
    const secLane = h('div', { class: 'ms-seclane', style: `width:${width}px` });
    for (const s of project.sections || []) {
      const band = h('button', {
        type: 'button', class: `ms-section${sel.section === s.id ? ' sel' : ''}`,
        style: `left:${s.start * pps}px;width:${Math.max(24, (s.end - s.start) * pps)}px;--c:${SECTION_COLORS[s.name] || '#5b86ff'}`,
        title: `${s.name}: ${fmtTime(s.start)} – ${fmtTime(s.end)}`,
        onclick: () => { sel.section = sel.section === s.id ? null : s.id; render(); },
      }, s.name);
      secLane.append(band);
    }
    if (project.punch?.on) secLane.append(h('div', { class: 'ms-punchband', title: 'Punch range: Record re-records only this part', style: `left:${project.punch.a * pps}px;width:${(project.punch.b - project.punch.a) * pps}px` }));
    if (project.loop?.on) secLane.append(h('div', { class: 'ms-loopband', style: `left:${project.loop.a * pps}px;width:${(project.loop.b - project.loop.a) * pps}px` }));
    const secCorner = h('div', { class: 'ms-corner ms-seccorner' }, h('button', { type: 'button', class: 'ms-addsec', title: 'Add a section (Intro, Verse, Hook…) at the playhead', onclick: () => addSection() }, L('plus', 'Section')));
    const grid = h('div', { class: 'ms-grid', style: `width:${HEAD + width}px;--head:${HEAD}px` },
      h('div', { class: 'ms-row ms-ruler-row' }, corner, ruler),
      h('div', { class: 'ms-row ms-sec-row' }, secCorner, secLane),
      project.loop?.on ? h('div', { class: 'ms-loopshade', style: `left:${HEAD + project.loop.a * pps}px;width:${(project.loop.b - project.loop.a) * pps}px` }) : null,
      ...rows,
      rows.length ? null : h('div', { class: 'ms-empty', style: `max-width:${Math.max(240, (tl.clientWidth || 680) - 40)}px` },
        h('p', {}, h('b', {}, 'Start your song'), ' — import a downloaded instrumental, make a beat, or just press Record.'),
        h('div', { class: 'form-actions' },
          tbtn(L('import', 'Import instrumental'), 'MP3 / WAV / M4A', () => fileIn.click(), 'btn primary'),
          tbtn(L('drum', 'Make a beat'), '', () => app.go('beats'), 'btn'),
          tbtn(L('layers', 'Start from a template'), 'Trap, Lo-fi, Pop ballad… a full song skeleton in one click', () => templates.toggle(true), 'btn'),
          tbtn(L('record', 'Just record'), '', () => startRecording(), 'btn'))),
      rows.length ? h('div', { class: 'ms-playhead' }) : null);
    const keepScroll = tl.scrollLeft;
    tl.style.setProperty('--rowh', `${trackH()}px`);
    tl.replaceChildren(grid);
    requestAnimationFrame(fixWaveHeights);
    tl.scrollLeft = keepScroll;
    drawPlayhead();
    renderHeads();
    renderClipBar();
    renderSectionBar();
    renderInspector();
    renderMixer();
    showLoop();
    showPunch();
    renderJump();
    if (!histBox.hidden) showHistory(false);
  }

  // ---------------------------------------------------- arrangement
  const SECTION_NAMES = ['Intro', 'Verse', 'Pre-hook', 'Hook', 'Bridge', 'Break', 'Outro'];
  const SECTION_COLORS = { Intro: '#5fd0c9', Verse: '#5b86ff', 'Pre-hook': '#b07cff', Hook: '#ff5d73', Bridge: '#ffb347', Break: '#7ee0a1', Outro: '#8f9cb9' };
  const secById = (id) => (project.sections || []).find((s) => s.id === id) || null;
  function addSection() {
    remember('Add section');
    project.sections = project.sections || [];
    const start = Math.round(Math.max(0, pos) / barSec()) * barSec();
    const used = project.sections.map((s) => s.name);
    const name = SECTION_NAMES.find((n) => !used.includes(n)) || 'Verse';
    const s = { id: newId('s'), name, start, end: start + barSec() * (name === 'Intro' || name === 'Outro' ? 4 : 8) };
    project.sections.push(s);
    sel.section = s.id;
    save();
    render();
  }
  // makes room for a copy: everything from `at` moves `len` seconds later (clips crossing `at` are split)
  function insertTime(at, len) {
    for (const t of project.tracks) {
      const out = [];
      for (const c of t.clips) {
        if (c.start + c.dur <= at) { out.push(c); continue; }
        if (c.start >= at) { out.push({ ...c, start: c.start + len }); continue; }
        if (c.notes) { saveBuf(c.bufId); delete c.notes; delete c.inst; }
        out.push({ ...c, dur: at - c.start, fo: 0 });
        out.push({ ...c, id: newId('c'), start: at + len, offset: c.offset + (at - c.start), dur: c.start + c.dur - at, fi: 0 });
      }
      t.clips = out;
      for (const k of AUTO_KEYS) for (const pt of t[k] || []) if (pt.t >= at) pt.t += len;
      for (const k of t.takes || []) if (k.start >= at) k.start += len;
    }
    for (const m of project.markers || []) if (m.t >= at) m.t += len;
    for (const s of project.sections || []) { if (s.start >= at) { s.start += len; s.end += len; } else if (s.end > at) s.end += len; }
  }
  // the parts of every track inside [a, b], moved to `to`
  function copyRange(a, b, to) {
    for (const t of project.tracks) {
      const copies = [];
      for (const c of t.clips) {
        const s = Math.max(a, c.start);
        const e = Math.min(b, c.start + c.dur);
        if (e - s < 0.01) continue;
        const piece = { ...c, id: newId('c'), start: to + (s - a), offset: c.offset + (s - c.start), dur: e - s };
        if (c.notes && (s > c.start || e < c.start + c.dur)) { delete piece.notes; delete piece.inst; saveBuf(c.bufId); }
        copies.push(piece);
      }
      t.clips.push(...copies);
    }
  }
  const secBar = h('div', { class: 'ms-secbar', hidden: true });
  function renderSectionBar() {
    const s = secById(sel.section);
    secBar.hidden = !s;
    if (!s) return;
    const nameSel = h('select', { 'aria-label': 'Section name' }, ...SECTION_NAMES.map((n) => h('option', { value: n }, n)));
    nameSel.value = s.name;
    nameSel.addEventListener('change', () => { remember('Rename section'); s.name = nameSel.value; save(); render(); });
    const bars = h('input', { type: 'number', min: '1', max: '64', value: String(Math.max(1, Math.round((s.end - s.start) / barSec()))), 'aria-label': 'Length in bars' });
    bars.addEventListener('change', () => { remember('Change section length'); s.end = s.start + Math.max(1, Math.min(64, Number(bars.value) || 1)) * barSec(); save(); render(); });
    const len = s.end - s.start;
    secBar.replaceChildren(...[
      h('span', { class: 'ms-secdot', style: `background:${SECTION_COLORS[s.name] || '#5b86ff'}` }),
      nameSel,
      h('label', {}, 'Bars', bars),
      tbtn(L('play', 'Play it'), 'Play this section', () => { pos = s.start; play(s.start); }),
      tbtn(L('reset', 'Loop it'), 'Repeat this section while you practise or record', () => { project.loop = { a: s.start, b: s.end, on: true }; save(); render(); toast(`Looping the ${s.name}. Press Play.`); }),
      tbtn(L('copy', 'Repeat it after'), 'Put a copy right after this section (everything later moves along)', () => {
        remember('Repeat section');
        insertTime(s.end, len);
        copyRange(s.start, s.end, s.end);
        project.sections.push({ id: newId('s'), name: s.name, start: s.end, end: s.end + len });
        save(); render(); toast(`${s.name} repeated.`);
      }),
      tbtn(L('layers', 'Copy to the end'), 'Add a copy of this section at the end of the song', () => {
        remember('Copy section to the end');
        const at = Math.ceil(songEnd() / barSec()) * barSec();
        copyRange(s.start, s.end, at);
        project.sections.push({ id: newId('s'), name: s.name, start: at, end: at + len });
        save(); render(); toast(`${s.name} copied to the end.`);
      }),
      tbtn(L('left', 'Move earlier'), 'Swap this section with the one before it — the music moves too', () => moveSection(s, -1)),
      tbtn(L('right', 'Move later'), 'Swap this section with the one after it — the music moves too', () => moveSection(s, 1)),
      tbtn(L('trash', 'Delete with music'), 'Remove this part of the song (all tracks); everything after it moves up', () => deleteSectionWithMusic(s), 'btn small danger'),
      tbtn(L('trash', 'Remove label'), 'Remove this section label (the music stays)', () => { remember('Remove section label'); project.sections = project.sections.filter((x) => x !== s); sel.section = null; save(); render(); }, 'btn small danger'),
      tbtn(L('x'), 'Close', () => { sel.section = null; render(); }),
    ]);
  }
  // loop switch
  const loopState = h('b', { class: 'ms-switch-state' });
  const loopBtn = h('button', { type: 'button', class: 'ms-switch', title: 'Repeat a part over and over (great for practising and recording takes). Uses the selected section, or 4 bars from the playhead.', 'aria-label': 'Loop' }, ic('reset'), h('span', {}, 'Loop'), loopState);
  function showLoop() {
    const on = Boolean(project.loop?.on);
    loopState.textContent = on ? `${fmtTime(project.loop.a)}–${fmtTime(project.loop.b)}` : 'Off';
    loopBtn.classList.toggle('on', on);
    loopBtn.setAttribute('aria-pressed', String(on));
  }
  transport.insertBefore(loopBtn, transport.querySelector('.ms-zoom'));
  loopBtn.addEventListener('click', () => {
    if (project.loop?.on) project.loop.on = false;
    else {
      const s = secById(sel.section);
      const a = s ? s.start : Math.floor(Math.max(0, pos) / barSec()) * barSec();
      project.loop = { a, b: s ? s.end : a + 4 * barSec(), on: true };
      pos = project.loop.a;
    }
    save();
    render();
  });
  // swap in an earlier take for this part
  function takeSwapper(t, c) {
    const takes = (t.takes || []).filter((k) => k.start < c.start + c.dur && k.start + k.dur > c.start && bufs.has(k.bufId));
    if (!takes.length) return null;
    const pick = h('select', { 'aria-label': 'Swap in an earlier take' }, h('option', { value: '' }, `Swap take (${takes.length} earlier)`),
      ...takes.map((k, i) => h('option', { value: k.id }, `${k.name || 'Take'} · recorded ${new Date(k.takeAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}${i === takes.length - 1 ? ' (latest)' : ''}`)));
    pick.addEventListener('change', () => {
      const k = takes.find((x) => x.id === pick.value);
      if (!k) return;
      remember('Swap take');
      const s = Math.max(c.start, k.start);
      const e = Math.min(c.start + c.dur, k.start + k.dur);
      t.takes.push({ ...c, id: newId('k'), takeAt: Date.now() }); // keep what was there
      clearRange(t, s, e);
      const piece = { ...k, id: newId('c'), start: s, offset: k.offset + (s - k.start), dur: e - s };
      delete piece.takeAt;
      t.clips.push(piece);
      sel.clip = piece.id;
      save();
      render();
      toast('Take swapped. Not better? Pick another take or press Undo.');
    });
    return pick;
  }

  function renderClipBar() {
    const s = selectedClip();
    clipBar.hidden = !s;
    if (!s) return;
    const { t, c } = s;
    const fade = (key, label) => {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = Boolean(c[key]);
      cb.addEventListener('change', () => { remember('Fade'); c[key] = cb.checked ? (key === 'fi' ? 1 : 2) : 0; save(); render(); });
      return h('label', { class: 'check' }, cb, label);
    };
    const nameIn = h('input', { class: 'ms-inline', value: c.name || '', 'aria-label': 'Clip name', maxlength: '40' });
    nameIn.addEventListener('change', () => { c.name = nameIn.value.trim(); save(); render(); });
    clipBar.replaceChildren(...[
      h('span', { class: 'ms-clipinfo' }, nameIn, ` ${fmtTime(c.start)} – ${fmtTime(c.start + c.dur)} (${c.dur.toFixed(1)} s)`),
      tbtn(L('scissors', 'Split'), 'Split at the playhead (S)', splitClip),
      tbtn(L('trash', 'Delete'), 'Delete this clip (Delete key)', deleteClip, 'btn small danger'),
      tbtn(L('copy', 'Duplicate'), 'Copy it right after itself (great for loops)', duplicateClip),
      fade('fi', 'Fade in'), fade('fo', 'Fade out'),
      c.notes ? tbtn(L('piano', 'Edit notes'), 'Open the piano roll to move, stretch, add or delete notes', () => openRoll(c), 'btn small primary') : null,
      c.notes ? null : tbtn(L('layers', 'Separate / remove vocals'), 'Keep only the vocals, drums, bass or music of this clip', () => openSeparate(t, c), 'btn small primary'),
      c.notes ? null : tbtn(L('grid', 'Chop to pads'), 'Cut this clip into up to 16 slices (at its hits) and put them on pads — Bank D', () => chopToPads(c)),
      t.kind !== 'voice' && !c.notes ? tbtn(L('search', 'Find key & tempo'), 'Listen to this clip: use its key and BPM for the song, or fit it to the song', () => suggestFit(t, c)) : null,
      takeSwapper(t, c),
      tbtn(L('x'), 'Deselect', () => { sel.clip = null; render(); }),
    ].filter(Boolean));
  }

  function renderInspector() {
    const t = trackById(sel.track);
    insp.hidden = !t;
    if (!t) return;
    // effect / auto-tune pickers, grouped (Vocal sound, Real rooms, Voice changer…)
    // long lists (effects, auto-tune): one tab per group, only that group's choices show;
    // the tab with your current pick has a dot and opens first
    const chips = (list, value, onPick) => {
      const groups = {};
      for (const [id, v] of Object.entries(list)) (groups[v.group || 'All'] ||= []).push([id, v]);
      const names = Object.keys(groups);
      const curGroup = list[value]?.group || names[0];
      const kept = chipTab.get(list);
      let open = kept && kept.track === t.id && groups[kept.group] ? kept.group : curGroup;
      const tabs = h('div', { class: 'ms-chiptabs', role: 'tablist' });
      const body = h('div', { class: 'ms-chips', role: 'tabpanel' });
      const now = h('small', { class: 'ms-chipnow' }, 'Now using: ', h('b', {}, list[value]?.name || '—'), names.length > 1 ? ` (${curGroup})` : '');
      function show() {
        tabs.replaceChildren(...names.map((g) => h('button', {
          type: 'button', role: 'tab', class: `ms-chiptab${g === open ? ' on' : ''}${g === curGroup ? ' has' : ''}`, 'aria-selected': String(g === open),
          title: g === curGroup ? 'Your current choice is in here' : '',
          onclick: () => { open = g; chipTab.set(list, { track: t.id, group: g }); show(); },
        }, g, h('small', {}, String(groups[g].length)))));
        body.replaceChildren(...groups[open].map(([id, v]) => h('button', {
          type: 'button', class: `ms-chip${value === id ? ' on' : ''}`, 'aria-pressed': String(value === id),
          onclick: () => { chipTab.set(list, { track: t.id, group: open }); onPick(id); },
        }, v.name)));
      }
      show();
      return h('div', { class: 'ms-chipgroups' }, names.length > 1 ? tabs : null, body, now);
    };
    const name = h('input', { class: 'ms-inline big', value: t.name, maxlength: '30', 'aria-label': 'Track name' });
    name.addEventListener('change', () => { t.name = name.value.trim() || t.name; save(); render(); });
    const pan = h('input', { type: 'range', min: '-1', max: '1', step: '0.05', value: String(t.pan || 0), 'aria-label': 'Left / right' });
    const panText = (v) => (Math.abs(v) < 0.025 ? 'Centre' : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? 'L' : 'R'}`);
    const panOut = h('output', { class: 'ms-val' }, panText(t.pan || 0));
    pan.addEventListener('input', () => { t.pan = Number(pan.value); panOut.textContent = panText(t.pan); save(); });
    pan.addEventListener('change', () => { if (live && !rec) play(now()); });
    pan.addEventListener('dblclick', () => { t.pan = 0; pan.value = '0'; panOut.textContent = panText(0); save(); if (live && !rec) play(now()); });
    // one row per control: label · slider · value (the long explanation is in the tooltip)
    const row = (label, help, r, format, color) => makeKnob(r, { label, help, format, color: color || t.color, size: 40 });
    // hear a change straight away: restart, or start playing this track's first clip
    const audition = () => {
      if (rec) return;
      if (live) return play(now());
      const inClip = t.clips.some((c) => pos >= c.start && pos < c.start + c.dur);
      if (!inClip && t.clips.length) pos = Math.min(...t.clips.map((c) => c.start));
      if (t.clips.length) play(pos);
    };
    const db = (key, label, help) => {
      const r = h('input', { type: 'range', min: '-12', max: '12', step: '1', value: String(t[key] || 0), 'aria-label': label });
      const out = h('output', { class: 'ms-val' }, `${t[key] > 0 ? '+' : ''}${t[key] || 0} dB`);
      r.addEventListener('input', () => { t[key] = Number(r.value); out.textContent = `${t[key] > 0 ? '+' : ''}${t[key]} dB`; save(); });
      r.addEventListener('change', () => { if (live && !rec) play(now()); });
      r.addEventListener('dblclick', () => { t[key] = 0; r.value = '0'; out.textContent = '0 dB'; save(); if (live && !rec) play(now()); });
      return row(label, help, r, (v) => `${v > 0 ? '+' : ''}${v} dB`);
    };
    const amount = (key, label, help) => {
      const r = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(t[key] || 0), 'aria-label': label });
      const out = h('output', { class: 'ms-val' }, `${Math.round((t[key] || 0) * 100)}%`);
      r.addEventListener('input', () => { t[key] = Number(r.value); out.textContent = `${Math.round(t[key] * 100)}%`; save(); });
      r.addEventListener('change', () => { if (live && !rec) play(now()); });
      return row(label, help, r, (v) => `${Math.round(v * 100)}%`);
    };
    const set = (patch) => {
      remember('Change track sound');
      Object.assign(t, patch);
      save();
      render();
      audition();
      prepare(t);
      loadUsedRooms();
      if (app.settings.monitor) app.mic.monitor(true);
    };
    insp.replaceChildren(
      h('div', { class: 'ms-insp-head' }, h('span', { class: 'ms-dot', style: `background:${t.color}` }), name,
        h('span', { class: 'ms-insp-busy muted small', role: 'status' }),
        tbtn(L('trash', 'Delete track'), 'Remove this track', () => {
          if (t.clips.length && !confirm(`Delete the track “${t.name}”?`)) return;
          remember('Delete track');
          project.tracks = project.tracks.filter((x) => x !== t);
          sel = { track: null, clip: null };
          render();
          save();
        }, 'btn small danger')),
      h('div', { class: 'ms-insp-grid' },
        h('div', {},
          h('h4', {}, L('sliders', 'Sound / voice effect')),
          chips(VOICE_FX, t.fx || 'clean', (id) => set({ fx: id })),
          h('p', { class: 'hint' }, t.kind === 'voice' ? 'Start with “Studio vocal”. Real rooms are recorded spaces (downloaded once). Voice changers with a new voice size take a moment to prepare. Effects never change your original recording — switch any time.' : 'Most beats sound best Clean. Try Lo-fi or Old radio for an intro.')),
        h('div', {},
          h('h4', {}, L('wand', 'Auto-tune')),
          chips(TUNE_STYLES, t.tune || 'off', (id) => set({ tune: id })),
          h('p', { class: 'hint' }, `Pulls your notes to the song key: `, h('b', {}, app.keyLabel()), '. Wrong-sounding? Import the beat first and press “Use these”, or change the key at the top.'),
          // one compact card: three small groups of knobs side by side (they wrap on narrow screens)
          h('div', { class: 'ms-insp-sec ms-knobcard' },
            h('div', { class: 'kn-group' }, h('small', { class: 'kn-group-name' }, 'Mix'),
              h('div', { class: 'kn-row' }, row('Pan', GUIDE.pan, pan, panText), amount('rev', 'Reverb', GUIDE.rev), amount('echo', 'Echo', GUIDE.echo))),
            h('div', { class: 'kn-group' }, h('small', { class: 'kn-group-name' }, 'Tone (EQ)'),
              h('div', { class: 'kn-row' }, db('eqLow', 'Bass', GUIDE.eqLow), db('eqMid', 'Middle', GUIDE.eqMid), db('eqHigh', 'Treble', GUIDE.eqHigh))),
            h('div', { class: 'kn-group' }, h('small', { class: 'kn-group-name' }, 'Dynamics'),
              h('div', { class: 'kn-row' }, amount('comp', 'Comp', GUIDE.comp), amount('pump', 'Pump', GUIDE.pump)))),
          t.kind === 'voice' ? vocalChainBox(t, set, audition) : null,
          t.kind === 'voice' && t.clips.some((c) => !c.notes) ? harmonyBox(t) : null,
          h('h4', {}, L('wave', 'Automation (changes over time)')),
          h('div', { class: 'ms-autopick', role: 'group', 'aria-label': 'Draw a line for' },
            ...Object.entries(AUTO).map(([k, a]) => h('button', {
              class: `btn small${autoKind(t) === k ? ' primary' : ''}`, type: 'button', 'aria-pressed': String(autoKind(t) === k),
              title: `Draw the ${a.name.toLowerCase()} over time on this track’s lane`,
              onclick: () => {
                if (autoKind(t) === k) { t.autoEdit = false; save(); render(); return; }
                t.autoEdit = k;
                if (!t[a.key]?.length) t[a.key] = [{ t: 0, v: a.def(t) }, { t: Math.max(songEnd(), barSec() * 8), v: a.def(t) }];
                save();
                render();
                toast(a.tip);
              },
            }, `${a.name}${t[a.key]?.length ? ' •' : ''}`)),
            autoKind(t) ? h('button', { class: 'btn small', type: 'button', onclick: () => { t.autoEdit = false; save(); render(); } }, L('check', 'Done')) : null),
          autoKind(t) ? h('button', {
            class: 'btn small', type: 'button',
            onclick: () => { const a = AUTO[autoKind(t)]; remember('Remove automation'); t[a.key] = []; t.autoEdit = false; save(); render(); if (live && !rec) play(now()); },
          }, L('reset', `Remove ${AUTO[autoKind(t)].name.toLowerCase()} line`)) : null,
          h('p', { class: 'hint' }, 'A dot (•) means the track has that line. Filter: pull it down for a muffled “far away” intro, then open it for the drop. Left/right moves a sound across the speakers.'),
          h('p', { class: 'hint' }, 'Volume is the slider on the track. Tip: voice a bit louder than the beat; extra takes (doubles) quieter and a little left/right.'))),
    );
    renderHeads();
  }

  // ---- vocal chain: one-tap presets + de-esser, doubler, delay throws
  function vocalChainBox(t, set, audition) {
    const knob = (key, label, help, heavy) => {
      const r = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(t[key] || 0), 'aria-label': label });
      const o = h('output', {}, `${Math.round((t[key] || 0) * 100)}%`);
      let before = null;
      r.addEventListener('input', () => { if (before == null) before = JSON.stringify(project); t[key] = Number(r.value); o.textContent = `${Math.round(t[key] * 100)}%`; });
      r.addEventListener('change', () => {
        undoStack.push({ s: before || JSON.stringify(project), label, at: Date.now() });
        redoStack.length = 0;
        before = null;
        save();
        if (heavy) prepare(t).then(() => audition()); else audition();
        renderChainPick();
      });
      return makeKnob(r, { label, help, format: (v) => `${Math.round(v * 100)}%`, color: t.color, size: 40 });
    };
    const pick = h('div', { class: 'ms-chips ms-vchain' });
    const isOn = (p) => Object.entries(p.set).every(([k, v]) => (t[k] ?? (k === 'fx' ? 'clean' : 0)) === v);
    function renderChainPick() {
      pick.replaceChildren(...VOCAL_PRESETS.map((p) => h('button', {
        type: 'button', class: `ms-chip${isOn(p) ? ' on' : ''}`, title: p.help, 'aria-pressed': String(isOn(p)),
        onclick: () => { set({ ...p.set }); toast(`“${p.name}” chain on: ${p.help}`); },
      }, p.name)));
    }
    renderChainPick();
    return h('div', { class: 'ms-chainbox' },
      h('h4', {}, L('wand', 'Vocal chain (one tap)')),
      pick,
      h('div', { class: 'kn-row' },
        knob('deess', 'De-esser', 'Softer “s”, “sh” and “t” sounds — they stop hissing in the headphones', true),
        knob('dbl', 'Doubler', 'Two quiet copies of your voice, left and right: wider and thicker, like a second take', false),
        knob('throw', 'Throws', 'Delay throws: an echo only on the last word of each line — the classic rap / R&B trick', false)),
      h('p', { class: 'hint' }, 'Presets set the effect, tone and these three. Change anything after — your recording is never changed.'));
  }

  // ---- auto vocal harmonies: a copy of the vocal sung a 3rd / 5th / octave away, in key
  // scale steps: 2 = a 3rd, 4 = a 5th, 7 = an octave
  const HARMONIES = [[2, '3rd above'], [4, '5th above'], [-2, '3rd below'], [-4, '5th below'], [7, 'Octave up'], [-7, 'Octave down']];
  function harmonyBox(t) {
    const out = h('span', { class: 'muted small', role: 'status' });
    const run = async (degs) => {
      const clips = t.clips.filter((c) => !c.notes && bufs.has(c.bufId));
      if (!clips.length) return;
      insp.querySelectorAll('.ms-harm button').forEach((b) => { b.disabled = true; });
      try {
        for (const deg of degs) {
          const label = HARMONIES.find(([d]) => d === deg)[1];
          const done = new Map();
          const ids = [...new Set(clips.map((c) => c.bufId))];
          for (let i = 0; i < ids.length; i += 1) {
            out.textContent = `Singing the ${label} harmony… ${Math.round((i / ids.length) * 100)}%`;
            done.set(ids[i], await processVoice(bufs.get(ids[i]), {
              key: app.settings.key, scale: app.settings.scale, harmony: deg,
              onProgress: (p) => { out.textContent = `Singing the ${label} harmony… ${Math.round(((i + p) / ids.length) * 100)}%`; },
            }));
          }
          remember('Add harmony');
          const nt = addTrack({ name: `${label} – ${t.name}`.slice(0, 30), kind: 'voice', fx: t.fx, tune: 'off' });
          Object.assign(nt, { vol: (t.vol ?? 1) * (Math.abs(deg) === 7 ? 0.4 : 0.5), pan: deg > 0 ? 0.35 : -0.35, rev: Math.max(t.rev || 0, 0.25), eqLow: -4 });
          project.tracks.splice(project.tracks.indexOf(nt), 1);
          project.tracks.splice(project.tracks.indexOf(t) + 1, 0, nt);
          for (const [id, buf] of done) { const nid = newId('b'); bufs.set(nid, buf); saveBuf(nid); done.set(id, nid); }
          nt.clips = clips.map((c) => ({ ...c, id: newId('c'), bufId: done.get(c.bufId) }));
        }
        out.textContent = '';
        render();
        save();
        loadUsedRooms();
        toast('Harmony added on its own track (quieter, a little to the side). Change its volume or delete it like any track.');
      } catch (e) { out.textContent = `Couldn’t make the harmony: ${e.message}`; }
      insp.querySelectorAll('.ms-harm button').forEach((b) => { b.disabled = false; });
    };
    return h('div', { class: 'ms-harm' },
      h('h4', {}, L('layers', 'Auto harmonies')),
      h('div', { class: 'ms-chips' },
        ...HARMONIES.map(([deg, label]) => h('button', { type: 'button', class: 'ms-chip', onclick: () => run([deg]) }, label)),
        h('button', { type: 'button', class: 'ms-chip on', title: '3rd above + 5th above', onclick: () => run([2, 4]) }, 'Full harmony (3rd + 5th)')),
      out,
      h('p', { class: 'hint' }, `Makes a second voice that follows yours, always in ${app.keyLabel()}. Sing clear notes for the best result; it works on every take on this track.`));
  }

  // shortcuts
  function key(e) {
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (!mod && lyr?.key(e)) { e.preventDefault(); return; }
    // with the dock open, the computer keyboard plays the instrument (Space still plays the song)
    if (dockTab === 'pads' && k !== ' ' && !mod && app.view('beats').api.key(e)) return;
    if (dockTab === 'keys' && k !== ' ' && !mod) { app.view('keys').key(e); return; }
    let used = true;
    if (k === ' ') spaceKey(e);
    else if (k === 'r' && !mod) (rec ? stopRecording() : startRecording());
    else if (k === 's' && !mod) splitClip();
    else if ((k === 'delete' || k === 'backspace') && sel.clip) deleteClip();
    else if (mod && k === 'z') (e.shiftKey ? redo : undo)();
    else if (mod && k === 'y') redo();
    else if (k === 'home') { pos = 0; if (live) play(0); drawPlayhead(); }
    else if (k === 'm' && !mod) addMarker();
    else if (k === '[' && !mod) jumpStep(-1);
    else if (k === ']' && !mod) jumpStep(1);
    else if (k === 'h' && !mod) showHistory();
    else if (k === 'arrowleft' || k === 'arrowright') { pos = Math.max(0, (live ? now() : pos) + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? barSec() : beatSec())); if (live) play(pos); drawPlayhead(); }
    else used = false;
    if (used) e.preventDefault();
  }
  tl.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    zoomTo(pps * Math.exp(-e.deltaY * 0.004));
  }, { passive: false });
  // two-finger pinch on phones/tablets
  const touches = new Map();
  let pinch = null;
  tl.addEventListener('touchstart', (e) => { if (e.touches.length === 2) pinch = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), pps }; }, { passive: true });
  tl.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    zoomTo(pinch.pps * (d / pinch.d));
  }, { passive: true });
  tl.addEventListener('touchend', () => { pinch = null; touches.clear(); });

  // ------------------------------------------------ instrument dock
  // Pads, Keys and the Beat maker slide up inside the Song, so you can play,
  // record and add beats without changing tabs.
  const dockBody = h('div', { class: 'ms-dock-body' });
  const dockTabs = h('div', { class: 'ms-dock-tabs', role: 'tablist' });
  const perfBtn = h('button', { class: 'btn small ms-rec', type: 'button', title: 'The song plays; everything you play on the pads / keys (screen, computer keys, Launchpad or Launchkey) becomes a new track' }, L('record', 'Record what I play'));
  const dock = h('div', { class: 'ms-dock', hidden: true, role: 'region', 'aria-label': 'Instruments' },
    h('div', { class: 'ms-dock-head' }, dockTabs, perfBtn,
      h('button', { class: 'btn small', type: 'button', title: 'Make the panel smaller / bigger', onclick: () => dock.classList.toggle('small') }, L('down')),
      h('button', { class: 'btn small', type: 'button', title: 'Close', onclick: () => closeDock() }, L('x'))),
    dockBody);
  let dockTab = null;
  const DOCK = [['pads', 'grid', 'Pads'], ['keys', 'piano', 'Keys & guitar'], ['melody', 'layers', 'Melody pattern'], ['beat', 'drum', 'Beat maker']];
  for (const [id, iconName, label] of DOCK) dockTabs.append(h('button', { type: 'button', role: 'tab', 'data-id': id, onclick: () => openDock(id) }, L(iconName, label)));
  function openDock(id) {
    dockTab = id;
    const b = app.view('beats').api.parts;
    const k = app.view('keys').api;
    if (id === 'pads') dockBody.replaceChildren(b.padsPanel);
    else if (id === 'keys') { dockBody.replaceChildren(k.parts.keysPanel, k.parts.chordsPanel); k.prepare(); }
    else if (id === 'melody') { dockBody.replaceChildren(k.parts.patPanel); k.prepare(); }
    else dockBody.replaceChildren(b.seqPanel);
    dockTabs.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.id === id)));
    dock.hidden = false;
    dockBody.scrollTop = 0;
    requestAnimationFrame(() => tl.scrollIntoView({ block: 'start', behavior: 'smooth' })); // keep the timeline visible above the panel
    dock.classList.remove('small');
    el.classList.add('dock-open');
    dockBtn.classList.add('primary');
  }
  function closeDock() {
    dock.hidden = true;
    dockTab = null;
    el.classList.remove('dock-open');
    dockBtn.classList.remove('primary');
    if (perf) stopPerf();
  }
  const dockBtn = h('button', { class: 'btn small', type: 'button', title: 'Open the pads, keyboard and beat maker right here', onclick: () => (dock.hidden ? openDock(dockTab || 'pads') : closeDock()) }, L('piano', 'Pads & keys'));

  // ---- record what you play (pads + keys) into a new track
  let perf = null;
  app.emit = (ev) => {
    if (!perf) return;
    if (ev.type === 'pad') perf.events.push({ type: 'pad', i: ev.i, opts: ev.opts, t0: ev.t });
    else if (ev.type === 'note') perf.open.set(ev.id, ev);
    else if (ev.type === 'off') {
      const on = perf.open.get(ev.id);
      if (on) { perf.open.delete(ev.id); perf.events.push({ type: 'note', ...on, t0: on.t, t1: ev.t }); }
    }
  };
  function startPerf() {
    if (rec) return;
    play(pos, { countFrom: app.settings.countIn ? pos - barSec() : null });
    perf = { events: [], open: new Map(), t0: live.t0, pos0: live.pos0 };
    setL(perfBtn, 'stop', 'Stop — add it to the song');
    perfBtn.classList.add('recording');
  }
  async function stopPerf() {
    const p = perf;
    perf = null;
    setL(perfBtn, 'record', 'Record what I play');
    perfBtn.classList.remove('recording');
    const ctxNow = audio().currentTime;
    stopPlayback(false);
    pos = Math.max(0, p.pos0 + (app.settings.countIn ? barSec() : 0));
    for (const on of p.open.values()) p.events.push({ type: 'note', ...on, t0: on.t, t1: ctxNow });
    if (!p.events.length) { drawPlayhead(); return toast('Nothing was played — tap the pads or keys while it records.'); }
    const first = Math.min(...p.events.map((e) => e.t0));
    const songAt = Math.max(0, p.pos0 + (first - p.t0) - 0.02);
    // pads and keys each become an editable clip (fix any note later in the piano roll)
    const padNotes = p.events.filter((e) => e.type === 'pad').map((e) => ({ m: e.i, t: e.t0 - first, d: 0.2, v: e.opts?.vel ?? 1, o: { note: e.opts?.note, chord: e.opts?.chord } }));
    const keyEvents = p.events.filter((e) => e.type === 'note');
    const keyNotes = keyEvents.flatMap((e) => e.notes.map((m) => ({ m, t: e.t0 - first, d: Math.max(0.05, e.t1 - e.t0), v: e.vel ?? 0.8 })));
    if (padNotes.length) await addNotes({ notes: padNotes, inst: 'pads', at: songAt, name: 'Pads', kind: 'beat' });
    if (keyNotes.length) await addNotes({ notes: keyNotes, inst: keyEvents[0].inst, at: songAt, name: INSTRUMENTS[keyEvents[0].inst]?.name || 'Keys', kind: 'keys' });
    toast('Added to your song. Tap the clip → “Edit notes” to fix any note.');
  }
  perfBtn.addEventListener('click', () => (perf ? stopPerf() : startPerf()));

  // ---- drag & drop onto the timeline: a beat from the Beat maker, or audio files
  const dropLine = h('div', { class: 'ms-dropline', hidden: true });
  const dropTime = (e) => {
    const grid = tl.querySelector('.ms-grid');
    const r = grid.getBoundingClientRect();
    return Math.max(0, (e.clientX - r.left - HEAD) / pps);
  };
  const isDrop = (e) => [...(e.dataTransfer?.types || [])].some((t) => t === 'application/x-sa-beat' || t === 'application/x-sa-loop' || t === 'application/x-sa-idea' || t === 'Files');
  tl.addEventListener('dragover', (e) => {
    if (!isDrop(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const t = app.dragging === 'beat' ? Math.round(dropTime(e) / barSec()) * barSec() : dropTime(e);
    dropLine.hidden = false;
    dropLine.style.transform = `translateX(${HEAD + t * pps}px)`;
    if (!dropLine.isConnected) tl.querySelector('.ms-grid')?.append(dropLine);
  });
  tl.addEventListener('dragleave', (e) => { if (!tl.contains(e.relatedTarget)) dropLine.hidden = true; });
  tl.addEventListener('drop', async (e) => {
    if (!isDrop(e)) return;
    e.preventDefault();
    dropLine.hidden = true;
    const laneId = e.target.closest?.('[data-lane]')?.dataset.lane || e.target.closest?.('.ms-clip')?.parentElement?.dataset.lane;
    const lane = trackById(laneId);
    const ideaId = e.dataTransfer.getData('application/x-sa-idea');
    if (ideaId) {
      const it = await ideas.byId(ideaId);
      if (it?.buffer) addBuffer(it.buffer, { name: it.name, kind: 'voice', fx: 'studio', at: dropTime(e), track: lane?.kind === 'voice' ? lane : null });
      return;
    }
    const loopId = e.dataTransfer.getData('application/x-sa-loop');
    if (loopId) {
      const l = lib.byId(loopId);
      if (l) await addLoopAt(l, Math.round(dropTime(e) / barSec()) * barSec());
      return;
    }
    const bars = e.dataTransfer.getData('application/x-sa-beat');
    if (bars) {
      const at = Math.round(dropTime(e) / barSec()) * barSec();
      toast('Adding your beat…');
      const beatsApi = app.view('beats').api;
      const buf = await beatsApi.renderBeat(Number(bars));
      addBuffer(buf, { name: beatsApi.beatName(), kind: 'beat', at, track: lane?.kind === 'beat' ? lane : null });
      toast('Beat dropped into your song.');
      return;
    }
    let at = dropTime(e);
    for (const file of e.dataTransfer.files) {
      if (!/^(audio|video)\//.test(file.type)) continue;
      try {
        const buf = await audio().decodeAudioData(await file.arrayBuffer());
        const first = !project.tracks.some((x) => x.clips.length);
        const added = addBuffer(buf, { name: cleanName(file.name), kind: 'beat', at });
        if (first) suggestKeyTempo(buf); else if (e.dataTransfer.files.length === 1) suggestFit(added.track, added.clip);
        at += buf.duration;
      } catch { toast(`Couldn’t read ${file.name}.`); }
    }
  });

  // ---- pads / keyboard connection (Launchpad, Launchkey, any MIDI device)
  const midiBtn = h('button', { class: 'btn small', type: 'button', title: 'Connect your Launchpad / Launchkey / MIDI keyboard (USB)', onclick: () => app.lp.connect() }, L('plug', 'Connect pads & keyboard'));
  const showMidi = () => {
    if (app.lp.connected) { setL(midiBtn, 'check', app.lp.name.replace(/\s*MIDI\s*\d*$/i, '') || 'Connected'); midiBtn.classList.add('connected'); } else { setL(midiBtn, 'plug', 'Connect pads & keyboard'); midiBtn.classList.remove('connected'); }
  };
  app.lp.listeners.add(showMidi);
  showMidi();
  addBar.prepend(dockBtn, midiBtn);
  addBar.append(
    tbtn(L('piano', 'New melody (draw notes)'), 'An empty melody clip you fill with the mouse in the piano roll', () => newNotesClip('keys')),
    tbtn(L('grid', 'New drum part (draw hits)'), 'An empty drum clip you fill in the drum editor', () => newNotesClip('pads')),
    tbtn(L('piano', 'Chord helper'), 'Pick a mood → chords that fit your key, played as chords or an arpeggio', () => chords.toggle()),
    tbtn(L('layers', 'Templates'), 'Start a new song from Trap, Lo-fi, Pop ballad, Afrobeats…', () => templates.toggle()),
    tbtn(L('headphones', 'Reference A/B'), 'Compare your mix with a pro song: loudness and bass / mids / highs', () => reference.toggle()));
  // tidy the buttons into groups: what each one is for
  {
    const btns = [...addBar.querySelectorAll(':scope > button')];
    const find = (text) => btns.find((b) => b !== dockBtn && b !== midiBtn && b.textContent.includes(text));
    const group = (name, ...items) => h('div', { class: 'ms-addgrp', role: 'group', 'aria-label': name }, h('small', { class: 'ms-addgrp-name' }, name), h('div', { class: 'ms-addgrp-btns' }, ...items.filter(Boolean)));
    const groups = [
      group('Add to song', find('Import song'), find('Find a beat'), find('New voice track'), find('Make a beat'), find('Add keys')),
      group('Write & draw', find('New melody'), find('New drum part'), find('Chord helper'), find('Templates')),
      group('Play live', dockBtn, midiBtn),
      group('Check your song', find('Practice'), find('Reference A/B')),
    ];
    const placed = new Set(groups.flatMap((g) => [...g.querySelectorAll('button')]));
    const rest = btns.filter((b) => !placed.has(b)); // anything added later still shows
    addBar.replaceChildren(...groups, ...(rest.length ? [group('More', ...rest)] : []), fileIn);
  }

  // ---- sound library: loops in the song's key and tempo
  let previewSrc = null;
  async function addLoopAt(l, at) {
    await addNotes({ notes: l.notes(), inst: l.inst, at, name: l.name, kind: l.kind, bars: l.bars });
    toast(`“${l.name}” added. Tap it → Edit notes to change it.`);
  }
  const lib = libraryPanel(app, {
    addLoop: (l) => addLoopAt(l, Math.round(Math.max(0, pos) / barSec()) * barSec()),
    async preview(l) {
      try { previewSrc?.stop(); } catch { /* done */ }
      const buf = await renderNotes({ notes: l.notes(), inst: l.inst, dur: l.bars * barSec() });
      const ctx = audio();
      previewSrc = ctx.createBufferSource();
      previewSrc.buffer = buf;
      previewSrc.connect(liveMaster());
      previewSrc.start();
    },
  });
  // ---- chord helper + arpeggiator, song templates, reference track (A/B)
  const previewNotes = async (notes, inst, bars) => {
    try { previewSrc?.stop(); } catch { /* done */ }
    const buf = await renderNotes({ notes, inst, dur: bars * barSec() });
    const ctx = audio();
    previewSrc = ctx.createBufferSource();
    previewSrc.buffer = buf;
    previewSrc.connect(liveMaster());
    previewSrc.start();
  };
  const stopPreview = () => { try { previewSrc?.stop(); } catch { /* done */ } previewSrc = null; };
  const chords = chordHelper(app, {
    add: ({ notes, inst, name, bars }) => addNotes({ notes, inst, at: Math.round(Math.max(0, pos) / barSec()) * barSec(), name, kind: 'keys', bars }),
    preview: previewNotes,
    stopPreview,
  });
  const templates = templatesPanel(app);
  const reference = referencePanel(app, { renderMix: (master) => renderAudio({ master }) });
  // punch in / out: re-record only bars a–b (the music starts a bar early so you can come in on time)
  const punchBar = h('div', { class: 'ms-punchbar', hidden: true });
  const punchState = h('b', { class: 'ms-switch-state' });
  const punchBtn = h('button', { type: 'button', class: 'ms-switch', title: 'Punch in/out: Record only re-records the bars you choose (e.g. bars 9–12) and stops by itself — the rest of the take stays.', 'aria-label': 'Punch in / out' }, ic('record'), h('span', {}, 'Punch'), punchState);
  transport.insertBefore(punchBtn, loopBtn.nextSibling); // next to Loop
  function showPunch() {
    const p = project.punch;
    const on = Boolean(p?.on);
    punchBtn.classList.toggle('on', on);
    punchBtn.setAttribute('aria-pressed', String(on));
    punchState.textContent = on ? `bars ${Math.round(p.a / barSec()) + 1}–${Math.round(p.b / barSec())}` : 'Off';
    punchBar.hidden = !on;
    if (!on) return;
    const from = h('input', { type: 'number', min: '1', max: '999', value: String(Math.round(p.a / barSec()) + 1), 'aria-label': 'Punch in at bar' });
    const to = h('input', { type: 'number', min: '1', max: '999', value: String(Math.round(p.b / barSec())), 'aria-label': 'Punch out after bar' });
    const apply = () => {
      const a = Math.max(1, Math.round(Number(from.value) || 1));
      const b = Math.max(a, Math.round(Number(to.value) || a));
      project.punch = { on: true, a: (a - 1) * barSec(), b: b * barSec() };
      save();
      render();
    };
    from.addEventListener('change', apply);
    to.addEventListener('change', apply);
    punchBar.replaceChildren(
      h('span', { class: 'ms-punchdot' }),
      h('label', {}, 'Re-record from bar', from), h('label', {}, 'to the end of bar', to),
      tbtn(L('record', 'Record this part'), 'Starts a bar early (pre-roll), records only inside the red range, then stops', () => (rec ? stopRecording() : startRecording()), 'btn small ms-rec'),
      h('span', { class: 'hint' }, 'Select a voice track first. Your old take outside these bars stays; the old part inside is kept under “Swap take”.'));
  }
  punchBtn.addEventListener('click', () => {
    if (project.punch?.on) project.punch.on = false;
    else {
      const s = secById(sel.section);
      const lp = project.loop?.on ? project.loop : null;
      const a = s ? s.start : lp ? lp.a : Math.floor(Math.max(0, pos) / barSec()) * barSec();
      project.punch = { on: true, a, b: s ? s.end : lp ? lp.b : a + 4 * barSec() };
    }
    save();
    render();
  });
  // ---- sampler: chop a clip into 16 pads (bank D)
  function chopToPads(c) {
    const src = bufs.get(c.bufId);
    if (!src) return;
    const sr = src.sampleRate;
    const a = Math.floor(c.offset * sr);
    const b = Math.min(src.length, Math.floor((c.offset + c.dur) * sr));
    const d = src.getChannelData(0);
    const hop = Math.round(sr * 0.01);
    const env = [];
    for (let i = a; i < b; i += hop) { let s = 0; for (let j = i; j < Math.min(b, i + hop); j += 1) s += d[j] * d[j]; env.push(Math.sqrt(s / hop)); }
    const peak = Math.max(...env) || 1;
    const onsets = [];
    for (let k = 2; k < env.length; k += 1) {
      const rise = env[k] - Math.max(env[k - 1], env[k - 2]);
      if (rise > peak * 0.12 && (!onsets.length || k - onsets[onsets.length - 1].k > 8)) onsets.push({ k, rise });
    }
    let starts = onsets.sort((x, y) => y.rise - x.rise).slice(0, 16).map((o) => o.k * hop).sort((x, y) => x - y);
    if (starts.length < 4) starts = Array.from({ length: 16 }, (_, i) => Math.floor(((b - a) * i) / 16)); // even slices
    const ch = src.numberOfChannels;
    starts.forEach((s, i) => {
      const start = a + s;
      const end = Math.min(b, a + (starts[i + 1] ?? (b - a)), start + Math.round(sr * 2.5));
      const len = Math.max(64, end - start);
      const slice = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: sr });
      for (let k = 0; k < ch; k += 1) {
        const seg = src.getChannelData(k).slice(start, start + len);
        const fade = Math.min(len, Math.round(sr * 0.01));
        for (let j = 0; j < fade; j += 1) seg[len - 1 - j] *= j / fade; // no click at the end
        slice.copyToChannel(seg, k);
      }
      app.customPads.set(48 + i, slice);
      store(`pad:${48 + i}`, bufferToStore(slice));
    });
    for (let i = starts.length; i < 16; i += 1) { app.customPads.delete(48 + i); store(`pad:${48 + i}`, undefined); }
    toast(`Chopped into ${starts.length} pads. Play them: Pads & keys → Bank D (or Beat maker → Pads → Bank D).`);
  }
  // ---- private listen links + timed comments (feedback)
  const feedbackBody = h('div', { class: 'ms-fb-body' });
  const feedback = h('details', { class: 'panel ms-feedback' },
    h('summary', {}, L('send', 'Feedback (private listen links)')),
    h('p', { class: 'hint' }, 'Press “Share for feedback” to make a link. Whoever has it can listen and comment at a moment in the song. Tap a comment to jump there.'),
    feedbackBody);
  feedback.addEventListener('toggle', () => { if (feedback.open) loadFeedback(); });
  async function shareForFeedback() {
    if (!app.features?.musicShare) return toast('Listen links need the database updates 008 and 009 first (supabase/migrations).');
    await app.saveOnline?.();
    if (!project.cloudId) return toast('Add something to your song first, then share it.');
    const file = await songFile('mp3');
    if (!file) return;
    exportNote.textContent = 'Uploading the mix…';
    const ticket = await app.upload(file, 'music');
    const share = await app.api(`/api/studio/music/projects/${project.cloudId}/shares`, { method: 'POST', body: { title: songName(), path: ticket.path } });
    exportNote.textContent = '';
    try { await navigator.clipboard.writeText(share.url); toast('Link copied — paste it in a message to a friend or producer.'); } catch { toast('Link ready — copy it from the Feedback panel.'); }
    feedback.open = true;
    loadFeedback();
  }
  async function loadFeedback() {
    if (!app.features?.musicShare || !project.cloudId) {
      feedbackBody.replaceChildren(h('p', { class: 'muted small' }, app.features?.musicShare ? 'No links yet for this song.' : 'Listen links need the database updates 008 and 009 (supabase/migrations).'));
      return;
    }
    feedbackBody.replaceChildren(h('p', { class: 'muted small' }, 'Loading…'));
    try {
      const shares = await app.api(`/api/studio/music/projects/${project.cloudId}/shares`);
      if (!shares.length) { feedbackBody.replaceChildren(h('p', { class: 'muted small' }, 'No links yet for this song.')); return; }
      feedbackBody.replaceChildren(...shares.map((s) => {
        const link = h('input', { class: 'ms-fb-link', readonly: true, value: s.url, 'aria-label': 'Listen link', onclick: (e) => e.target.select() });
        return h('div', { class: 'ms-fb-share' },
          h('div', { class: 'ms-fb-head' },
            h('b', {}, s.title), h('small', { class: 'muted' }, `shared ${new Date(s.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · ${s.comments.length} comment${s.comments.length === 1 ? '' : 's'}`)),
          h('div', { class: 'ms-fb-tools' }, link,
            tbtn(L('copy', 'Copy'), 'Copy the link', async () => { try { await navigator.clipboard.writeText(s.url); toast('Link copied.'); } catch { link.select(); } }),
            tbtn(L('trash', 'Delete link'), 'The link stops working and its comments are removed', async () => {
              if (!confirm('Delete this link? It stops working and its comments are removed.')) return;
              await app.api(`/api/studio/music/shares/${s.token}`, { method: 'DELETE' });
              loadFeedback();
            }, 'btn small danger')),
          h('ul', { class: 'ms-fb-comments' }, ...(s.comments.length ? s.comments.map((c) => h('li', { title: 'Jump to this moment', onclick: () => { pos = c.at; play(c.at); } },
            h('span', { class: 'ms-fb-at' }, fmtTime(c.at).replace(/\.\d$/, '')),
            h('span', {}, h('b', {}, c.name), ' ', c.body),
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Delete comment', onclick: async (e) => { e.stopPropagation(); await app.api(`/api/studio/music/comments/${c.id}`, { method: 'DELETE' }); loadFeedback(); } }, ic('x')))) : [h('li', { class: 'muted small' }, 'No comments yet.')])));
      }));
    } catch (e) { feedbackBody.replaceChildren(h('p', { class: 'muted small' }, e.message)); }
  }
  const practice = practicePanel(app);
  const video = videoPanel(app, { renderMix: () => renderAudio() });
  const ideas = ideasPanel(app, { addToSong: (b, name) => { addBuffer(b, { name, kind: 'voice', fx: 'studio' }); toast(`“${name}” is in your song at the playhead.`); } });
  lyr = lyricsPanel(app, { project: () => project, now: () => (live ? now() : pos), isPlaying: () => Boolean(live), changed: () => save(), tracks: app.tracks || [] });
  const el = h('div', { class: 'ms-song' },
    lyr.el,
    ideas.el,
    lib.el,
    templates.el, h('div', { class: 'panel ms-deck' }, transport, histBox, addBar, findBeat.el, suggest, punchBar, practice.el, chords.el, reference.el, jumpBar, tl, mixBox, secBar, clipBar, rollBox, sepBox, insp),
    h('details', { class: 'panel ms-micbox', open: true }, h('summary', {}, L('mic', 'Microphone setup')), micBox),
    h('div', { class: 'panel' }, h('h3', {}, 'Finish'), h('p', { class: 'muted small' }, 'Mixes every track with its effects into one file. Your project is also saved in this browser automatically.'), exportBar, video.el),
    feedback,
    h('p', { class: 'hint' }, 'Shortcuts: Space play / pause (double-tap: from the start) · R record · S split · Delete remove clip · ← → move a beat (Shift: a bar) · M marker · [ ] jump · H history · Ctrl+Z undo · Ctrl + scroll / pinch to zoom · ? all shortcuts. While Pads & keys is open, your computer keys play the instrument instead.'),
    dock,
  );
  // re-layout when the screen size changes (phone rotate, window resize)
  let lastW = 0;
  new ResizeObserver(() => { const w = tl.clientWidth; if (w && Math.abs(w - lastW) > 40) { lastW = w; render(); } }).observe(tl);
  render();
  restore();
  return {
    el,
    key,
    keyUp(e) { if (dockTab === 'keys') app.view('keys').keyUp(e); },
    show() { render(); micBox.refresh(); if (dockTab) openDock(dockTab); },
    hide() { practice.stop(); ideas.stop(); if (rec) stopRecording(); else if (perf) stopPerf(); else stopPlayback(); },
  };
}
