// "Find a beat": search YouTube / BeatStars for "type beats" (made by producers for artists to use),
// preview a video right here with YouTube's official player, then import the file you download
// from the producer's free-download link. Nothing is ripped from YouTube.
import { L } from './icons.js';
import { store, load } from './engine.js';

// the video id from any YouTube link (watch?v=, youtu.be/, shorts/, embed/, live/)
export function ytId(text) {
  const s = String(text || '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(u.hostname)) return null;
    if (u.hostname.endsWith('youtu.be')) return u.pathname.slice(1, 12) || null;
    const v = u.searchParams.get('v');
    if (v) return v.slice(0, 11);
    const m = u.pathname.match(/\/(shorts|embed|live)\/([\w-]{11})/);
    return m ? m[2] : null;
  } catch { return null; }
}

export function findBeatPanel(app, { onImport, importFile }) {
  const { h, toast } = app;

  // ---- My beats: beats you downloaded, kept privately in THIS browser (never uploaded or shared),
  // so they're one click away next time — listen, or drop one into the song (key + tempo found)
  const shelf = h('ul', { class: 'fb-shelf' });
  const pickIn = h('input', { type: 'file', accept: 'audio/*', multiple: true, hidden: true });
  let listening = null; // { audio, url, btn }
  const stopListen = () => { if (listening) { listening.audio.pause(); URL.revokeObjectURL(listening.url); listening.btn.replaceChildren(...L('play', 'Listen')); listening = null; } };
  const list = async () => (await load('mybeats')) || [];
  async function drawShelf() {
    const items = await list();
    if (!items.length) { shelf.replaceChildren(h('li', { class: 'muted' }, 'No beats saved yet. Add the beats you downloaded (MP3 / WAV) — they stay on this computer only.')); return; }
    shelf.replaceChildren(...items.map((it) => {
      const listenBtn = h('button', { class: 'btn small', type: 'button' }, L('play', 'Listen'));
      listenBtn.addEventListener('click', async () => {
        const mine = listening?.btn === listenBtn;
        stopListen();
        if (mine) return;
        const blob = await load(`mybeat:${it.id}`);
        if (!blob) { toast('That beat is missing from this browser. Add it again.'); return; }
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.addEventListener('ended', stopListen);
        app.song?.stop?.();
        audio.play().catch(() => {});
        listening = { audio, url, btn: listenBtn };
        listenBtn.replaceChildren(...L('stop', 'Stop'));
      });
      return h('li', {},
        h('span', { class: 'fb-shelf-name' }, h('b', {}, it.name), h('small', { class: 'muted' }, `${(it.size / 1048576).toFixed(1)} MB${it.producer ? ` · prod. ${it.producer}` : ''}`)),
        listenBtn,
        h('button', { class: 'btn small primary', type: 'button', onclick: async () => {
          stopListen();
          const blob = await load(`mybeat:${it.id}`);
          if (!blob) { toast('That beat is missing from this browser. Add it again.'); return; }
          await importFile(new File([blob], it.file || `${it.name}.mp3`, { type: blob.type || 'audio/mpeg' }));
        } }, L('plus', 'Use in song')),
        h('button', { class: 'btn small danger', type: 'button', 'aria-label': `Remove ${it.name}`, onclick: async () => {
          if (!confirm(`Remove “${it.name}” from My beats? (The file in your Downloads stays.)`)) return;
          stopListen();
          await store(`mybeat:${it.id}`, undefined);
          await store('mybeats', (await list()).filter((x) => x.id !== it.id));
          drawShelf();
        } }, L('trash')));
    }));
  }
  pickIn.addEventListener('change', async () => {
    const files = [...pickIn.files];
    pickIn.value = '';
    const items = await list();
    for (const f of files) {
      const id = Math.random().toString(36).slice(2, 12);
      // tidy the producer's file name: "19-FREE-Restless--Hard-Juice-WRLD..." → "19 FREE Restless Hard Juice WRLD..."
      const name = f.name.replace(/.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/s+/g, ' ').trim().slice(0, 80);
      if (!(await store(`mybeat:${id}`, f))) { toast('This browser has no room left to keep that beat.'); continue; }
      items.push({ id, name, file: f.name, size: f.size, producer: app.settings.lastProducer || '', added: Date.now() });
    }
    await store('mybeats', items);
    drawShelf();
    if (files.length) toast(`${files.length} beat${files.length > 1 ? 's' : ''} added to My beats (kept on this computer only).`);
  });
  drawShelf();
  const shelfBox = h('div', { class: 'fb-mybeats' },
    h('div', { class: 'fb-row' }, h('b', {}, L('folder', 'My beats')), h('small', { class: 'muted' }, 'Private: kept in this browser on this computer, never uploaded.'),
      h('button', { class: 'btn small primary', type: 'button', onclick: () => pickIn.click() }, L('plus', 'Add beats from my computer'))),
    shelf, pickIn);
  const q = h('input', { type: 'search', class: 'fb-q', value: 'Juice WRLD type beat', 'aria-label': 'Search for a beat', placeholder: 'e.g. Juice WRLD type beat, sad guitar' });
  const free = h('input', { type: 'checkbox', checked: true });
  const query = () => `${q.value.trim() || 'type beat'}${free.checked ? ' free download' : ''}`;
  const open = (url) => window.open(url, '_blank', 'noopener');
  const link = h('input', { type: 'url', class: 'fb-link', 'aria-label': 'YouTube link', placeholder: 'Paste a YouTube link here to play it in the studio' });
  const player = h('div', { class: 'fb-player', hidden: true });
  let current = '';
  function show(id) {
    current = id;
    player.hidden = false;
    // YouTube's official player (privacy mode); it plays here, nothing is downloaded
    player.replaceChildren(
      h('iframe', { src: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`, title: 'YouTube video', allow: 'encrypted-media; picture-in-picture; fullscreen', referrerpolicy: 'strict-origin-when-cross-origin', loading: 'lazy' }),
      h('div', { class: 'fb-under' },
        h('button', { class: 'btn small primary', type: 'button', onclick: () => open(`https://www.youtube.com/watch?v=${current}`) }, L('send', 'Open on YouTube → find the download link')),
        h('button', { class: 'btn small', type: 'button', onclick: () => { player.hidden = true; player.replaceChildren(); current = ''; } }, L('x', 'Close video'))),
    );
  }
  const play = () => {
    const id = ytId(link.value);
    if (!id) { toast('That doesn’t look like a YouTube link. Copy it from the address bar or Share › Copy link.'); return; }
    show(id);
  };
  link.addEventListener('keydown', (e) => { if (e.key === 'Enter') play(); });
  link.addEventListener('paste', () => setTimeout(() => { if (ytId(link.value)) play(); }, 0));
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(`https://www.youtube.com/results?search_query=${encodeURIComponent(query())}`); });

  const producer = h('input', { type: 'text', class: 'fb-prod', placeholder: 'Producer name', 'aria-label': 'Producer name for the credit', value: app.settings.lastProducer || '' });
  const credit = () => `(prod. ${producer.value.trim() || '…'})`;
  producer.addEventListener('change', () => app.set({ lastProducer: producer.value.trim() }));

  const step = (n, ...body) => h('li', {}, h('span', { class: 'fb-n' }, String(n)), h('div', {}, ...body));
  const el = h('div', { class: 'panel ms-findbeat', hidden: true, role: 'region', 'aria-label': 'Find a beat' },
    h('div', { class: 'fb-head' }, h('b', {}, L('search', 'Find a beat')), h('button', { class: 'btn small', type: 'button', 'aria-label': 'Close', onclick: () => { el.hidden = true; } }, L('x'))),
    shelfBox,
    h('ol', { class: 'fb-steps' },
      step(1, h('b', {}, 'Search for a “type beat”'), h('small', {}, 'Type beats are made by producers FOR artists to rap / sing on — not the original songs.'),
        h('div', { class: 'fb-row' }, q,
          h('button', { class: 'btn small primary', type: 'button', onclick: () => open(`https://www.youtube.com/results?search_query=${encodeURIComponent(query())}`) }, 'Search YouTube'),
          h('button', { class: 'btn small', type: 'button', onclick: () => open(`https://www.beatstars.com/search?q=${encodeURIComponent(q.value.trim() || 'type beat')}`) }, 'Search BeatStars')),
        h('label', { class: 'check' }, free, 'only beats with a free download')),
      step(2, h('b', {}, 'Preview it here (optional)'), h('small', {}, 'Paste the video link: it plays in the studio so you can vibe / freestyle over it before you choose.'),
        h('div', { class: 'fb-row' }, link, h('button', { class: 'btn small', type: 'button', onclick: play }, L('play', 'Play here'))), player),
      step(3, h('b', {}, 'Download the beat from the producer'), h('small', {}, 'In the video description: “FREE DOWNLOAD” / “Free for profit” → a BeatStars, Airbit or Google Drive link. Pick MP3 or (better) WAV. Read the rules there: most free beats are for non-profit songs with credit; to put the song on Spotify, buy the lease on the same page.')),
      step(4, h('b', {}, 'Import it'), h('small', {}, 'Press Import (or drag the file from your Downloads onto the timeline). The studio finds its key and tempo, so your vocals, auto-tune and loops fit.'),
        h('div', { class: 'fb-row' }, h('button', { class: 'btn small primary', type: 'button', onclick: onImport }, L('import', 'Import the downloaded beat')))),
      step(5, h('b', {}, 'Credit the producer'), h('small', {}, 'Put this in your song title / description when you post it.'),
        h('div', { class: 'fb-row' }, producer, h('button', { class: 'btn small', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(credit()); toast(`Copied: ${credit()}`); } catch { toast(credit()); } } }, 'Copy credit')))),
  );
  return { el, toggle: () => { el.hidden = !el.hidden; if (el.hidden) stopListen(); if (!el.hidden) { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); q.focus(); } } };
}
