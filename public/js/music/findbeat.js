// "Find a beat": search YouTube / BeatStars for "type beats" (made by producers for artists to use),
// preview a video right here with YouTube's official player, then import the file you download
// from the producer's free-download link. Nothing is ripped from YouTube.
import { L } from './icons.js';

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

export function findBeatPanel(app, { onImport }) {
  const { h, toast } = app;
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
  return { el, toggle: () => { el.hidden = !el.hidden; if (!el.hidden) { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); q.focus(); } } };
}
