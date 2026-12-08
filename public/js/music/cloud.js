// Saves Music Studio songs online so they open on any device.
// - Every change autosaves a few seconds later (audio is uploaded once).
// - "My songs" lists every saved song; "Versions" restores an earlier save.
// The song is also kept in this browser, so it still works offline.
import { audio, bufferFromStore, encodeWav, load, offline } from './engine.js';
import { L, ic, setL } from './icons.js';

const newCloudId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => (b % 36).toString(36)).join('');
const when = (iso) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `today ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

export function cloudBar(app, { api, upload, features }) {
  const { h, toast } = app;
  const enabled = Boolean(features?.music);
  const maxBytes = (features?.maxUploadMb || 50) * 1024 * 1024 * 0.95;
  const titleIn = h('input', { class: 'ms-songtitle', maxlength: '120', placeholder: 'Name your song', 'aria-label': 'Song name' });
  const status = h('span', { class: 'ms-cloud-status', role: 'status' });
  let timer = 0;
  let saving = null;
  let again = false;
  let lastSaved = null;

  const meta = () => app.song.meta(); // { cloudId, cloudAudio, title } kept inside the project
  function show(kind, text) {
    status.className = `ms-cloud-status ${kind}`;
    status.replaceChildren(ic(kind === 'ok' ? 'check' : kind === 'busy' ? 'upload' : kind === 'warn' ? 'help' : 'x'), h('span', {}, text));
  }
  if (!enabled) show('warn', 'Saved on this device only');
  else show('ok', 'Ready');
  status.title = enabled ? 'Your song saves online automatically' : 'Online saving needs a one-time database update (supabase/migrations/008_music_projects.sql). Until then songs are kept in this browser only.';

  // shrink very long audio so it fits the upload limit (32 kHz still sounds great)
  async function fileFor(buf, id) {
    let wav = encodeWav(buf);
    if (wav.size > maxBytes) {
      const ctx = offline(buf.duration, 32000);
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.connect(ctx.destination);
      s.start();
      wav = encodeWav(await ctx.startRendering());
    }
    if (wav.size > maxBytes) throw new Error('One audio clip is too long to save online. Split it into shorter parts.');
    return new File([wav], `${id}.wav`, { type: 'audio/wav' });
  }

  async function saveNow({ checkpoint = false } = {}) {
    if (!enabled) return;
    if (saving) { again = true; return saving; }
    saving = (async () => {
      try {
        const m = meta();
        // don't fill 'My songs' with empty songs: wait until there is something in it
        if (!m.cloudId && !(m.tracks || []).some((t) => t.clips.length) && !titleIn.value.trim()) { show('ok', 'Starts saving when you add something'); return; }
        if (!m.cloudId) m.cloudId = newCloudId();
        m.cloudAudio ||= {};
        const ids = app.song.bufIds().filter((id) => !m.cloudAudio[id]);
        for (let i = 0; i < ids.length; i += 1) {
          show('busy', `Uploading audio ${i + 1} of ${ids.length}…`);
          const buf = app.song.getBuffer(ids[i]);
          if (!buf) continue;
          const ticket = await upload(await fileFor(buf, ids[i]), 'music');
          m.cloudAudio[ids[i]] = ticket.path;
        }
        show('busy', 'Saving…');
        const data = {
          v: 1,
          song: app.song.exportData(),
          settings: { key: app.settings.key, scale: app.settings.scale, bpm: app.settings.bpm },
          beat: app.view('beats').api.getPattern(),
          audio: Object.fromEntries(app.song.bufIds().filter((id) => m.cloudAudio[id]).map((id) => [id, m.cloudAudio[id]])),
        };
        await api(`/api/studio/music/projects/${m.cloudId}`, { method: 'PUT', body: { title: titleIn.value.trim() || 'Untitled song', data, checkpoint } });
        lastSaved = new Date();
        show('ok', `Saved online ${lastSaved.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`);
        app.song.persistLocal();
      } catch (e) {
        show('err', `Not saved online: ${e.message}`);
      } finally {
        saving = null;
        if (again) { again = false; schedule(1500); }
      }
    })();
    return saving;
  }
  function schedule(ms = 4000) {
    if (!enabled) return;
    clearTimeout(timer);
    show('busy', 'Unsaved changes…');
    timer = setTimeout(() => { timer = 0; saveNow(); }, ms);
  }
  app.changed = () => schedule();

  titleIn.addEventListener('input', () => { meta().title = titleIn.value; schedule(); });
  app.song.onOpen = () => { titleIn.value = meta().title || ''; };
  titleIn.value = meta().title || '';

  // ---- open a saved song (or one of its versions)
  // Fast path first: audio already open, or kept in this browser from before, needs no download.
  // Only what is missing is downloaded, several files at the same time.
  async function loadInto(data, audioUrls, { title, cloudId }) {
    app.song.stop();
    const map = new Map();
    const kept = new Set(); // already stored in this browser: no need to store again
    const ids = Object.keys(audioUrls || {});
    let done = 0;
    const tick = () => show('busy', `Loading audio ${done} of ${ids.length}…`);
    tick();
    const getOne = async (id) => {
      let buf = app.song.getBuffer(id);
      if (buf) kept.add(id);
      else {
        buf = bufferFromStore(await load(`buf:${id}`));
        if (buf) kept.add(id);
      }
      if (!buf) {
        const res = await fetch(audioUrls[id]);
        if (!res.ok) throw new Error('An audio file is missing.');
        buf = await audio().decodeAudioData(await res.arrayBuffer());
      }
      map.set(id, buf);
      done += 1;
      tick();
    };
    const queue = [...ids];
    const worker = async () => { while (queue.length) await getOne(queue.shift()); };
    await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
    const song = data.song || { tracks: [] };
    song.cloudId = cloudId;
    song.cloudAudio = { ...(data.audio || {}) };
    song.title = title;
    app.song.openProject(song, map, kept);
    if (data.settings) app.set(data.settings);
    if (data.beat) app.view('beats').api.setPattern(data.beat);
    titleIn.value = title || '';
    show('ok', 'Opened');
  }
  async function openSong(id) {
    show('busy', 'Opening…');
    try {
      // finish saving the song that is open now before it is replaced
      if (timer) { clearTimeout(timer); timer = 0; await saveNow(); } else if (saving) await saving;
      show('busy', 'Opening…');
      const p = await api(`/api/studio/music/projects/${id}`);
      await loadInto(p.data, p.audioUrls, { title: p.title, cloudId: p.id });
      toast(`Opened “${p.title}”`);
      app.go('song');
    } catch (e) { show('err', `Couldn’t open: ${e.message}`); }
  }

  // ---- dialogs
  function modal(title, body) {
    const close = () => wrap.remove();
    const wrap = h('div', { class: 'ms-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => { if (e.target === wrap) close(); } },
      h('div', { class: 'ms-modal-card' },
        h('div', { class: 'ms-modal-head' }, h('b', {}, title), h('button', { class: 'btn small', type: 'button', 'aria-label': 'Close', onclick: close }, L('x'))),
        body));
    document.body.append(wrap);
    return close;
  }
  async function mySongs() {
    if (!enabled) return toast('Online saving needs the database update 008 first (see supabase/migrations).');
    // show the list straight away; the open song keeps saving in the background
    if (timer) { clearTimeout(timer); timer = 0; saveNow(); }
    const list = h('ul', { class: 'ms-songlist' }, h('li', { class: 'muted' }, 'Loading…'));
    const close = modal('My songs', h('div', {}, list, h('p', { class: 'hint' }, 'Songs save online automatically, so they open on your phone, tablet or computer.')));
    try {
      const rows = await api('/api/studio/music/projects');
      list.replaceChildren(...(rows.length ? rows.map((r) => h('li', { class: r.id === meta().cloudId ? 'current' : '' },
        h('div', {}, h('b', {}, r.title), h('small', {}, `Edited ${when(r.updatedAt)}${r.id === meta().cloudId ? ' · open now' : ''}`)),
        h('div', { class: 'ms-songlist-actions' },
          r.id === meta().cloudId ? null : h('button', { class: 'btn small primary', type: 'button', onclick: () => { close(); openSong(r.id); } }, L('folder', 'Open')),
          h('button', {
            class: 'btn small danger', type: 'button', 'aria-label': `Delete ${r.title}`,
            onclick: async () => {
              if (!confirm(`Delete “${r.title}” for good? Its recordings are deleted too.`)) return;
              await api(`/api/studio/music/projects/${r.id}`, { method: 'DELETE' });
              if (r.id === meta().cloudId) { meta().cloudId = null; meta().cloudAudio = {}; }
              close();
              mySongs();
            },
          }, L('trash'))))) : [h('li', { class: 'muted' }, 'No songs saved yet. Make something — it saves by itself.')]));
    } catch (e) { list.replaceChildren(h('li', { class: 'muted' }, e.message)); }
  }
  async function versions() {
    if (!enabled) return toast('Online saving needs the database update 008 first.');
    await saveNow({ checkpoint: true });
    const m = meta();
    if (!m.cloudId) return toast('Save the song first.');
    const list = h('ul', { class: 'ms-songlist' }, h('li', { class: 'muted' }, 'Loading…'));
    const close = modal('Earlier versions', h('div', {}, list, h('p', { class: 'hint' }, 'A restore point is kept at least every 10 minutes while you work (the last 30). Restoring replaces what is open now — the current state is kept as a version first.')));
    try {
      const rows = await api(`/api/studio/music/projects/${m.cloudId}/versions`);
      list.replaceChildren(...rows.map((v, i) => h('li', {},
        h('div', {}, h('b', {}, i === 0 ? 'Latest save' : when(v.savedAt)), h('small', {}, v.title)),
        i === 0 ? null : h('button', {
          class: 'btn small', type: 'button',
          onclick: async () => {
            close();
            try {
              const ver = await api(`/api/studio/music/projects/${m.cloudId}/versions/${v.id}`);
              await loadInto(ver.data, ver.audioUrls, { title: ver.title, cloudId: m.cloudId });
              toast(`Back to the version from ${when(v.savedAt)}.`);
              schedule(500);
            } catch (e) { toast(`Couldn’t restore: ${e.message}`); }
          },
        }, L('reset', 'Restore')))));
    } catch (e) { list.replaceChildren(h('li', { class: 'muted' }, e.message)); }
  }
  async function newSong() {
    await saveNow();
    app.song.openProject({ tracks: [], title: '', cloudId: null, cloudAudio: {} }, new Map());
    titleIn.value = '';
    titleIn.focus();
    show(enabled ? 'ok' : 'warn', enabled ? 'New song' : 'Saved on this device only');
  }

  const saveBtn = h('button', { class: 'btn small', type: 'button', title: 'Save online now', onclick: () => saveNow({ checkpoint: true }) }, L('upload', 'Save'));
  addEventListener('beforeunload', () => { if (timer) saveNow(); });
  const el = h('div', { class: 'ms-cloud' },
    ic('music'), titleIn, status,
    h('span', { class: 'ms-cloud-actions' },
      saveBtn,
      h('button', { class: 'btn small', type: 'button', onclick: mySongs }, L('folder', 'My songs')),
      h('button', { class: 'btn small', type: 'button', onclick: versions, title: 'Go back to an earlier version' }, L('reset', 'Versions')),
      h('button', { class: 'btn small', type: 'button', onclick: newSong }, L('plus', 'New song'))));
  return { el, saveNow, openSong, leave: () => { if (timer) { clearTimeout(timer); timer = 0; saveNow(); } } };
}
