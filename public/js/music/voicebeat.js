// Voice → beat: beatbox into the mic ("boom" = kick, "ka"/"pf" = snare, "ts" = hi-hat…)
// and it becomes a Beat maker pattern; hum or sing a tune and it becomes a Melody
// pattern in the song key. Optional click track so it lands exactly on the beat.
// "Teach my sounds": record each drum sound once, so ANY word you like works.
import { audio, liveMaster, recorderNode, voiceToBeat, voiceToMelody, teachHits, CLICK_HZ } from './engine.js';
import { ROW_PADS } from './beats.js';
import { micPanel } from './app.js';
import { L, ic, setL } from './icons.js';

const PROFILE_KEY = 'sa_vb_profile';
// the drum sounds you can make, with words that work out of the box
const SOUNDS = [
  ['kick', 'Kick', '“boom”, “b”, “bm”, “dum”'],
  ['snare', 'Snare', '“ka”, “pf”, “psh”, “kh”'],
  ['hat', 'Hi-hat', '“ts”, “t”, “tch”, “chi”'],
  ['open', 'Open hat', 'a long “tsss”'],
  ['clap', 'Clap', '“cha”, “pah” or a real clap'],
  ['rim', 'Rim / click', 'tongue click “tok”, “tk”'],
  ['shaker', 'Shaker', '“shh”, “sh”, “fff”'],
  ['bass', '808 bass', 'a long low “dooom” / “mmm”'],
];

export function voiceBeatView(app) {
  const { h, toast } = app;
  let mode = 'beat';
  let rec = null; // recording in progress
  let starting = false; // the mic is being opened (ignore extra clicks)
  let last = null; // { buffer, origin }
  let profile = {};
  try { profile = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}'); } catch { profile = {}; }
  const saveProfile = () => { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch { /* ignore */ } };
  const taught = () => SOUNDS.filter(([k]) => profile[k]?.length).length;

  // ---- click track (count-in of 4, then every beat until Stop)
  function blip(ctx, t, accent) {
    const o = ctx.createOscillator();
    o.frequency.value = accent ? CLICK_HZ[1] : CLICK_HZ[0];
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.22, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(g).connect(liveMaster());
    o.start(t);
    o.stop(t + 0.08);
  }

  // ---- microphone capture → AudioBuffer
  async function capture() {
    if (!(await app.mic.ensure())) return null;
    mic.refresh();
    const ctx = audio();
    let node;
    try { node = await recorderNode(ctx); } catch { toast('This browser can’t record here. Try Chrome, Edge or Safari 15+.'); return null; }
    const chunks = [];
    node.port.onmessage = (e) => chunks.push(e.data);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    app.mic.input.connect(node);
    node.connect(sink).connect(ctx.destination);
    return {
      chunks,
      async finish() {
        node.port.postMessage('stop');
        await new Promise((res) => setTimeout(res, 160));
        try { app.mic.input?.disconnect(node); } catch { /* gone */ }
        node.disconnect();
        const total = chunks.reduce((n, c) => n + c.d.reduce((m, a) => m + a.length, 0), 0);
        if (!total) return null;
        const data = new Float32Array(total);
        let o = 0;
        for (const c of chunks) for (const a of c.d) { data.set(a, o); o += a.length; }
        const buffer = new AudioBuffer({ length: total, numberOfChannels: 1, sampleRate: ctx.sampleRate });
        buffer.copyToChannel(data, 0);
        return buffer;
      },
    };
  }

  const stopPlayback = () => {
    const b = app.peek('beats')?.api;
    if (b?.playing()) b.toggle();
    app.peek('keys')?.api.stopMelody();
    showPlay(false);
  };

  async function start() {
    if (rec || starting) return;
    starting = true;
    stopPlayback();
    setL(recBtn, 'mic', 'Opening the mic…');
    let cap = null;
    try { cap = await capture(); } finally { starting = false; }
    if (!cap) { setL(recBtn, 'record', 'Record'); return; }
    const ctx = audio();
    const beat = 60 / app.settings.bpm;
    const t0 = ctx.currentTime + 0.15;
    rec = { cap, origin: click.checked ? t0 + 4 * beat : null, timer: 0, n: 0, t0 };
    const go = mode === 'beat' ? 'Recording… beatbox now. Press Stop (or R) when you’re done.' : 'Recording… hum or sing your tune. Press Stop (or R) when you’re done.';
    if (click.checked) {
      const schedule = () => {
        while (rec && t0 + rec.n * beat < ctx.currentTime + 0.2) { blip(ctx, t0 + rec.n * beat, rec.n % 4 === 0); rec.n += 1; }
      };
      schedule();
      rec.timer = setInterval(schedule, 40);
      status.textContent = 'Count-in: 1 · 2 · 3 · 4 — then go!';
      setTimeout(() => { if (rec) status.textContent = go; }, 4 * beat * 1000);
    } else status.textContent = go;
    setL(recBtn, 'stop', 'Stop');
    recBtn.classList.add('recording');
  }

  async function stop({ discard = false } = {}) {
    const r = rec;
    if (!r) return;
    rec = null;
    clearInterval(r.timer);
    setL(recBtn, 'record', 'Record');
    recBtn.classList.remove('recording');
    status.textContent = discard ? '' : 'Listening to your voice…';
    const buffer = await r.cap.finish();
    if (discard) return;
    const ctx = audio();
    if (!buffer || buffer.duration < 0.8) { status.textContent = 'Too short — record at least a bar.'; return; }
    // when beat 1 is in the recording: the click was heard late (output) and the voice arrives late (input)
    const comp = (ctx.outputLatency || ctx.baseLatency || 0) + app.mic.inputLatency() + app.settings.latencyMs / 1000;
    const origin = r.origin === null ? null : r.origin - r.cap.chunks[0].t + comp;
    last = { buffer, origin };
    await convert();
  }

  async function convert() {
    if (!last) return;
    const { buffer, origin } = last;
    const bpm = origin !== null ? app.settings.bpm : null;
    status.textContent = 'Listening to your voice…';
    reuseBtn.hidden = true;
    await new Promise((r) => setTimeout(r, 20));
    try {
      if (mode === 'beat') {
        const res = voiceToBeat(buffer, { bpm, origin, add808: add808.checked, clicked: origin !== null, profile: taught() >= 2 ? profile : null });
        if (!res?.found) { status.textContent = 'No hits found — beatbox a bit louder and closer to the mic.'; result.hidden = true; reuseBtn.hidden = false; return; }
        if (!bpm && res.bpm !== app.settings.bpm) app.set({ bpm: res.bpm });
        const b = app.view('beats').api;
        const keep = b.getPattern();
        b.setPattern({ ...keep, bars: res.bars, swing: 0, rows: ROW_PADS.map((pad, i) => ({ pad, steps: res.rows[i], mute: false })) });
        status.textContent = '';
        result.hidden = false;
        const c = res.counts;
        const parts = [[c.kick, 'kick'], [c.snare, 'snare'], [c.hat, 'hi-hat'], [c.clap, 'clap'], [c.rim, 'rim'], [c.shaker, 'shaker'], [c.bass, '808']].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n > 1 ? 's' : ''}`);
        resultText.replaceChildren(h('b', {}, `Your beat: ${res.bars} bar${res.bars > 1 ? 's' : ''} at ${res.bpm} BPM`), ` — ${parts.join(', ')}.${res.cut ? ` (Beats are up to 8 bars: ${res.cut} later hits were left out.)` : ''}`,
          taught() < 2 ? h('span', { class: 'muted' }, ' Wrong drums? Use “Teach my sounds” below.') : null);
        b.toggle();
        showPlay(true);
      } else {
        const res = await voiceToMelody(buffer, { bpm, origin, key: app.settings.key, scale: app.settings.scale });
        if (!res?.found) { status.textContent = 'No clear notes found — hum steady notes (“mmm”, “la”, “doo”) a little louder, with a short gap between notes.'; result.hidden = true; reuseBtn.hidden = false; return; }
        if (!bpm && res.bpm !== app.settings.bpm) app.set({ bpm: res.bpm });
        const k = app.view('keys').api;
        k.setMelody({ bars: res.bars, rows: res.rows });
        status.textContent = '';
        result.hidden = false;
        resultText.replaceChildren(h('b', {}, `Your melody: ${res.found} notes, ${res.bars} bar${res.bars > 1 ? 's' : ''} at ${res.bpm} BPM`), ` — in ${app.keyLabel()}, played on ${k.instName()}.`);
        k.playMelody();
        showPlay(true);
      }
    } catch (e) {
      status.textContent = `Something went wrong while listening: ${e.message}. Try again a little louder.`;
      reuseBtn.hidden = false;
    }
  }

  const fileIn = h('input', { type: 'file', accept: 'audio/*', hidden: true });
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0];
    fileIn.value = '';
    if (!f) return;
    try {
      const buffer = await audio().decodeAudioData(await f.arrayBuffer());
      last = { buffer, origin: null }; // no click: the tempo is found from the recording
      await convert();
    } catch { toast('Couldn’t read that file. Try a WAV, MP3 or phone voice memo (M4A).'); }
  });

  const recBtn = h('button', { class: 'btn ms-rec', type: 'button', onclick: () => (rec ? stop() : start()) }, L('record', 'Record'));
  const click = h('input', { type: 'checkbox', checked: true });
  const add808 = h('input', { type: 'checkbox', checked: true });
  const clickText = h('span', {});
  const status = h('p', { class: 'ms-vb-status', role: 'status' });
  const resultText = h('p', {});
  // one button: play the result / stop it
  let playing = false;
  const playBtn = h('button', { class: 'btn', type: 'button', title: 'Hear it again from the start / stop it' }, L('play', 'Play it'));
  function showPlay(on) { playing = on; setL(playBtn, on ? 'stop' : 'play', on ? 'Stop' : 'Play it'); playBtn.classList.toggle('primary', on); }
  playBtn.addEventListener('click', () => {
    if (playing) { stopPlayback(); return; }
    if (mode === 'beat') { const b = app.view('beats').api; if (b.playing()) b.toggle(); b.toggle(); } else app.view('keys').api.playMelody();
    showPlay(true);
  });
  const modeBtns = [['beat', 'drum', 'Beatbox → drums'], ['melody', 'piano', 'Hum / sing → melody']].map(([id, iconName, label]) => h('button', {
    type: 'button', class: `ms-chip${id === mode ? ' on' : ''}`,
    onclick: () => {
      if (rec) return;
      stopPlayback();
      mode = id;
      modeBtns.forEach((b, i) => b.classList.toggle('on', ['beat', 'melody'][i] === id));
      tips.replaceChildren(...TIPS[id].map((t) => h('li', {}, t)));
      add808Label.hidden = id !== 'beat';
      teach.hidden = id !== 'beat';
      result.hidden = true;
      status.textContent = last ? (id === 'beat' ? 'Press Record and beatbox — or use your last take as a beat:' : 'Press Record and hum — or use your last take as a melody:') : '';
      reuseBtn.hidden = !last;
      setL(openBtn, 'sliders', id === 'beat' ? 'Open in Beat maker' : 'Open in Keys');
    },
  }, ic(iconName), label));
  const TIPS = {
    beat: [
      ...SOUNDS.map(([, name, words]) => `${words} = ${name}`),
      'Start simple: boom – ts – ka – ts. Short sounds with a little gap work best.',
      'Your own words? Open “Teach my sounds” and record each sound once.',
      'Use headphones so the click doesn’t get into the mic',
    ],
    melody: ['Hum “mmm”, or sing “la”, “da” or “doo” — clear, steady notes work best', 'Say the same note twice? Make a tiny break (“la – la”) and it becomes two notes', 'Every note is pulled to the song key, so it always fits', 'Sing close to the mic in a quiet room; the melody uses the sound picked in Keys'],
  };
  const tips = h('ul', { class: 'ms-vb-tips' }, ...TIPS.beat.map((t) => h('li', {}, t)));
  const add808Label = h('label', { class: 'check', title: 'An 808 bass note under every kick, in the song key' }, add808, 'Add 808 bass under the kicks');
  const openBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { if (mode === 'beat') { app.go('beats'); return; } app.go('keys'); requestAnimationFrame(() => app.view('keys').api.parts.patPanel.scrollIntoView({ behavior: 'smooth', block: 'start' })); } }, L('sliders', 'Open in Beat maker'));
  const reuseBtn = h('button', { class: 'btn small', type: 'button', hidden: true, onclick: () => { reuseBtn.hidden = true; convert(); } }, L('wand', 'Use last take'));
  const result = h('div', { class: 'ms-vb-result', hidden: true },
    resultText,
    h('div', { class: 'form-actions' },
      openBtn,
      playBtn,
      h('button', { class: 'btn', type: 'button', onclick: () => { stopPlayback(); start(); } }, L('reset', 'Try again'))));

  // ---- Teach my sounds: say each sound 3–4 times; then every hit becomes the closest one
  const teachList = h('div', { class: 'ms-teach-list' });
  const teachStatus = h('span', { class: 'muted small', role: 'status' });
  let teaching = null;
  function drawTeach() {
    teachList.replaceChildren(...SOUNDS.map(([kind, name, words]) => {
      const n = profile[kind]?.length || 0;
      const busy = teaching === kind;
      return h('div', { class: `ms-teach${n ? ' done' : ''}` },
        h('b', {}, name), h('small', {}, words),
        h('button', { type: 'button', class: `btn small${busy ? ' ms-rec recording' : ''}`, disabled: Boolean(teaching && !busy), onclick: () => teachOne(kind, name) }, L(busy ? 'stop' : 'mic', busy ? 'Stop' : n ? 'Again' : 'Record')),
        n ? h('span', { class: 'ms-teach-ok' }, ic('check'), `${n}`) : null,
        n ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Forget ${name}`, title: 'Forget this sound', onclick: () => { delete profile[kind]; saveProfile(); drawTeach(); } }, ic('x')) : null);
    }));
  }
  let teachCap = null;
  let teachToken = null;
  async function teachOne(kind, name) {
    if (rec) return;
    if (teaching === kind && teachCap) {
      const cap = teachCap;
      teachCap = null;
      const buf = await cap.finish();
      teaching = null;
      const vecs = buf ? teachHits(buf) : [];
      if (vecs.length < 2) { teachStatus.textContent = `Didn’t hear “${name}” clearly — say it 3–4 times, a bit louder, with gaps.`; drawTeach(); return; }
      profile[kind] = vecs;
      saveProfile();
      teachStatus.textContent = `Learned your ${name} (${vecs.length} examples).${taught() < 3 ? ' Teach at least Kick, Snare and Hi-hat.' : ''}`;
      drawTeach();
      return;
    }
    if (teaching) return;
    stopPlayback();
    teaching = kind;
    drawTeach();
    const token = {};
    teachToken = token;
    teachCap = await capture();
    if (!teachCap) { teaching = null; drawTeach(); return; }
    teachStatus.textContent = `Say your ${name} sound 3–4 times with a short gap, then press Stop.`;
    setTimeout(() => { if (teachToken === token && teaching === kind && teachCap) teachOne(kind, name); }, 6000); // stops by itself after 6 s
  }
  const teach = h('details', { class: 'ms-vb-teach' },
    h('summary', {}, L('wand', 'Teach my sounds (any word you like)')),
    h('p', { class: 'hint' }, 'Record each sound you use 3–4 times. After that, the studio knows YOUR kick, snare, hi-hat… even if you use other words or a different voice. Teach at least 3 sounds. It’s kept in this browser.'),
    teachList,
    h('div', { class: 'form-actions' }, teachStatus,
      h('button', { type: 'button', class: 'btn small', onclick: () => { profile = {}; saveProfile(); drawTeach(); teachStatus.textContent = 'Forgot all taught sounds — back to the built-in words.'; } }, L('reset', 'Forget all'))));
  drawTeach();

  const mic = micPanel(app, { compact: true });
  const el = h('div', { class: 'ms-vb' },
    h('div', { class: 'panel' },
      h('h2', {}, L('mic', 'Voice → beat')),
      h('p', { class: 'muted' }, 'Make the sound with your mouth — the studio turns it into a real beat or melody you can edit, play with real drums and add to your song.'),
      h('div', { class: 'ms-chips' }, ...modeBtns),
      tips,
      h('div', { class: 'ms-transport' }, recBtn,
        h('label', { class: 'check', title: 'Hear a click at the song tempo (4 clicks to count you in). Turn off to find your own tempo from the recording.' }, click, clickText),
        add808Label,
        h('button', { class: 'btn small', type: 'button', onclick: () => fileIn.click(), title: 'Use a voice memo or any recording (the tempo is found automatically)' }, L('folder', 'Use a recording')),
        fileIn),
      status, reuseBtn,
      result,
      teach),
    h('details', { class: 'panel ms-micbox' }, h('summary', {}, L('mic', 'Microphone')), mic));
  // keep the click label showing the tempo
  const showTempo = () => { clickText.textContent = `Click at song tempo (${app.settings.bpm} BPM)`; };
  showTempo();
  app.onChange((p) => { if ('bpm' in p) showTempo(); });
  return {
    el,
    show() { mic.refresh(); },
    hide() { if (rec) stop({ discard: true }); if (teachCap) { teachCap.finish(); teachCap = null; teaching = null; drawTeach(); } stopPlayback(); },
    key(e) { if (e.key.toLowerCase() === 'r' && !e.repeat) { e.preventDefault(); if (rec) stop(); else start(); } },
  };
}
