// Song templates: a ready song skeleton in one click — tempo + key, drums, chords,
// a bass line, the arrangement (Intro / Verse / Hook…), a mix with sidechain pump,
// and an empty vocal track with the right voice sound and auto-tune.
import { progressionNotes } from './chords.js';
import { L, setL } from './icons.js';
import { BEAT_COUNT, SETS, KIT, beatInfo, buildEmoBeat, renderPreview, clearPreviews } from './emotrap.js';
import { audio, liveMaster, store, bufferToStore } from './engine.js';

// key: 0 = C … 11 = B. beat: a Beat maker style. chords: scale degrees, one per bar.
export const TEMPLATES = {
  trap: {
    name: 'Trap', bpm: 140, key: 6, scale: 'minor', beat: 'trap', art: ['#7b2cff', '#ff2e63'],
    blurb: 'Dark pads, bell arp, 808s, hard auto-tune',
    chords: { degrees: [0, 0, 5, 4], inst: 'sf_warmpad', pattern: 'block', vol: 0.55, pump: 0.35 },
    lead: { degrees: [0, 0, 5, 4], inst: 'bell', pattern: 'broken', rate: 4, vol: 0.4 },
    voice: { fx: 'rap', tune: 'robotic' },
  },
  lofi: {
    name: 'Lo-fi', bpm: 85, key: 5, scale: 'major', beat: 'lofi', art: ['#ff9a8b', '#6a5acd'],
    blurb: 'Jazzy Rhodes 7ths, lazy swing drums',
    chords: { degrees: [1, 4, 0, 5], inst: 'sf_rhodes', pattern: 'block', seventh: true, vol: 0.7, pump: 0.25, swing: 0.2, human: 0.5 },
    bass: { inst: 'sf_fbass', vol: 0.7 },
    voice: { fx: 'studio', tune: 'natural' },
  },
  ballad: {
    name: 'Pop ballad', bpm: 72, key: 0, scale: 'major', beat: 'rnb', art: ['#ffd36b', '#ff5d73'],
    blurb: 'Grand piano, strings, slow groove',
    chords: { degrees: [0, 4, 5, 3], inst: 'sf_grand', pattern: 'broken', rate: 2, vol: 0.75, human: 0.35 },
    pad: { degrees: [0, 4, 5, 3], inst: 'sf_strings', vol: 0.35 },
    bass: { inst: 'sf_fbass', vol: 0.6 },
    voice: { fx: 'studio', tune: 'ballad' },
  },
  afro: {
    name: 'Afrobeats', bpm: 106, key: 7, scale: 'major', beat: 'afro', art: ['#36d07a', '#ffb347'],
    blurb: 'Bouncy guitar stabs, log drums feel',
    chords: { degrees: [0, 3, 4, 3], inst: 'sf_nylon', pattern: 'stabs', vol: 0.65, swing: 0.1 },
    bass: { inst: 'sf_fbass', vol: 0.7 },
    voice: { fx: 'studio', tune: 'rnb' },
  },
  drill: {
    name: 'Drill', bpm: 142, key: 4, scale: 'minor', beat: 'drill', art: ['#3a4767', '#5fd0c9'],
    blurb: 'Choir + strings, sliding 808 groove',
    chords: { degrees: [0, 6, 5, 6], inst: 'sf_choir', pattern: 'block', vol: 0.5, pump: 0.2 },
    lead: { degrees: [0, 6, 5, 6], inst: 'sf_strings', pattern: 'pulse', vol: 0.3 },
    voice: { fx: 'rap', tune: 'off' },
  },
  edm: {
    name: 'Dance / EDM', bpm: 124, key: 9, scale: 'minor', beat: 'pop', art: ['#00e5ff', '#b07cff'],
    blurb: 'Pumping pad chords, four-on-the-floor',
    chords: { degrees: [5, 3, 0, 4], inst: 'sf_warmpad', pattern: 'pulse', vol: 0.6, pump: 0.65 },
    bass: { inst: 'bass', vol: 0.65, pump: 0.5 },
    voice: { fx: 'studio', tune: 'strong' },
  },
  boombap: {
    name: 'Boom bap', bpm: 90, key: 2, scale: 'minor', beat: 'boombap', art: ['#c8a165', '#5b3a29'],
    blurb: '90s hip-hop, dusty keys',
    chords: { degrees: [5, 3, 0, 4], inst: 'sf_rhodes', pattern: 'stabs', vol: 0.6, swing: 0.2, human: 0.4 },
    bass: { inst: 'sf_fbass', vol: 0.7 },
    voice: { fx: 'rap', tune: 'off' },
  },
  reggaeton: {
    name: 'Reggaeton', bpm: 95, key: 9, scale: 'minor', beat: 'dembow', art: ['#ff5d73', '#ffd36b'],
    blurb: 'Dembow rhythm, pluck chords',
    chords: { degrees: [0, 5, 2, 6], inst: 'pluck', pattern: 'stabs', vol: 0.6, pump: 0.2 },
    bass: { inst: 'bass', vol: 0.7 },
    voice: { fx: 'studio', tune: 'strong' },
  },
};

// arrangement in bars: drums sit out in the Intro and Outro
const PLAN = [['Intro', 4], ['Hook', 8], ['Verse', 16], ['Hook', 8], ['Verse', 16], ['Hook', 8], ['Outro', 4]];

export function templatesPanel(app, { onDone } = {}) {
  const { h, toast } = app;
  const el = h('div', { class: 'tp panel', hidden: true, role: 'region', 'aria-label': 'Song templates' });
  const status = h('span', { class: 'muted small', role: 'status' });
  const NAMES = ['C', 'C#', 'D', 'E♭', 'E', 'F', 'F#', 'G', 'A♭', 'A', 'B♭', 'B'];
  let busy = false;

  async function build(id) {
    if (busy) return;
    const tp = TEMPLATES[id];
    const song = app.song;
    if (song.songEnd() > 0) {
      const online = app.features?.music;
      if (!confirm(online ? `Start a new song from “${tp.name}”? Your current song stays saved in My songs.` : `Start a new song from “${tp.name}”? This replaces the song in this browser (it isn’t saved online). Download it first if you want to keep it.`)) return;
      if (online) await app.saveOnline?.().catch(() => {});
    }
    busy = true;
    el.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      status.textContent = `Building your ${tp.name} song…`;
      song.newSong(`${tp.name} idea`);
      app.set({ bpm: tp.bpm, key: tp.key, scale: tp.scale });
      const bar = (60 / tp.bpm) * 4;
      const total = PLAN.reduce((n, [, b]) => n + b, 0);
      const sections = [];
      let at = 0;
      for (const [name, bars] of PLAN) { sections.push({ name, start: at * bar, end: (at + bars) * bar }); at += bars; }
      song.setSections(sections);
      const introBars = PLAN[0][1];
      const outroBars = PLAN[PLAN.length - 1][1];
      const opts = (c) => ({ key: tp.key, scale: tp.scale, bpm: tp.bpm, pattern: c.pattern || 'block', rate: c.rate || 4, seventh: Boolean(c.seventh || tp.chords.seventh), octaves: 1 });

      // drums (from the Beat maker style) from the end of the intro to the start of the outro
      status.textContent = 'Recording the drums…';
      const beats = app.view('beats').api;
      beats.loadPreset(tp.beat);
      const beatBuf = await beats.renderBeat(total - introBars - outroBars);
      const drums = song.addBuffer(beatBuf, { name: `${tp.name} drums`, kind: 'beat', at: introBars * bar });
      song.patchTrack(drums.track.id, { name: 'Drums', vol: 0.9 });

      status.textContent = 'Playing the chords…';
      const chords = progressionNotes(tp.chords.degrees, { ...opts(tp.chords), bars: total, bass: Boolean(tp.bass) });
      const cc = await song.addNotes({ notes: chords.notes, inst: tp.chords.inst, at: 0, name: 'Chords', kind: 'keys', bars: total, swing: tp.chords.swing || 0, human: tp.chords.human || 0 });
      song.patchTrackOf(cc.id, { name: 'Chords', vol: tp.chords.vol ?? 0.7, pump: tp.chords.pump || 0 });
      if (tp.bass && chords.bassNotes.length) {
        status.textContent = 'Adding the bass…';
        // the bass plays with the drums (not in the Intro / Outro)
        const a = introBars * bar - 0.001;
        const b = (total - outroBars) * bar - 0.001;
        const bassNotes = chords.bassNotes.filter((n) => n.t >= a && n.t < b).map((n) => ({ ...n, t: Math.max(0, n.t - introBars * bar) }));
        const bc = await song.addNotes({ notes: bassNotes, inst: tp.bass.inst, at: introBars * bar, name: 'Bass', kind: 'keys', bars: total - introBars - outroBars });
        song.patchTrackOf(bc.id, { name: 'Bass', vol: tp.bass.vol ?? 0.7, pump: tp.bass.pump || 0 });
      }
      for (const part of ['lead', 'pad']) {
        const p = tp[part];
        if (!p) continue;
        status.textContent = part === 'lead' ? 'Adding the melody…' : 'Adding the strings…';
        // the lead plays in the hooks only; the pad under everything
        const n = progressionNotes(p.degrees, { ...opts(p), bars: part === 'pad' ? total : 8 });
        if (part === 'pad') {
          const c = await song.addNotes({ notes: n.notes.map((x) => ({ ...x, m: x.m + 12, v: 0.55 })), inst: p.inst, at: 0, name: 'Strings', kind: 'keys', bars: total });
          song.patchTrackOf(c.id, { name: 'Strings', vol: p.vol ?? 0.4 });
        } else {
          let trackId = null;
          for (const s of sections.filter((x) => x.name === 'Hook')) {
            const c = await song.addNotes({ notes: n.notes.map((x) => ({ ...x, m: x.m + 12 })), inst: p.inst, at: s.start, name: 'Hook melody', kind: 'keys', bars: 8, track: trackId });
            trackId = song.trackIdOf(c.id);
            song.patchTrackOf(c.id, { name: 'Hook melody', vol: p.vol ?? 0.4, pan: 0.2 });
          }
        }
      }
      song.addVoiceTrack({ name: 'Vocals', fx: tp.voice.fx, tune: tp.voice.tune });
      song.finishTemplate();
      status.textContent = '';
      el.hidden = true;
      toast(`${tp.name} song ready at ${tp.bpm} BPM in ${NAMES[tp.key]} ${tp.scale}. Press Play, then record on the Vocals track.`);
      onDone?.();
    } catch (e) {
      status.textContent = `Couldn’t build the template: ${e.message}`;
    } finally {
      busy = false;
      el.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }

  // ---- Emo trap beat machine: 500 original ~3 minute beats, built from their number
  const NAMES_LONG = ['C', 'C#', 'D', 'E♭', 'E', 'F', 'F#', 'G', 'A♭', 'A', 'B♭', 'B'];
  let num = Math.min(BEAT_COUNT, Math.max(1, Number(localStorage.getItem('sa_emo_n')) || 1));
  const numIn = h('input', { type: 'number', min: '1', max: String(BEAT_COUNT), value: String(num), class: 'emo-num', 'aria-label': 'Beat number' });
  const card = h('div', { class: 'emo-card' });
  const showBeat = () => {
    const i = beatInfo(num);
    numIn.value = String(num);
    try { localStorage.setItem('sa_emo_n', String(num)); } catch { /* fine */ }
    card.replaceChildren(
      h('b', {}, `#${num} · ${i.name}`),
      h('span', { class: 'tp-tags' }, h('em', {}, setOf(num).name), h('em', {}, i.vibe.name), h('em', {}, `${i.bpm} BPM`), h('em', {}, `${NAMES_LONG[i.key]}m`), h('em', {}, `${Math.floor(i.seconds / 60)}:${String(i.seconds % 60).padStart(2, '0')}`)),
      h('small', {}, i.plan.map(([s, b]) => `${s} ${b}`).join(' · ') + ' bars'));
  };
  // ---- Listen: hear the hook before building (while it plays, changing the number plays the new one)
  let player = null; // { src, n }
  let want = 0; // the beat a Listen was last asked for (a slow render of an older one is dropped)
  const listenBtn = h('button', { type: 'button', class: 'btn small emo-listen', title: 'Hear the hook of this beat (about 25 s)' }, L('play', 'Listen'));
  const setListen = (state) => {
    listenBtn.classList.toggle('on', state === 'play');
    listenBtn.disabled = state === 'load';
    if (state === 'play') setL(listenBtn, 'stop', 'Stop'); else if (state === 'load') setL(listenBtn, 'headphones', 'Loading…'); else setL(listenBtn, 'play', 'Listen');
  };
  function stopListen() {
    want = 0;
    if (player) { try { player.src.stop(); } catch { /* ended */ } player = null; }
    setListen('idle');
  }
  async function listen() {
    const n = num;
    want = n;
    if (player) { try { player.src.stop(); } catch { /* ended */ } player = null; }
    app.song?.stop?.(); // not on top of the song
    setListen('load');
    try {
      const buf = await renderPreview(n, app.customPads);
      if (want !== n) return;
      const ctx = audio();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(liveMaster());
      src.onended = () => { if (player?.src === src) { player = null; setListen('idle'); } };
      src.start();
      player = { src, n };
      setListen('play');
    } catch (e) { setListen('idle'); toast(`Couldn’t play the preview: ${e.message}`); }
  }
  listenBtn.addEventListener('click', () => (player || listenBtn.disabled ? stopListen() : listen()));
  const setOf = (n) => SETS.find((s) => n >= s.from && n <= s.to) || SETS[0];

  // ---- My drum kit: your own one-shot samples (e.g. a free trap drum kit from a producer) replace
  // the beat machine's kick / snare / clap / hats. Kept in this browser; used in Listen and Build.
  const kitSlots = [['kick', 'Kick'], ['snare', 'Snare'], ['clap', 'Clap'], ['hat', 'Hi-hat'], ['open', 'Open hat']];
  const kitBox = h('div', { class: 'emo-kit' });
  function drawKit() {
    kitBox.replaceChildren(...kitSlots.map(([k, label]) => {
      const i = KIT[k];
      const own = app.customPads.has(i);
      const pickIn = h('input', { type: 'file', accept: 'audio/*', hidden: true });
      pickIn.addEventListener('change', async () => {
        const f = pickIn.files[0];
        if (!f) return;
        try {
          const buf = await audio().decodeAudioData(await f.arrayBuffer());
          app.customPads.set(i, buf);
          await store(`pad:${i}`, bufferToStore(buf));
          clearPreviews();
          toast(`${label}: “${f.name}” is now used in every beat.`);
        } catch { toast('That file couldn’t be read. Use a WAV or MP3 one-shot.'); }
        drawKit();
      });
      return h('span', { class: `emo-slot${own ? ' own' : ''}` },
        h('b', {}, label), h('small', {}, own ? 'your sound' : 'studio sound'),
        h('button', { type: 'button', class: 'btn small', onclick: () => pickIn.click() }, L('import', own ? 'Change' : 'Load')),
        own ? h('button', { type: 'button', class: 'btn small', title: 'Back to the studio sound', onclick: async () => { app.customPads.delete(i); await store(`pad:${i}`, undefined); clearPreviews(); drawKit(); } }, L('reset')) : null,
        pickIn);
    }));
  }
  drawKit();
  const kitPanel = h('details', { class: 'emo-kitwrap' },
    h('summary', {}, L('drum', 'My drum kit — use your own drum samples')),
    h('p', { class: 'hint' }, 'Got a drum kit (many producers give free trap kits that are royalty-free)? Load its kick, snare, clap and hi-hats here, one sound each (a short WAV / MP3). Every beat — Listen and Build — then uses your drums. They stay in this browser. The 808 stays the studio’s, so it can follow the chords and glide.'),
    kitBox);
  const go = (d) => { num = ((num - 1 + d + BEAT_COUNT) % BEAT_COUNT) + 1; showBeat(); if (player) listen(); };
  numIn.addEventListener('change', () => { num = Math.min(BEAT_COUNT, Math.max(1, Math.round(Number(numIn.value)) || 1)); showBeat(); if (player) listen(); });
  async function buildBeat() {
    if (busy) return;
    const song = app.song;
    const info = beatInfo(num);
    if (song.songEnd() > 0) {
      const online = app.features?.music;
      if (!confirm(online ? `Start a new song on beat #${num} “${info.name}”? Your current song stays saved in My songs.` : `Start a new song on beat #${num}? This replaces the song in this browser (it isn’t saved online). Download it first if you want to keep it.`)) return;
      if (online) await app.saveOnline?.().catch(() => {});
    }
    stopListen();
    busy = true;
    el.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      await buildEmoBeat(num, { song, set: (p) => app.set(p), say: (t) => { status.textContent = t; } });
      status.textContent = '';
      el.hidden = true;
      toast(`Beat #${num} “${info.name}” is ready (${info.bpm} BPM, ${NAMES_LONG[info.key]} minor, about 3 min). Press Play — then record on the Vocals track or add your own tracks. Every part is editable.`);
      onDone?.();
    } catch (e) {
      status.textContent = `Couldn’t build the beat: ${e.message}`;
    } finally {
      busy = false;
      el.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }
  showBeat();
  const emo = h('div', { class: 'emo' },
    h('div', { class: 'emo-head' }, h('b', {}, L('music', `Emo trap beat machine · ${BEAT_COUNT} beats`)), h('small', { class: 'muted' }, 'Original melodic emo-rap beats: sad guitars and strings (no piano), real drum samples with hi-hat rolls, gliding 808s. About 3 minutes each, with Intro, Hooks, Verses and a Bridge. Made by this studio: yours to use and release.')),
    h('div', { class: 'emo-row' },
      ...SETS.map((s) => h('button', { type: 'button', class: 'btn small', title: `${s.tip} (#${s.from}–${s.to})`, onclick: () => { if (num < s.from || num > s.to) { num = s.from; showBeat(); if (player) listen(); } } }, `${s.name} (${s.from}–${s.to})`))),
    h('div', { class: 'emo-row' },
      h('button', { type: 'button', class: 'btn small', 'aria-label': 'Previous beat', onclick: () => go(-1) }, L('left')),
      numIn,
      h('button', { type: 'button', class: 'btn small', 'aria-label': 'Next beat', onclick: () => go(1) }, L('right')),
      h('button', { type: 'button', class: 'btn small', title: 'A random beat from the same set (Fast, Slow or Guitar)', onclick: () => { const s = setOf(num); num = s.from + Math.floor(Math.random() * (s.to - s.from + 1)); showBeat(); if (player) listen(); } }, L('dice', 'Random')),
      listenBtn,
      card,
      h('button', { type: 'button', class: 'btn small primary', onclick: buildBeat }, L('plus', 'Build this beat'))),
    kitPanel);

  const cards = Object.entries(TEMPLATES).map(([id, tp]) => h('button', {
    type: 'button', class: 'tp-card', style: `--a:${tp.art[0]};--b:${tp.art[1]}`, onclick: () => build(id),
    title: `Start a new ${tp.name} song`,
  },
  h('span', { class: 'tp-art', 'aria-hidden': 'true' }, h('i', { class: 'tp-disc' }), h('i', { class: 'tp-bars' }, ...Array.from({ length: 7 }, (_, i) => h('b', { style: `--i:${i}` })))),
  h('span', { class: 'tp-meta' },
    h('b', {}, tp.name),
    h('span', { class: 'tp-tags' }, h('em', {}, `${tp.bpm} BPM`), h('em', {}, `${NAMES[tp.key]}${tp.scale === 'minor' ? 'm' : ''}`)),
    h('small', {}, tp.blurb))));

  el.append(
    h('div', { class: 'ch-head' }, h('b', {}, L('layers', 'Start from a template')),
      h('button', { type: 'button', class: 'btn small', title: 'Close', onclick: () => { el.hidden = true; stopListen(); } }, L('x'))),
    h('p', { class: 'hint' }, 'A full song skeleton in one click: drums, chords, bass, the arrangement (Intro, Hook, Verse…), a mix with sidechain pump and a vocal track set up for the style. Change anything afterwards.'),
    emo,
    h('div', { class: 'tp-grid' }, ...cards),
    status);
  return {
    el,
    toggle(show = el.hidden) { el.hidden = !show; if (!show) stopListen(); if (show) requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); },
  };
}
