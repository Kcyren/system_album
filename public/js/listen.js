// Private "listen" page: play a shared work-in-progress mix and leave
// comments at a moment in the song.
const $ = (s) => document.querySelector(s);
const token = location.pathname.split('/').pop();
const card = $('#card');
const fmt = (t) => (Number.isFinite(t) && t >= 0 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : '0:00');
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'html') n.innerHTML = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k instanceof Node ? k : String(k));
  return n;
};
const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/></svg>';

async function main() {
  let data;
  try {
    const res = await fetch(`/api/listen/${encodeURIComponent(token)}`);
    data = await res.json();
    if (!res.ok) throw new Error(data.error || 'This link is not valid.');
  } catch (e) {
    card.replaceChildren(el('h1', { class: 'ls-title' }, 'Link not available'), el('p', { class: 'ls-muted' }, e.message));
    return;
  }
  document.title = `${data.title} — listen | Surgthflur - Music`;
  const audio = el('audio', { src: data.audioUrl, preload: 'metadata' });
  const play = el('button', { class: 'ls-play', type: 'button', 'aria-label': 'Play', html: PLAY });
  const fill = el('div', { class: 'ls-fill' });
  const bar = el('div', { class: 'ls-bar', role: 'slider', tabindex: '0', 'aria-label': 'Position in the song' }, fill);
  const time = el('span', { class: 'ls-time' }, '0:00 / 0:00');
  const list = el('ul');
  const comments = [...data.comments];
  const marks = () => {
    bar.querySelectorAll('.ls-mark').forEach((m) => m.remove());
    if (!Number.isFinite(audio.duration) || !audio.duration) return;
    for (const c of comments) bar.append(el('i', { class: 'ls-mark', style: `left:${(c.at / audio.duration) * 100}%`, title: `${fmt(c.at)} — ${c.name}` }));
  };
  const drawList = () => {
    comments.sort((a, b) => a.at - b.at);
    list.replaceChildren(...(comments.length ? comments.map((c) => el('li', { title: 'Play from here', onclick: () => { audio.currentTime = c.at; audio.play(); } },
      el('span', { class: 'at' }, fmt(c.at)), el('b', {}, c.name), el('p', {}, c.body))) : [el('li', { class: 'ls-muted' }, 'No comments yet — be the first.')]));
    marks();
  };
  play.addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
  audio.addEventListener('play', () => { play.innerHTML = PAUSE; play.setAttribute('aria-label', 'Pause'); });
  audio.addEventListener('pause', () => { play.innerHTML = PLAY; play.setAttribute('aria-label', 'Play'); });
  audio.addEventListener('loadedmetadata', () => { marks(); tick(); });
  audio.addEventListener('durationchange', () => { marks(); tick(); });
  const tick = () => {
    const d = Number.isFinite(audio.duration) ? audio.duration : 0;
    fill.style.width = d ? `${(audio.currentTime / d) * 100}%` : '0';
    time.textContent = `${fmt(audio.currentTime)} / ${fmt(d)}`;
    atLabel.textContent = `at ${fmt(audio.currentTime)}`;
  };
  audio.addEventListener('timeupdate', tick);
  const seek = (e) => { const r = bar.getBoundingClientRect(); if (audio.duration) audio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * audio.duration; };
  bar.addEventListener('pointerdown', (e) => { seek(e); bar.setPointerCapture(e.pointerId); bar.onpointermove = seek; });
  bar.addEventListener('pointerup', () => { bar.onpointermove = null; });
  bar.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') audio.currentTime += 5; if (e.key === 'ArrowLeft') audio.currentTime -= 5; });

  // comment form
  let savedName = '';
  try { savedName = localStorage.getItem('ls_name') || ''; } catch { /* private mode */ }
  const name = el('input', { type: 'text', maxlength: '40', placeholder: 'Your name', 'aria-label': 'Your name', value: savedName });
  const body = el('textarea', { maxlength: '500', placeholder: 'What do you think? e.g. “the beat is too loud here”, “love this line”…', 'aria-label': 'Comment' });
  const atBox = el('input', { type: 'checkbox', checked: '' });
  const atLabel = el('span', {}, 'at 0:00');
  const status = el('p', { class: 'ls-status', role: 'status' });
  const send = el('button', { class: 'ls-send', type: 'submit' }, 'Send comment');
  const form = el('form', { class: 'ls-form' },
    el('h2', {}, 'Leave feedback'),
    name, body,
    el('div', { class: 'ls-row' }, el('label', { class: 'ls-at' }, atBox, 'Comment ', atLabel, ' in the song'), send),
    status);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!body.value.trim()) { status.className = 'ls-status err'; status.textContent = 'Write a comment first.'; return; }
    send.disabled = true;
    status.className = 'ls-status';
    status.textContent = 'Sending…';
    try { localStorage.setItem('ls_name', name.value.trim()); } catch { /* fine */ }
    try {
      const res = await fetch(`/api/listen/${encodeURIComponent(token)}/comments`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.value, body: body.value, at: atBox.checked ? audio.currentTime : 0 }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Could not send.');
      comments.push(out);
      drawList();
      body.value = '';
      status.textContent = 'Thanks — your comment was sent.';
    } catch (err) {
      status.className = 'ls-status err';
      status.textContent = err.message;
    } finally { send.disabled = false; }
  });

  card.replaceChildren(
    el('p', { class: 'ls-kicker' }, 'Private preview'),
    el('h1', { class: 'ls-title' }, data.title),
    el('p', { class: 'ls-muted' }, `by ${data.artist} · shared ${new Date(data.sharedAt).toLocaleDateString()} · work in progress`),
    el('div', { class: 'ls-player' }, play, bar, time),
    audio,
    data.commentsOpen ? form : el('p', { class: 'ls-muted' }, 'Comments are closed.'),
    el('div', { class: 'ls-list' }, el('h2', {}, 'Comments'), list));
  drawList();
}
main();
