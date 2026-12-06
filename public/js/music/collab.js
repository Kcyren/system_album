// Live collaboration ("Jam"): two people signed in to this studio edit the same
// song at the same time. Uses Supabase Realtime:
//   presence  → who is here, which tab they are on, where their playhead is
//   broadcast → mouse cursors on the timeline, and every change to the song
// New recordings are uploaded first (the normal online save), so the other
// person downloads only audio they don't have yet. Last change wins.
import { audio } from './engine.js';
import { L, ic } from './icons.js';

const COLORS = ['#ff9f43', '#2fd3c2', '#ff6bd6', '#ffd36b', '#7ee0a1', '#b07cff'];
const colorOf = (s) => COLORS[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

let libPromise = null;
function loadSupabase() {
  if (window.supabase?.createClient) return Promise.resolve(window.supabase);
  if (!libPromise) {
    libPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/supabase/supabase.js';
      s.onload = () => (window.supabase?.createClient ? resolve(window.supabase) : reject(new Error('Realtime library did not load')));
      s.onerror = () => { libPromise = null; reject(new Error('Could not load the realtime library')); };
      document.head.append(s);
    });
  }
  return libPromise;
}
// gzip + base64 so a whole song fits in one realtime message
async function pack(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  if (!window.CompressionStream) return { raw: obj };
  const gz = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let bin = '';
  for (let i = 0; i < gz.length; i += 0x8000) bin += String.fromCharCode(...gz.subarray(i, i + 0x8000));
  return { gz: btoa(bin) };
}
async function unpack(p) {
  if (p.raw) return p.raw;
  const bin = atob(p.gz);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  return JSON.parse(text);
}

export function collab(app, { cloud }) {
  const { h, toast } = app;
  const myId = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  let s = null; // { client, channel, songId, me, color }
  let applying = false;
  // edit counter (a Lamport clock, so different computer clocks don't matter): newer wins,
  // and when two edits cross, both sides keep the one from the larger id
  let lastRev = 0;
  const newer = (p) => p.rev > lastRev || (p.rev === lastRev && String(p.from) > myId);
  let pending = null; // a change that arrived while you were recording: { data, urls }
  let peers = new Map(); // id → { name, color, tab, at, cursor }
  const announced = new Set();

  // ---- UI: a Jam button in the cloud bar, faces of who is here, cursors on the timeline
  const faces = h('span', { class: 'jam-faces' });
  const jamBtn = h('button', { class: 'btn small jam-btn', type: 'button', title: 'Make this song together, live: share the link with someone who can sign in to this studio' }, ic('headphones'), h('span', {}, 'Jam live'));
  const bar = h('span', { class: 'jam' }, jamBtn, faces);
  const layer = h('div', { class: 'jam-layer', 'aria-hidden': 'true' });

  jamBtn.addEventListener('click', async () => {
    if (s) { openMenu(); return; }
    await start();
  });

  function openMenu() {
    const link = `${location.origin}/studio#music/jam/${s.songId}`;
    const box = h('div', { class: 'jam-menu', role: 'dialog', 'aria-label': 'Jam live' },
      h('b', {}, 'Jamming live on this song'),
      h('p', { class: 'hint' }, 'Send this link to the person you make music with. They open it, sign in to the studio, and you both see each other’s cursor and every change straight away.'),
      h('div', { class: 'jam-link' }, h('input', { readonly: true, value: link, 'aria-label': 'Invite link', onclick: (e) => e.target.select() }),
        h('button', { class: 'btn small primary', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(link); toast('Invite link copied.'); } catch { toast('Copy the link from the box.'); } } }, L('copy', 'Copy'))),
      h('p', { class: 'hint' }, 'Only people who can sign in to this Creator Studio can join (add their username to CREATOR_EMAILS). If you both change the same thing at once, the last change wins — Undo still works.'),
      h('div', { class: 'form-actions' }, h('button', { class: 'btn small danger', type: 'button', onclick: () => { close(); stop(); } }, L('x', 'Leave the jam')), h('button', { class: 'btn small', type: 'button', onclick: () => close() }, 'Close')));
    const wrap = h('div', { class: 'ms-modal', onclick: (e) => { if (e.target === wrap) close(); } }, h('div', { class: 'ms-modal-card' }, box));
    const close = () => wrap.remove();
    document.body.append(wrap);
  }

  async function start(songId = null) {
    if (!app.features?.music) { toast('Live jams need online saving (database update 008).'); return; }
    if (!songId) {
      await cloud.saveNow();
      songId = app.song.meta().cloudId;
      if (!songId) { toast('Add something to your song first — then you can jam on it.'); return; }
    }
    jamBtn.disabled = true;
    try {
      const cfg = await app.api(`/api/studio/music/projects/${songId}/jam`);
      const lib = await loadSupabase();
      const client = lib.createClient(cfg.url, cfg.key, { auth: { persistSession: false, autoRefreshToken: false } });
      const channel = client.channel(cfg.room, { config: { presence: { key: myId }, broadcast: { self: false } } });
      s = { client, channel, songId, me: String(cfg.me || 'Me'), color: colorOf(cfg.me || myId), since: Date.now() };
      channel
        .on('presence', { event: 'sync' }, () => { readPresence(); })
        .on('presence', { event: 'join' }, ({ newPresences }) => {
          for (const p of newPresences || []) {
            if (p.id === myId || announced.has(p.id)) continue;
            announced.add(p.id);
            if (p.since > s.since) { toast(`${String(p.name || 'Someone').slice(0, 40)} joined the jam.`); setTimeout(() => { sendSong(true); sendHead(true); }, 600); } // they are new: give them the latest song
          }
        })
        .on('presence', { event: 'leave' }, ({ currentPresences, leftPresences }) => {
          if (currentPresences?.length) return; // only an update (they switched tab), not leaving
          for (const p of leftPresences || []) if (p.id !== myId) { announced.delete(p.id); toast(`${p.name} left the jam.`); }
        })
        .on('broadcast', { event: 'cursor' }, ({ payload }) => { const p = peers.get(payload.id); if (p) { p.cursor = payload; p.seen = performance.now(); } })
        .on('broadcast', { event: 'head' }, ({ payload }) => { const p = peers.get(payload.id); if (p && Number.isFinite(payload.at)) { p.at = payload.at; p.playing = Boolean(payload.playing); } })
        .on('broadcast', { event: 'song' }, ({ payload }) => receive(payload))
        .on('broadcast', { event: 'saved' }, ({ payload }) => receiveSaved(payload));
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('timed out')), 12000);
        channel.subscribe((status) => {
          if (status === 'SUBSCRIBED') { clearTimeout(t); resolve(); }
          else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(t); reject(new Error(status.toLowerCase().replace('_', ' '))); }
        });
      });
      await track();
      bar.classList.add('on');
      jamBtn.lastChild.textContent = 'Live';
      jamBtn.classList.add('primary');
      hookChanges();
      raf = requestAnimationFrame(drawLayer);
      toast('You are live. Press “Live” to copy the invite link.');
      if (!location.hash.includes('/jam/')) openMenu();
    } catch (e) {
      toast(`Couldn’t start the jam: ${e.message}`);
      try { s?.client.removeAllChannels(); } catch { /* ignore */ }
      s = null;
    } finally { jamBtn.disabled = false; }
  }
  function stop() {
    if (!s) return;
    const { client, channel } = s;
    s = null;
    Promise.resolve().then(() => channel.untrack()).catch(() => {}).then(() => client.removeAllChannels()).catch(() => {});
    peers = new Map();
    announced.clear();
    pending = null;
    cancelAnimationFrame(raf);
    layer.replaceChildren();
    marks.clear();
    layer.remove();
    faces.replaceChildren();
    bar.classList.remove('on');
    jamBtn.lastChild.textContent = 'Jam live';
    jamBtn.classList.remove('primary');
    if (location.hash.includes('/jam/')) history.replaceState(null, '', '#music');
  }

  // ---- presence (who is here, which tab, where their playhead is)
  let lastTrack = 0;
  let tab = 'song';
  // presence changes only when you switch tab (every change makes Supabase send leave + join)
  async function track() {
    if (!s) return;
    try { await s.channel.track({ id: myId, name: s.me, since: s.since, tab }); } catch { /* reconnecting */ }
  }
  // your playhead goes out as a light broadcast, a few times a second while you play
  function sendHead(force = false) {
    if (!s || !peers.size) return;
    const now = performance.now();
    if (!force && now - lastTrack < 250) return;
    lastTrack = now;
    s.channel.send({ type: 'broadcast', event: 'head', payload: { id: myId, at: app.song.position(), playing: app.song.isPlaying() } });
  }
  function readPresence() {
    const state = s.channel.presenceState();
    const next = new Map();
    for (const list of Object.values(state)) for (const p of list) if (p.id && p.id !== myId) {
      const name = String(p.name || 'Guest').slice(0, 40);
      next.set(p.id, { ...(peers.get(p.id) || {}), ...p, name, color: colorOf(name) }); // colour picked here, never taken from the message
    }
    peers = next;
    faces.replaceChildren(
      h('span', { class: 'jam-face me', style: `--fc:${s.color}`, title: `${s.me} (you)` }, s.me.slice(0, 1).toUpperCase()),
      ...[...peers.values()].map((p) => h('span', { class: 'jam-face', style: `--fc:${p.color}`, title: `${p.name}${p.tab ? ` · ${p.tab} tab` : ''}${p.playing ? ' · playing' : ''}` }, p.name.slice(0, 1).toUpperCase())),
      peers.size ? null : h('small', { class: 'muted' }, 'waiting for someone to join…'));
  }
  app.onTab = (id) => { tab = id; track(); };
  app.song.onTick(() => sendHead());

  // ---- cursors: where everyone's mouse is on the timeline
  let lastCursor = 0;
  const tl = () => app.song.layout().tl;
  const onMove = (e) => {
    if (!s || !peers.size) return;
    const el = tl();
    if (!el?.isConnected || !el.contains(e.target)) return;
    const now = performance.now();
    if (now - lastCursor < 60) return;
    lastCursor = now;
    const lane = e.target.closest?.('[data-lane]') || e.target.closest?.('.ms-clip')?.parentElement;
    const { head, pps } = app.song.layout();
    const grid = el.querySelector('.ms-grid');
    if (!grid) return;
    const gr = grid.getBoundingClientRect();
    const t = Math.max(0, (e.clientX - gr.left - head) / pps);
    s.channel.send({ type: 'broadcast', event: 'cursor', payload: { id: myId, t, track: lane?.dataset?.lane || null, dy: lane ? (e.clientY - lane.getBoundingClientRect().top) : (e.clientY - gr.top) } });
  };
  document.addEventListener('pointermove', onMove, { passive: true });
  let raf = 0;
  function drawLayer() {
    if (!s) return;
    raf = requestAnimationFrame(drawLayer);
    const el = tl();
    if (!el?.isConnected) return;
    if (layer.parentElement !== el) el.append(layer);
    const { head, pps } = app.song.layout();
    const grid = el.querySelector('.ms-grid');
    if (!grid) return;
    const er = el.getBoundingClientRect();
    const gr = grid.getBoundingClientRect();
    const x0 = gr.left - er.left + el.scrollLeft + head;
    for (const [id, n] of marks) if (!peers.has(id)) { n.ph.remove(); n.cur.remove(); marks.delete(id); }
    for (const [id, p] of peers) {
      let n = marks.get(id);
      if (!n) {
        n = {
          ph: h('i', { class: 'jam-playhead' }),
          cur: h('span', { class: 'jam-cursor', html: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1 1l5 14 2-6 6-2z" fill="currentColor" stroke="#000" stroke-width="1"/></svg>' }, h('b', {})),
        };
        marks.set(id, n);
        layer.append(n.ph, n.cur);
      }
      n.ph.style.setProperty('--fc', p.color);
      n.cur.style.setProperty('--fc', p.color);
      n.cur.lastChild.textContent = p.name;
      // their playhead (only while they are on the song timeline)
      const at = Number(p.at);
      n.ph.hidden = !(p.tab === 'song' && Number.isFinite(at));
      if (!n.ph.hidden) { n.ph.style.left = `${x0 + at * pps}px`; n.ph.style.height = `${grid.offsetHeight}px`; }
      // their mouse
      const c = p.cursor;
      n.cur.hidden = !c || performance.now() - (p.seen || 0) > 8000 || !Number.isFinite(c.t) || !Number.isFinite(c.dy);
      if (n.cur.hidden) continue;
      const lane = typeof c.track === 'string' ? el.querySelector(`[data-lane="${CSS.escape(c.track)}"]`) : null;
      const y0 = (lane || grid).getBoundingClientRect().top - er.top + el.scrollTop;
      n.cur.style.left = `${x0 + c.t * pps}px`;
      n.cur.style.top = `${y0 + c.dy}px`;
    }
  }
  const marks = new Map(); // peer id → { ph, cur } elements on the timeline

  // ---- sending your changes
  let sendTimer = 0;
  function hookChanges() {
    if (hookChanges.done) return;
    hookChanges.done = true;
    const orig = app.changed;
    app.changed = () => { orig?.(); if (s && !applying) { clearTimeout(sendTimer); sendTimer = setTimeout(() => sendSong(), 350); } };
  }
  async function sendSong(force = false) {
    if (!s || (!peers.size && !force)) return;
    const m = app.song.meta();
    // new recordings must be online before the other person can hear them
    if (app.song.bufIds().some((id) => !m.cloudAudio?.[id])) await cloud.saveNow();
    if (!s) return;
    lastRev += 1;
    const rev = lastRev;
    const data = {
      song: app.song.exportData(),
      audio: { ...(m.cloudAudio || {}) },
      title: m.title || '',
      settings: { key: app.settings.key, scale: app.settings.scale, bpm: app.settings.bpm },
      beat: app.view('beats').api.getPattern(),
    };
    const body = await pack(data);
    const size = (body.gz || JSON.stringify(body.raw)).length;
    if (size > 200000) {
      // too big for one message: save online and tell the others to load it
      await cloud.saveNow();
      s?.channel.send({ type: 'broadcast', event: 'saved', payload: { from: myId, rev } });
      return;
    }
    s.channel.send({ type: 'broadcast', event: 'song', payload: { from: myId, rev, ...body } });
  }

  // ---- receiving theirs
  async function receive(payload) {
    if (!s || payload.from === myId || !Number.isFinite(payload.rev) || !newer(payload)) return;
    lastRev = payload.rev;
    let data;
    try { data = await unpack(payload); } catch { return; }
    await apply(data);
  }
  async function receiveSaved(payload) {
    if (!s || payload.from === myId || !Number.isFinite(payload.rev) || !newer(payload)) return;
    lastRev = payload.rev;
    try {
      const p = await app.api(`/api/studio/music/projects/${s.songId}`);
      await apply({ song: p.data.song, audio: p.data.audio, title: p.title, settings: p.data.settings, beat: p.data.beat }, p.audioUrls);
    } catch { /* next change will bring it */ }
  }
  // a change that came in while you were recording is put in when you stop
  const pendTimer = setInterval(() => { if (pending && s && !app.song.isRecording()) { const p = pending; pending = null; apply(p.data, p.urls); } }, 800);

  async function apply(data, urls = null) {
    const song = data.song || { tracks: [] };
    // download audio we don't have yet
    const need = [...new Set((song.tracks || []).flatMap((t) => (t.clips || []).filter((c) => !c.notes).map((c) => c.bufId)))].filter((id) => !app.song.knownBuf(id));
    const map = new Map();
    if (need.length) {
      if (!urls) { try { urls = (await app.api(`/api/studio/music/projects/${s.songId}`)).audioUrls || {}; } catch { urls = {}; } }
      for (const id of need) {
        if (!urls[id]) continue;
        try { const res = await fetch(urls[id]); map.set(id, await audio().decodeAudioData(await res.arrayBuffer())); } catch { /* missing: skipped */ }
      }
    }
    if (!s) return;
    if (app.song.isRecording()) { pending = { data, urls }; return; } // never change the song under a recording
    applying = true;
    try {
      app.song.applyRemote({ ...song, title: data.title, cloudAudio: data.audio || {} }, map);
      if (data.settings) {
        const st = app.settings;
        const { key, scale, bpm } = data.settings;
        if (st.key !== key || st.scale !== scale || st.bpm !== bpm) app.set({ key, scale, bpm });
      }
      if (data.beat) {
        const b = app.view('beats').api;
        if (JSON.stringify(b.getPattern()) !== JSON.stringify(data.beat)) b.setPattern(data.beat);
      }
    } finally { applying = false; }
  }

  // open an invite link: /studio#music/jam/<song id>
  async function fromLink() {
    let m = location.hash.match(/#music\/jam\/([a-z0-9-]{8,40})/i);
    if (!m) {
      // the studio shortens the address while it opens: it kept the id for us
      let id = null;
      try { id = sessionStorage.getItem('sa_jam'); sessionStorage.removeItem('sa_jam'); } catch { /* ignore */ }
      if (!id || !/^[a-z0-9-]{8,40}$/i.test(id)) return;
      m = [null, id];
    }
    if (s?.songId === m[1]) return;
    if (s) stop();
    if (app.song.meta().cloudId !== m[1]) await cloud.openSong(m[1]);
    if (app.song.meta().cloudId === m[1]) start(m[1]);
  }
  setTimeout(fromLink, 300);
  addEventListener('hashchange', fromLink);

  return {
    el: bar,
    stop,
    active: () => Boolean(s),
    destroy() {
      stop();
      clearTimeout(sendTimer);
      clearInterval(pendTimer);
      document.removeEventListener('pointermove', onMove);
      removeEventListener('hashchange', fromLink);
    },
  };
}
