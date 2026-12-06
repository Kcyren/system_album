// Voice → beat: beatbox into the mic ("boom" = kick, "ka"/"pf" = snare, "ts" = hi-hat)
// and it becomes a Beat maker pattern; hum or sing a tune and it becomes a Melody
// pattern in the song key. Optional click track so it lands exactly on the beat.
import { audio, liveMaster, recorderNode, voiceToBeat, voiceToMelody, CLICK_HZ } from './engine.js';
import { ROW_PADS } from './beats.js';
import { micPanel } from './app.js';
import { L, ic, setL } from './icons.js';

export function voiceBeatView(app) {
  const { h, toast } = app;
  let mode = 'beat';
  let rec = null;
  let last = null; // { buffer, origin }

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

  async function start() {
    if (rec) return;
    if (!(await app.mic.ensure())) return;
    mic.refresh();
    const ctx = audio();
    let node;
    try { node = await recorderNode(ctx); } catch { toast('This browser can’t record here. Try Chrome, Edge or Safari 15+.'); return; }
    const chunks = [];
    node.port.onmessage = (e) => chunks.push(e.data);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    app.mic.input.connect(node);
    node.connect(sink).connect(ctx.destination);
    const beat = 60 / app.settings.bpm;
    const t0 = ctx.currentTime + 0.15;
    rec = { node, sink, chunks, origin: click.checked ? t0 + 4 * beat : null, timer: 0, n: 0 };
    if (click.checked) {
      const schedule = () => {
        while (rec && t0 + rec.n * beat < ctx.currentTime + 0.2) { blip(ctx, t0 + rec.n * beat, rec.n % 4 === 0); rec.n += 1; }
      };
      schedule();
      rec.timer = setInterval(schedule, 40);
      status.textContent = 'Count-in: 1 · 2 · 3 · 4 — then go!';
      setTimeout(() => { if (rec) status.textContent = mode === 'beat' ? 'Recording… beatbox now (boom = kick, ka = snare, ts = hi-hat)' : 'Recording… hum or sing your tune'; }, 4 * beat * 1000);
    } else status.textContent = mode === 'beat' ? 'Recording… beatbox now (boom = kick, ka = snare, ts = hi-hat)' : 'Recording… hum or sing your tune';
    setL(recBtn, 'stop', 'Stop');
    recBtn.classList.add('recording');
  }

  async function stop({ discard = false } = {}) {
    const r = rec;
    if (!r) return;
    rec = null;
    clearInterval(r.timer);
    r.node.port.postMessage('stop');
    await new Promise((res) => setTimeout(res, 160));
    try { app.mic.input?.disconnect(r.node); } catch { /* gone */ }
    r.node.disconnect();
    setL(recBtn, 'record', 'Record');
    recBtn.classList.remove('recording');
    if (discard) { status.textContent = ''; return; }
    const ctx = audio();
    const total = r.chunks.reduce((n, c) => n + c.d.reduce((m, a) => m + a.length, 0), 0);
    if (total < ctx.sampleRate * 0.8) { status.textContent = 'Too short — record at least a bar.'; return; }
    const data = new Float32Array(total);
    let o = 0;
    for (const c of r.chunks) for (const a of c.d) { data.set(a, o); o += a.length; }
    const buffer = new AudioBuffer({ length: total, numberOfChannels: 1, sampleRate: ctx.sampleRate });
    buffer.copyToChannel(data, 0);
    // when beat 1 is in the recording: the click was heard late (output) and the voice arrives late (input)
    const comp = (ctx.outputLatency || ctx.baseLatency || 0) + app.mic.inputLatency() + app.settings.latencyMs / 1000;
    const origin = r.origin === null ? null : r.origin - r.chunks[0].t + comp;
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
    if (mode === 'beat') {
      const res = voiceToBeat(buffer, { bpm, origin, add808: add808.checked, clicked: origin !== null });
      if (!res?.found) { status.textContent = 'No hits found — beatbox a bit louder and closer to the mic.'; result.hidden = true; return; }
      if (!bpm && res.bpm !== app.settings.bpm) app.set({ bpm: res.bpm });
      const b = app.view('beats').api;
      const keep = b.getPattern();
      b.setPattern({ ...keep, bars: res.bars, swing: 0, rows: ROW_PADS.map((pad, i) => ({ pad, steps: res.rows[i], mute: false })) });
      status.textContent = '';
      result.hidden = false;
      resultText.replaceChildren(h('b', {}, `Your beat: ${res.bars} bar${res.bars > 1 ? 's' : ''} at ${res.bpm} BPM`), ` — ${res.counts.kick} kicks, ${res.counts.snare} snares, ${res.counts.hat} hi-hats.${res.cut ? ` (Beats are up to 8 bars: ${res.cut} later hits were left out.)` : ''}`);
      if (!b.playing()) b.toggle();
    } else {
      const res = await voiceToMelody(buffer, { bpm, origin, key: app.settings.key, scale: app.settings.scale });
      if (!res?.found) { status.textContent = 'No clear notes found — hum steady notes (“mmm” or “la”) a little louder.'; result.hidden = true; return; }
      if (!bpm && res.bpm !== app.settings.bpm) app.set({ bpm: res.bpm });
      const k = app.view('keys').api;
      k.setMelody({ bars: res.bars, rows: res.rows });
      status.textContent = '';
      result.hidden = false;
      resultText.replaceChildren(h('b', {}, `Your melody: ${res.found} notes, ${res.bars} bar${res.bars > 1 ? 's' : ''} at ${res.bpm} BPM`), ` — in ${app.keyLabel()}, played on ${k.instName()}.`);
      k.playMelody();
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
  const modeBtns = [['beat', 'drum', 'Beatbox → drums'], ['melody', 'piano', 'Hum / sing → melody']].map(([id, iconName, label]) => h('button', {
    type: 'button', class: `ms-chip${id === mode ? ' on' : ''}`,
    onclick: () => {
      mode = id;
      modeBtns.forEach((b, i) => b.classList.toggle('on', ['beat', 'melody'][i] === id));
      tips.replaceChildren(...TIPS[id].map((t) => h('li', {}, t)));
      add808Label.hidden = id !== 'beat';
      result.hidden = true;
      status.textContent = last ? (id === 'beat' ? 'Press Record and beatbox — or use your last take as a beat:' : 'Press Record and hum — or use your last take as a melody:') : '';
      reuseBtn.hidden = !last;
      setL(openBtn, 'sliders', id === 'beat' ? 'Open in Beat maker' : 'Open in Keys');
    },
  }, ic(iconName), label));
  const TIPS = {
    beat: ['“Boom” / “b” = kick drum', '“Ka”, “pf” or “psh” = snare', '“Ts” / “t” = hi-hat (a longer “tsss” = open hat)', 'Keep it simple for the first try: boom – ts – ka – ts', 'Use headphones so the click doesn’t get into the mic'],
    melody: ['Hum “mmm” or sing “la” / “da” — clear, steady notes work best', 'Every note is pulled to the song key, so it always fits', 'Short gaps between notes make separate notes', 'The melody is played by the sound picked in Keys (change it any time)'],
  };
  const tips = h('ul', { class: 'ms-vb-tips' }, ...TIPS.beat.map((t) => h('li', {}, t)));
  const add808Label = h('label', { class: 'check', title: 'An 808 bass note under every kick, in the song key' }, add808, 'Add 808 bass under the kicks');
  const openBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { if (mode === 'beat') { app.go('beats'); return; } app.go('keys'); requestAnimationFrame(() => app.view('keys').api.parts.patPanel.scrollIntoView({ behavior: 'smooth', block: 'start' })); } }, L('sliders', 'Open in Beat maker'));
  const reuseBtn = h('button', { class: 'btn small', type: 'button', hidden: true, onclick: () => { reuseBtn.hidden = true; convert(); } }, L('wand', 'Use last take'));
  const result = h('div', { class: 'ms-vb-result', hidden: true },
    resultText,
    h('div', { class: 'form-actions' },
      openBtn,
      h('button', { class: 'btn', type: 'button', title: 'Hear it again from the start', onclick: () => { if (mode === 'beat') { const b = app.view('beats').api; if (b.playing()) b.toggle(); b.toggle(); } else app.view('keys').api.playMelody(); } }, L('play', 'Play it')),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (app.peek('beats')?.api.playing()) app.peek('beats').api.toggle(); app.peek('keys')?.api.stopMelody(); start(); } }, L('reset', 'Try again'))));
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
      result),
    h('details', { class: 'panel ms-micbox' }, h('summary', {}, L('mic', 'Microphone')), mic));
  // keep the click label showing the tempo
  const showTempo = () => { clickText.textContent = `Click at song tempo (${app.settings.bpm} BPM)`; };
  showTempo();
  app.onChange((p) => { if ('bpm' in p) showTempo(); });
  return {
    el,
    show() { mic.refresh(); },
    hide() { if (rec) stop({ discard: true }); },
    key(e) { if (e.key.toLowerCase() === 'r' && !e.repeat) { e.preventDefault(); rec ? stop() : start(); } },
  };
}

