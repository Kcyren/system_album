// Ideas inbox: quick voice memos (a melody, a line, a flow) kept on this device.
// Record one any time, name it, play it back, and drop it into any song later
// (button, or drag it onto the timeline).
import { audio, liveMaster, recorderNode, cleanVoice, store, load, bufferToStore, bufferFromStore } from './engine.js';
import { L, ic } from './icons.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function ideasPanel(app, { addToSong }) {
  const { h, toast } = app;
  let list = []; // { id, name, at, dur }
  const cache = new Map(); // id → AudioBuffer
  let rec = null;
  let playing = null; // { id, src }

  const recBtn = h('button', { class: 'btn small ms-rec', type: 'button', title: 'Record a quick idea (nothing else plays)' }, L('record', 'Record an idea'));
  const timer = h('span', { class: 'muted small', role: 'status' });
  const ul = h('ul', { class: 'idea-list' });

  async function loadList() {
    list = (await load('ideas')) || [];
    show();
  }
  const saveList = () => store('ideas', list);
  async function bufOf(id) {
    if (!cache.has(id)) { const b = bufferFromStore(await load(`idea:${id}`)); if (b) cache.set(id, b); }
    return cache.get(id) || null;
  }

  async function startRec() {
    if (rec) return stopRec();
    if (!(await app.mic.ensure())) return;
    const ctx = audio();
    let node;
    try { node = await recorderNode(ctx); } catch { toast('This browser can’t record here. Try Chrome, Edge or Safari 15+.'); return; }
    const chunks = [];
    node.port.onmessage = (e) => chunks.push(e.data);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    app.mic.input.connect(node);
    node.connect(sink).connect(ctx.destination);
    rec = { node, chunks, t0: performance.now(), tick: setInterval(() => { timer.textContent = `Recording… ${fmt((performance.now() - rec.t0) / 1000)}`; }, 250) };
    recBtn.replaceChildren(...L('stop', 'Stop'));
    recBtn.classList.add('recording');
  }
  async function stopRec() {
    const r = rec;
    if (!r) return;
    rec = null;
    clearInterval(r.tick);
    r.node.port.postMessage('stop');
    await new Promise((res) => setTimeout(res, 150));
    try { app.mic.input?.disconnect(r.node); } catch { /* gone */ }
    r.node.disconnect();
    recBtn.replaceChildren(...L('record', 'Record an idea'));
    recBtn.classList.remove('recording');
    timer.textContent = '';
    const total = r.chunks.reduce((n, ch) => n + ch.d.reduce((m, a) => m + a.length, 0), 0);
    const sr = audio().sampleRate;
    if (total < sr * 0.5) { toast('Too short — hold the idea a little longer.'); return; }
    const data = new Float32Array(total);
    let o = 0;
    for (const ch of r.chunks) for (const a of ch.d) { data.set(a, o); o += a.length; }
    const buf = new AudioBuffer({ length: total, numberOfChannels: 1, sampleRate: sr });
    buf.copyToChannel(data, 0);
    cleanVoice(buf);
    const id = `i${Date.now().toString(36)}`;
    cache.set(id, buf);
    await store(`idea:${id}`, bufferToStore(buf));
    list.unshift({ id, name: `Idea ${list.length + 1}`, at: Date.now(), dur: buf.duration });
    await saveList();
    show();
    toast('Idea saved on this device. Rename it, play it, or put it in your song.');
  }

  function stopPlay() {
    if (!playing) return;
    try { playing.src.stop(); } catch { /* done */ }
    playing = null;
    show();
  }
  async function play(it) {
    const was = playing?.id;
    stopPlay();
    if (was === it.id) return;
    const b = await bufOf(it.id);
    if (!b) return toast('That idea’s audio is missing.');
    const src = audio().createBufferSource();
    src.buffer = b;
    src.connect(liveMaster());
    src.onended = () => { if (playing?.src === src) { playing = null; show(); } };
    src.start();
    playing = { id: it.id, src };
    show();
  }
  async function remove(it) {
    if (!confirm(`Delete “${it.name}”?`)) return;
    if (playing?.id === it.id) stopPlay();
    list = list.filter((x) => x !== it);
    cache.delete(it.id);
    await store(`idea:${it.id}`, undefined);
    await saveList();
    show();
  }
  async function use(it) {
    const b = await bufOf(it.id);
    if (!b) return toast('That idea’s audio is missing.');
    addToSong(b, it.name);
  }

  function show() {
    ul.replaceChildren(...(list.length ? list.map((it) => {
      const name = h('input', { class: 'ms-inline', value: it.name, maxlength: '40', 'aria-label': 'Idea name' });
      name.addEventListener('change', () => { it.name = name.value.trim() || it.name; saveList(); });
      const li = h('li', { class: `idea${playing?.id === it.id ? ' playing' : ''}`, draggable: 'true', title: 'Drag onto the timeline to put it there' },
        h('button', { class: 'icon-btn idea-play', type: 'button', 'aria-label': playing?.id === it.id ? 'Stop' : 'Play', onclick: () => play(it) }, ic(playing?.id === it.id ? 'stop' : 'play')),
        name,
        h('small', { class: 'muted' }, `${fmt(it.dur)} · ${new Date(it.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`),
        h('button', { class: 'btn small', type: 'button', title: 'Put it in the song at the playhead, on a new voice track', onclick: () => use(it) }, L('plus', 'Use in song')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Delete ${it.name}`, onclick: () => remove(it) }, ic('trash')));
      li.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-sa-idea', it.id); e.dataTransfer.effectAllowed = 'copy'; });
      return li;
    }) : [h('li', { class: 'muted small' }, 'No ideas yet. Hum a melody or say a line the moment it comes to you.')]));
  }

  recBtn.addEventListener('click', startRec);
  const el = h('details', { class: 'panel ms-ideas' },
    h('summary', {}, L('mic', 'Ideas inbox (voice memos)')),
    h('div', { class: 'ms-lyr-tools' }, recBtn, timer),
    ul,
    h('p', { class: 'hint' }, 'Ideas are kept in this browser on this device (not online). Drag one onto the timeline, or press “Use in song” to put it at the playhead.'));
  el.addEventListener('toggle', () => { if (el.open) loadList(); });
  loadList();
  return {
    el,
    async byId(id) { const it = list.find((x) => x.id === id); return it ? { name: it.name, buffer: await bufOf(id) } : null; },
    stop() { stopPlay(); if (rec) stopRec(); },
  };
}
