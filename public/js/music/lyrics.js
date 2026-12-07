// Lyrics teleprompter for the Song view: big text, the current line lights up
// and scrolls with the song while you record. Lines are timed by tapping
// "This line now" (or Enter) while the song plays; untimed lines just follow in order.
import { L, ic } from './icons.js';
import { rhymesFor, rhymesOnline } from './rhymes.js';

export function lyricsPanel(app, { project, now, isPlaying, changed, tracks = [] }) {
  const { h, toast } = app;
  const data = () => { const p = project(); p.lyrics = p.lyrics || { text: '', times: [] }; return p.lyrics; };
  const lines = () => data().text.split(/\r?\n/);
  let editing = !data().text.trim();
  let manual = 0; // current line when nothing is timed
  let lastIdx = -1;

  const area = h('textarea', { class: 'ms-lyr-edit', rows: '10', placeholder: 'Paste or type your lyrics here, one line per row…', 'aria-label': 'Lyrics' });
  const prompter = h('div', { class: 'ms-lyr-view', 'aria-live': 'off' });
  const tapBtn = h('button', { class: 'btn small primary', type: 'button', title: 'While the song plays, press this (or Enter) exactly when each line starts' }, L('target', 'This line now'));
  const status = h('span', { class: 'muted small' });
  const fromTrack = tracks.some((t) => t.lyrics) ? h('select', { 'aria-label': 'Use lyrics from one of your tracks' },
    h('option', { value: '' }, 'Use lyrics from a track…'),
    ...tracks.filter((t) => t.lyrics).map((t) => h('option', { value: t.id }, t.title))) : null;
  fromTrack?.addEventListener('change', () => {
    const t = tracks.find((x) => x.id === fromTrack.value);
    if (!t) return;
    if (data().text.trim() && !confirm('Replace the lyrics here with the ones from that track?')) { fromTrack.value = ''; return; }
    data().text = t.lyrics;
    data().times = [];
    fromTrack.value = '';
    changed();
    show();
  });

  // which line is being sung at time t
  function currentLine(t) {
    const times = data().times || [];
    if (!times.some((x) => Number.isFinite(x))) return manual;
    let idx = 0;
    for (let i = 0; i < times.length; i += 1) if (Number.isFinite(times[i]) && times[i] <= t + 0.05) idx = i;
    return idx;
  }
  function paint(idx) {
    if (idx === lastIdx) return;
    lastIdx = idx;
    prompter.querySelectorAll('.cur, .next').forEach((n) => n.classList.remove('cur', 'next'));
    const cur = prompter.children[idx];
    cur?.classList.add('cur');
    prompter.children[idx + 1]?.classList.add('next');
    if (cur) prompter.scrollTo({ top: cur.offsetTop - prompter.clientHeight * 0.35, behavior: 'smooth' });
  }
  function show() {
    area.value = data().text;
    area.hidden = !editing;
    rhymeBox.hidden = !editing;
    if (editing && !rhymeFor) { rhymeWord.value = lastWordOfLine(); findRhymes(); }
    prompter.hidden = editing;
    tapBtn.hidden = editing;
    editBtn.replaceChildren(...L(editing ? 'check' : 'edit', editing ? 'Done' : 'Edit lyrics'));
    const ls = lines();
    const times = data().times || [];
    prompter.replaceChildren(...ls.map((line, i) => h('p', {
      class: line.trim() ? '' : 'gap',
      title: Number.isFinite(times[i]) ? `Starts at ${Math.floor(times[i] / 60)}:${String(Math.floor(times[i] % 60)).padStart(2, '0')} — click to jump there` : 'Click to make this the current line',
      onclick: () => { if (Number.isFinite(times[i])) app.song.play(times[i]); else { manual = i; lastIdx = -1; paint(i); } },
    }, line || ' ')));
    const timed = times.filter((x) => Number.isFinite(x)).length;
    status.textContent = editing ? '' : timed ? `${timed} of ${ls.filter((x) => x.trim()).length} lines timed — they follow the song` : 'Not timed yet: play the song and press “This line now” as each line starts';
    lastIdx = -1;
    paint(currentLine(now()));
  }
  area.addEventListener('input', () => { data().text = area.value; changed(); });

  // ---- rhyme helper: rhymes for the last word of the line you're writing
  const rhymeWord = h('input', { class: 'ms-inline', maxlength: '30', 'aria-label': 'Find rhymes for this word', placeholder: 'a word' });
  const rhymeOut = h('div', { class: 'ms-rhymes', 'aria-live': 'polite' });
  const onlineBtn = h('button', { class: 'btn small', type: 'button', title: 'Ask Datamuse, a free online rhyme dictionary (only this one word is sent)' }, L('search', 'More rhymes online'));
  let rhymeFor = '';
  const lastWordOfLine = () => {
    const at = area.selectionStart ?? area.value.length;
    const sel = area.value.slice(area.selectionStart, area.selectionEnd).trim();
    if (sel && !/\s/.test(sel)) return sel;
    const start = area.value.lastIndexOf('\n', at - 1) + 1;
    let end = area.value.indexOf('\n', at);
    if (end < 0) end = area.value.length;
    const line = area.value.slice(start, end);
    // the line above when this one is still empty (you're looking for its rhyme)
    const prev = !line.trim() && start > 0 ? area.value.slice(area.value.lastIndexOf('\n', start - 2) + 1, start - 1) : line;
    return (prev.match(/[a-z']+(?=[^a-z']*$)/i) || [''])[0];
  };
  function insertWord(w) {
    const a = area.selectionStart; const b = area.selectionEnd;
    const before = area.value.slice(0, a);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    clearTimeout(rhymeTimer);
    area.setRangeText(pad + w, a, b, 'end');
    area.focus();
    data().text = area.value;
    changed();
  }
  function showRhymes({ perfect, near }, online = false) {
    const chip = (w) => h('button', { class: 'ms-chip', type: 'button', title: 'Put this word in your lyrics (at the cursor)', onclick: () => insertWord(w) }, w);
    rhymeOut.replaceChildren(
      ...(perfect.length ? [h('small', { class: 'muted' }, online ? 'Rhymes (online):' : 'Rhymes:'), ...perfect.slice(0, 30).map(chip)] : [h('small', { class: 'muted' }, `No rhymes found for “${rhymeFor}” here${online ? '' : ' — try More rhymes online'}.`)]),
      ...(near.length ? [h('small', { class: 'muted ms-rhymes-near' }, 'Near (same vowel):'), ...near.slice(0, 16).map(chip)] : []));
  }
  function findRhymes(word = rhymeWord.value) {
    rhymeFor = word.trim().toLowerCase();
    if (!rhymeFor) { rhymeOut.replaceChildren(h('small', { class: 'muted' }, 'Write a line: rhymes for its last word show here.')); return; }
    const mine = data().text.match(/[a-z']+/gi) || [];
    showRhymes(rhymesFor(rhymeFor, mine));
  }
  let rhymeTimer = 0;
  const follow = () => { clearTimeout(rhymeTimer); rhymeTimer = setTimeout(() => { const w = lastWordOfLine(); if (w && w.toLowerCase() !== rhymeFor) { rhymeWord.value = w; findRhymes(w); } }, 250); };
  for (const ev of ['input', 'click', 'keyup']) area.addEventListener(ev, follow);
  rhymeWord.addEventListener('input', () => { clearTimeout(rhymeTimer); findRhymes(); }); // your word wins over the line's
  onlineBtn.addEventListener('click', async () => {
    if (!rhymeFor) return toast('Type a word first.');
    onlineBtn.disabled = true;
    try { showRhymes(await rhymesOnline(rhymeFor), true); } catch { toast('Couldn’t reach the online rhymes — showing the ones on this device.'); } finally { onlineBtn.disabled = false; }
  });
  const rhymeBox = h('div', { class: 'ms-rhymebox' }, h('div', { class: 'ms-lyr-tools' }, h('b', { class: 'small' }, 'Rhymes for'), rhymeWord, onlineBtn), rhymeOut);
  const editBtn = h('button', { class: 'btn small', type: 'button', onclick: () => { editing = !editing; show(); } });

  // stamp the current playback time on the next line
  let stampAt = 0;
  function stamp() {
    if (!isPlaying()) return toast('Press Play first, then tap as each line starts.');
    const ls = lines();
    const times = data().times = data().times || [];
    while (stampAt < ls.length && !ls[stampAt].trim()) stampAt += 1;
    if (stampAt >= ls.length) { toast('All lines are timed. Press Clear times to start again.'); return; }
    times[stampAt] = Math.max(0, now() - 0.15); // people tap a little late
    stampAt += 1;
    changed();
    show();
  }
  tapBtn.addEventListener('click', stamp);
  const clearBtn = h('button', { class: 'btn small', type: 'button', title: 'Remove all line times', onclick: () => { data().times = []; stampAt = 0; manual = 0; changed(); show(); } }, L('reset', 'Clear times'));

  const el = h('details', { class: 'panel ms-lyrics' },
    h('summary', {}, L('music', 'Lyrics (teleprompter)')),
    h('div', { class: 'ms-lyr-tools' }, editBtn, tapBtn, clearBtn, fromTrack, status),
    area,
    rhymeBox,
    prompter,
    h('p', { class: 'hint' }, 'Tip: open this while you record — the current line lights up and scrolls with the song. Enter = “This line now”, ↑ ↓ move the line by hand.'));
  if (data().text.trim()) el.open = true;
  show();

  return {
    el,
    update(t) { if (!editing && el.open) paint(currentLine(t)); },
    reload() { editing = !data().text.trim(); stampAt = 0; manual = 0; show(); },
    key(e) {
      if (!el.open || editing) return false;
      if (e.key === 'Enter') { stamp(); return true; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!(data().times || []).some((x) => Number.isFinite(x))) { manual = Math.max(0, Math.min(lines().length - 1, manual + (e.key === 'ArrowDown' ? 1 : -1))); paint(manual); return true; }
      }
      return false;
    },
    resetStamp() { stampAt = 0; },
  };
}
