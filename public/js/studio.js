import { icon, hydrateIcons, h, formatDuration, formatDate, plural, artFor, trackCard } from './ui.js';
import { editMap } from './edits.js';
import { L, setL } from './music/icons.js';

const autoLyrics = () => import('./autolyrics.js'); // loaded only when used

const $ = (selector, root = document) => root.querySelector(selector);
const S = { email: null, tracks: [], albums: [], categories: [], profile: null, milestones: [], features: {}, tab: 'overview' };

// ================================================================ helpers
async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && !path.startsWith('/api/auth/login')) {
    showLogin('Your session ended. Please sign in again.');
    throw new Error('Please sign in again.');
  }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function field(label, input, { optional = false, hint = null } = {}) {
  if (!input.id) input.id = `f-${Math.random().toString(36).slice(2, 9)}`;
  return h('div', { class: 'field' },
    h('label', { for: input.id }, label, optional ? h('span', { class: 'opt' }, 'Optional') : null),
    input,
    hint ? h('p', { class: 'hint' }, hint) : null,
  );
}

const input = (attrs) => h('input', attrs);
const textarea = (attrs, value) => {
  const el = h('textarea', attrs);
  el.value = value || '';
  return el;
};
function select(options, value, attrs = {}) {
  const el = h('select', attrs, ...options.map(([v, label]) => h('option', { value: v }, label)));
  el.value = value ?? '';
  return el;
}

function setStatus(el, message, kind = '') {
  el.textContent = message;
  el.className = `status ${kind}`;
}

function thumb(item) {
  return h('div', { class: 'thumb' }, artFor(item, { alt: false, still: true }));
}

// Uploads a file straight to Supabase Storage using a one-time signed link.
async function upload(file, kind, onProgress) {
  const ticket = await api('/api/studio/uploads', { method: 'POST', body: { kind, contentType: file.type, size: file.size } });
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', ticket.uploadUrl);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.setRequestHeader('cache-control', 'max-age=31536000');
    if (ticket.apiKey) xhr.setRequestHeader('apikey', ticket.apiKey);
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress?.(event.loaded / event.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}). ${xhr.responseText.slice(0, 160)}`)));
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection and try again.'));
    xhr.send(file);
  });
  return ticket;
}

function imagePicker({ label, currentUrl, round = false, hint }) {
  const file = input({ type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif' });
  const img = h('img', { alt: '', src: currentUrl || null, hidden: !currentUrl });
  const remove = input({ type: 'checkbox' });
  const removeLabel = h('label', { class: 'check', hidden: !currentUrl }, remove, 'Remove image');
  const autoNote = h('span', { class: 'hint', hidden: true }, 'Made from the video. Choose an image above to use your own.');
  let auto = null; // { blob, url } — a cover captured from the video
  const listeners = [];
  const changed = () => listeners.forEach((fn) => fn());

  file.addEventListener('change', () => {
    const chosen = file.files[0];
    if (chosen) {
      img.src = URL.createObjectURL(chosen);
      img.hidden = false;
      remove.checked = false;
      autoNote.hidden = true;
    }
    changed();
  });
  remove.addEventListener('change', () => {
    img.hidden = remove.checked || (!file.files[0] && !currentUrl && !auto);
    changed();
  });
  const wrap = field(label, file, { optional: true, hint });
  wrap.append(h('div', { class: `img-preview${round ? ' round' : ''}` }, img, h('div', {}, removeLabel, autoNote)));
  return {
    el: wrap,
    file: () => file.files[0] || (auto && !remove.checked ? auto.blob : null),
    removed: () => remove.checked,
    hasImage: () => Boolean(file.files[0] || currentUrl || auto),
    hasOwnImage: () => Boolean(file.files[0] || currentUrl),
    // Use a picture made from the video (only while no image was chosen).
    setAuto(blob) {
      if (!blob || file.files[0]) return;
      if (auto) URL.revokeObjectURL(auto.url);
      auto = { blob, url: URL.createObjectURL(blob) };
      img.src = auto.url;
      img.hidden = false;
      remove.checked = false;
      removeLabel.hidden = false;
      autoNote.hidden = false;
      changed();
    },
    onChange: (fn) => listeners.push(fn),
    previewUrl: () => (remove.checked ? null : file.files[0] ? img.src : auto ? auto.url : currentUrl || null),
  };
}

// Grabs one frame of a video as a JPEG (max 1280px wide).
function frameFromVideo(video) {
  try {
    if (!video.videoWidth) return Promise.resolve(null);
    const scale = Math.min(1, 1280 / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
  } catch {
    return Promise.resolve(null); // e.g. the browser can't read this video
  }
}

// Loads a video quietly and captures a frame about a quarter of the way in.
function autoCover(src) {
  return new Promise((resolve) => {
    const video = h('video', { muted: true, playsinline: true, preload: 'auto', crossorigin: 'anonymous' });
    video.muted = true;
    const finish = async () => {
      resolve(await frameFromVideo(video));
      video.removeAttribute('src');
      video.load();
    };
    const timer = setTimeout(() => resolve(null), 15000);
    video.addEventListener('loadedmetadata', () => {
      const at = Math.min(Math.max(video.duration * 0.25, 0.1), 3);
      video.addEventListener('seeked', () => { clearTimeout(timer); finish(); }, { once: true });
      video.currentTime = Number.isFinite(at) ? at : 0.1;
    }, { once: true });
    video.addEventListener('error', () => { clearTimeout(timer); resolve(null); }, { once: true });
    video.src = src;
  });
}

// "Roblox 2026-11-09T09_50_29.940Z.mp4" -> "Roblox"
function cleanTitle(filename) {
  let name = filename.replace(/\.[^.]+$/, '');
  name = name
    .replace(/\d{4}[-_ .]?\d{2}[-_ .]?\d{2}[T _-]?\d{2}[-_ .:]?\d{2}[-_ .:]?\d{2}(\.\d+)?Z?/gi, ' ') // date + time stamps
    .replace(/_+/g, ' ')
    .replace(/\b\d{8}[ -]?\d{6}\b/g, ' ')
    .replace(/\b\d{4}[- ]\d{2}[- ]\d{2}\b/g, ' ')
    .replace(/\b(at\s+)?\d{1,2}[.:]\d{2}([.:]\d{2})?\s*(AM|PM)?\b/gi, ' ') // "at 9.50.29 PM"
    .replace(/\b(IMG|VID|MOV|PXL|DSC|REC|WA|AUD|VOICE)[ -]?\d*\b/gi, ' ')
    .replace(/\b(screen ?recording|recording|copy|final|edit|export(ed)?)\b/gi, ' ')
    .replace(/\(\d+\)/g, ' ')
    .replace(/\s-\s|-{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-–.,\s]+|[-–.,\s]+$/g, '');
  return name.slice(0, 120);
}

function formatBytes(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Returns the value to send for an image: a new path, null (removed), or undefined (unchanged).
async function imageValue(picker, kind, onProgress) {
  const chosen = picker.file();
  if (chosen) return (await upload(chosen, kind, onProgress)).path;
  if (picker.removed()) return null;
  return undefined;
}

// ============================================================== waveform
// Reads the audio (from a chosen file or an uploaded URL) and measures how
// loud each slice is, giving ~120 bar heights from 0 to 100.
async function computeWaveform(source, bars = 120) {
  const AudioCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!AudioCtx) return null;
  try {
    const buffer = source instanceof Blob
      ? await source.arrayBuffer()
      : await fetch(source).then((r) => {
        if (!r.ok) throw new Error('download failed');
        return r.arrayBuffer();
      });
    const ctx = new AudioCtx(1, 1, 44100);
    const audio = await ctx.decodeAudioData(buffer);
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
    const block = Math.max(1, Math.floor(audio.length / bars));
    const stride = Math.max(1, Math.floor(block / 400)); // sample ~400 points per bar: fast and accurate enough
    const levels = [];
    for (let b = 0; b < bars; b += 1) {
      let sum = 0;
      let count = 0;
      for (let i = b * block; i < (b + 1) * block && i < audio.length; i += stride) {
        for (const data of channels) sum += data[i] * data[i];
        count += channels.length;
      }
      levels.push(count ? Math.sqrt(sum / count) : 0);
    }
    const peak = Math.max(...levels) || 1;
    return levels.map((v) => Math.round((v / peak) * 100));
  } catch (error) {
    console.warn('Waveform could not be created', error);
    return null;
  }
}

// Detailed loudness bars + length, for the trim & cut editor.
// About 100 bars per second (so zooming in stays sharp), at least 900.
async function decodePeaks(source, bars = 0) {
  const AudioCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!AudioCtx) return null;
  try {
    const buffer = source instanceof Blob ? await source.arrayBuffer() : await fetch(source).then((r) => r.arrayBuffer());
    const audio = await new AudioCtx(1, 1, 44100).decodeAudioData(buffer);
    const data = audio.getChannelData(0);
    if (!bars) bars = Math.round(Math.min(60000, Math.max(900, audio.duration * 100)));
    const block = Math.max(1, Math.floor(data.length / bars));
    const stride = Math.max(1, Math.floor(block / 200));
    const peaks = [];
    for (let b = 0; b < bars; b += 1) {
      let max = 0;
      for (let i = b * block; i < (b + 1) * block && i < data.length; i += stride) max = Math.max(max, Math.abs(data[i]));
      peaks.push(max);
    }
    const top = Math.max(...peaks) || 1;
    return { peaks: peaks.map((p) => p / top), duration: audio.duration };
  } catch (error) {
    console.warn('Could not read audio for trimming', error);
    return null;
  }
}

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

// ================================================================== data
async function loadAll() {
  const [tracks, albums, categories, profile, milestones, features] = await Promise.all([
    api('/api/studio/tracks'),
    api('/api/studio/albums'),
    api('/api/studio/categories'),
    api('/api/studio/profile'),
    api('/api/studio/milestones'),
    api('/api/studio/features'),
  ]);
  Object.assign(S, { tracks, albums, categories, profile, milestones, features });
}

const MIGRATION_HINT = 'Needs a one-time database update: run supabase/migrations/002_lyrics_waveform_stats.sql in the Supabase SQL Editor.';

const refreshTracks = async () => { S.tracks = await api('/api/studio/tracks'); };

// ================================================================= views
const views = {};

function openTab(tab, ...args) {
  S.tab = tab;
  document.querySelectorAll('#tabs [data-tab]').forEach((b) => {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const panel = $('#panel');
  S.editorDirty = null;
  S.leave?.();
  S.leave = null;
  panel.replaceChildren(views[tab](...args));
  hydrateIcons(panel);
  const sub = typeof args[0] === 'string' && args[0] ? `/${args[0]}` : '';
  history.replaceState(null, '', `#${tab}${sub}`);
}

function head(title, text, ...actions) {
  return h('div', { class: 'panel-head' },
    h('div', {}, h('h1', {}, title), text ? h('p', {}, text) : null),
    actions.length ? h('div', { class: 'row-actions' }, ...actions) : null,
  );
}

// ---------------------------------------------------------- music studio
// Beat pads, keyboard, multitrack recording, auto-tune… (loaded only when opened)
views.music = () => {
  const root = h('div', {}, head('Music Studio', 'Make beats, play keys, record your voice over an instrumental, auto-tune it and publish — all in the browser.'),
    h('p', { class: 'loading' }, 'Opening the studio…'));
  import('./music/app.js').then(({ musicStudio }) => {
    if (!root.isConnected) return;
    const studio = musicStudio({
      toast,
      api,
      upload,
      features: S.features,
      tracks: S.tracks.map((t) => ({ id: t.id, title: t.title, lyrics: t.lyrics || '' })),
      useFile: (file) => {
        S.pendingMedia = file;
        openTab('tracks', 'new');
        toast('Your song is attached — add a title and publish.');
      },
    });
    S.leave = () => studio.leave();
    root.lastChild.replaceWith(studio.el);
  }).catch((e) => { root.lastChild.textContent = `Could not open the Music Studio: ${e.message}`; });
  return root;
};

// ------------------------------------------------------------- overview
views.overview = () => {
  const root = h('div', {}, head('Hey, welcome back.', 'Here is how your music is doing.',
    h('button', { class: 'btn primary', type: 'button', html: icon('plus'), onclick: () => openTab('tracks', 'new') }, 'New recording')));
  const stats = h('div', { class: 'stats' }, h('div', { class: 'stat' }, h('b', {}, '…'), h('span', {}, 'Loading')));
  root.append(stats);
  const chartPanel = h('div', { class: 'panel', style: 'margin-top:16px' }, h('h3', {}, 'Plays per week'), h('p', { class: 'muted small' }, 'Loading…'));
  root.append(chartPanel);
  api('/api/studio/stats').then((data) => renderWeekly(chartPanel, data)).catch((e) => chartPanel.append(h('p', { class: 'status error' }, e.message)));
  api('/api/studio/overview').then((o) => {
    const stat = (n, label) => h('div', { class: 'stat' }, h('b', {}, n.toLocaleString()), h('span', {}, label));
    stats.replaceChildren(
      stat(o.published, 'Published tracks'), stat(o.drafts, 'Drafts'), stat(o.plays, 'Total plays'),
      stat(o.reactions, 'Reactions'), stat(o.subscribers, 'Followers'), stat(o.albums, 'Albums'),
    );
    if (o.topTracks.length) {
      root.append(h('div', { class: 'panel', style: 'margin-top:16px' },
        h('h3', {}, 'Most played'),
        h('ul', { class: 'list' }, ...o.topTracks.map((t) => h('li', { class: 'row no-thumb' },
          h('a', { class: 'row-title', href: `/track/${t.id}`, target: '_blank' }, t.title),
          h('span', { class: 'muted small' }, plural(t.plays, 'play')))))));
    }
  }).catch((e) => stats.replaceChildren(h('p', { class: 'status error' }, e.message)));

  const drafts = S.tracks.filter((t) => t.status === 'draft');
  if (drafts.length) {
    root.append(h('div', { class: 'panel', style: 'margin-top:16px' },
      h('h3', {}, 'Drafts waiting'),
      h('ul', { class: 'list' }, ...drafts.map((t) => h('li', { class: 'row' }, thumb(t),
        h('div', {}, h('div', { class: 'row-title' }, t.title), h('div', { class: 'row-sub' }, t.category)),
        h('div', { class: 'row-actions' }, h('button', { class: 'btn small', type: 'button', onclick: () => openTab('tracks', t.id) }, 'Finish'))))),
    ));
  }
  if (!S.tracks.length) {
    root.append(h('div', { class: 'panel', style: 'margin-top:16px' },
      h('h3', {}, 'Start with your first upload'),
      h('p', { class: 'muted' }, 'Add a freestyle, mix or short video. You can save it as a draft, preview it, and publish when it feels right. It does not need to be perfect — the journey is the point.')));
  }
  return root;
};

// ----------------------------------------------------- weekly plays chart
function niceCeil(value) {
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (value <= step * power) return step * power;
  return 10 * power;
}

const weekLabel = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function renderWeekly(panel, data) {
  const title = h('h3', {}, 'Plays per week');
  if (!data.available) {
    panel.replaceChildren(title, h('p', { class: 'muted small' }, MIGRATION_HINT));
    return;
  }
  const { weeks } = data;
  const total = weeks.reduce((sum, w) => sum + w.plays, 0);
  const since = data.trackingSince ? `Tracking since ${formatDate(data.trackingSince)}.` : 'Weekly tracking starts with the next play.';
  const intro = h('p', { class: 'muted small' }, `Last 12 weeks (weeks start Monday). ${since}`);
  if (!total) {
    panel.replaceChildren(title, intro, h('p', { class: 'empty' }, 'No plays recorded in the last 12 weeks yet. Share a track to get the first listeners!'));
    return;
  }

  // Geometry (SVG units; the chart scales to the panel width).
  const W = 640;
  const H = 230;
  const pad = { l: 34, r: 6, t: 18, b: 26 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const max = niceCeil(Math.max(...weeks.map((w) => w.plays)));
  const slot = plotW / weeks.length;
  const barW = Math.min(28, slot * 0.6);
  const base = pad.t + plotH;
  const y = (v) => base - (v / max) * plotH;

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Bar chart of plays per week. Table view below.">`;
  for (const tick of [0, max / 2, max]) {
    svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(tick)}" y2="${y(tick)}" class="${tick === 0 ? 'axis' : 'grid'}"/>`;
    svg += `<text x="${pad.l - 6}" y="${y(tick) + 4}" class="tick" text-anchor="end">${Math.round(tick * 10) / 10}</text>`;
  }
  weeks.forEach((w, i) => {
    const x = pad.l + i * slot + (slot - barW) / 2;
    if (w.plays > 0) {
      const top = y(w.plays);
      const r = Math.min(4, base - top, barW / 2); // rounded data-end, square at the baseline
      svg += `<path class="bar" data-i="${i}" d="M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${base} Z"/>`;
    }
    if (i % 2 === weeks.length % 2 || i === weeks.length - 1) {
      svg += `<text x="${x + barW / 2}" y="${H - 8}" class="tick" text-anchor="middle">${i === weeks.length - 1 ? 'This week' : weekLabel(w.start)}</text>`;
    }
    svg += `<rect class="hit" data-i="${i}" x="${pad.l + i * slot}" y="${pad.t}" width="${slot}" height="${plotH}"/>`;
  });
  // Direct label on the latest week only (selective labelling).
  const last = weeks[weeks.length - 1];
  const lastX = pad.l + (weeks.length - 1) * slot + slot / 2;
  svg += `<text x="${lastX}" y="${y(last.plays) - 6}" class="value" text-anchor="middle">${last.plays}</text>`;
  svg += '</svg>';

  const tip = h('div', { class: 'chart-tip', hidden: true });
  const chart = h('div', { class: 'chart', html: svg }, tip);
  chart.addEventListener('pointermove', (event) => {
    const hit = event.target.closest('.hit');
    chart.querySelectorAll('.bar.active').forEach((b) => b.classList.remove('active'));
    if (!hit) {
      tip.hidden = true;
      return;
    }
    const w = weeks[Number(hit.dataset.i)];
    chart.querySelector(`.bar[data-i="${hit.dataset.i}"]`)?.classList.add('active');
    tip.replaceChildren(h('b', {}, plural(w.plays, 'play')), h('span', {}, `Week of ${weekLabel(w.start)}`));
    const box = chart.getBoundingClientRect();
    tip.hidden = false;
    tip.style.left = `${Math.min(box.width - 130, Math.max(0, event.clientX - box.left + 12))}px`;
    tip.style.top = `${event.clientY - box.top - 50}px`;
  });
  chart.addEventListener('pointerleave', () => {
    tip.hidden = true;
    chart.querySelectorAll('.bar.active').forEach((b) => b.classList.remove('active'));
  });

  const table = h('details', { class: 'chart-table' },
    h('summary', {}, 'Show as table'),
    h('table', { class: 'simple' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Week starting'), h('th', {}, 'Plays'))),
      h('tbody', {}, ...weeks.map((w) => h('tr', {}, h('td', {}, formatDate(w.start)), h('td', {}, w.plays.toLocaleString())))),
    ));

  const top = data.thisWeekTop.length
    ? h('div', { style: 'margin-top:14px' },
      h('div', { class: 'label' }, 'Top this week'),
      h('ul', { class: 'list' }, ...data.thisWeekTop.map((t) => h('li', { class: 'row no-thumb' },
        h('span', { class: 'row-title' }, t.title), h('span', { class: 'muted small' }, plural(t.plays, 'play'))))))
    : null;

  panel.replaceChildren(title, intro, chart, table, top);
}

// --------------------------------------------------------------- tracks
views.tracks = (editId) => {
  if (editId === 'new') return trackEditor(null);
  if (editId && S.tracks.some((t) => t.id === editId)) return trackEditor(S.tracks.find((t) => t.id === editId));
  const missing = S.features.waveform ? S.tracks.filter((t) => !t.waveform) : [];
  const bulk = missing.length ? h('button', {
    class: 'btn', type: 'button',
    onclick: async () => {
      bulk.disabled = true;
      let done = 0;
      for (const t of missing) {
        bulk.textContent = `Creating waveforms… ${done + 1}/${missing.length}`;
        if (await makeWaveform(t)) done += 1;
      }
      toast(`Added ${plural(done, 'waveform')}`);
      openTab('tracks');
    },
  }, `Create ${plural(missing.length, 'missing waveform')}`) : null;
  const root = h('div', {}, head('Tracks', `${plural(S.tracks.length, 'recording')} · drafts are only visible to you.`,
    bulk,
    h('button', { class: 'btn primary', type: 'button', html: icon('plus'), onclick: () => openTab('tracks', 'new') }, 'New recording')));

  if (!S.tracks.length) {
    root.append(h('p', { class: 'empty' }, 'No recordings yet. Press “New recording” to upload your first one.'));
    return root;
  }
  const list = h('ul', { class: 'list' }, ...S.tracks.map((t) => h('li', { class: 'row' },
    thumb(t),
    h('div', {},
      h('div', { class: 'row-title' }, t.title),
      h('div', { class: 'row-sub' },
        h('span', { class: `pill ${t.status}` }, t.status),
        S.profile.featuredTrackId === t.id ? h('span', { class: 'pill featured' }, '★ Featured') : null,
        h('span', {}, t.category),
        t.album ? h('span', {}, t.album.title) : null,
        t.recordedDate ? h('span', {}, formatDate(t.recordedDate)) : null,
        t.status === 'published' ? h('span', {}, plural(t.plays, 'play')) : null,
      ),
    ),
    h('div', { class: 'row-actions' },
      S.features.featured && t.status === 'published' ? h('button', {
        class: 'btn small', type: 'button',
        onclick: () => setFeatured(S.profile.featuredTrackId === t.id ? '' : t.id),
      }, S.profile.featuredTrackId === t.id ? 'Unfeature' : '★ Feature') : null,
      h('a', { class: 'btn small', href: `/track/${t.id}`, target: '_blank', html: icon('eye') }, t.status === 'draft' ? 'Preview' : 'View'),
      h('button', { class: 'btn small', type: 'button', html: icon('edit'), onclick: () => openTab('tracks', t.id) }, 'Edit'),
      h('button', { class: 'btn small danger', type: 'button', html: icon('trash'), onclick: () => deleteTrack(t) }, 'Delete'),
    ),
  )));
  root.append(h('div', { class: 'panel' }, list));
  return root;
};

async function setFeatured(trackId) {
  try {
    S.profile = await api('/api/studio/profile', { method: 'PATCH', body: { featuredTrackId: trackId } });
    toast(trackId ? 'Featured on the homepage' : 'Homepage shows the newest upload again');
    openTab(S.tab);
  } catch (e) {
    toast(e.message);
  }
}

async function deleteTrack(track) {
  if (!confirm(`Delete “${track.title}”? The audio/video and cover will be removed permanently.`)) return;
  try {
    await api(`/api/studio/tracks/${track.id}`, { method: 'DELETE' });
    await refreshTracks();
    toast('Track deleted');
    openTab('tracks');
  } catch (e) {
    toast(e.message);
  }
}

async function makeWaveform(track) {
  const peaks = await computeWaveform(track.mediaUrl);
  if (!peaks) return false;
  try {
    await api(`/api/studio/tracks/${track.id}`, { method: 'PATCH', body: { waveform: peaks } });
    track.waveform = peaks;
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

function trackEditor(track) {
  const isNew = !track;
  let duration = null;
  let localMediaUrl = null;
  let wavePromise = null;

  const title = input({ maxlength: 120, required: true, value: track?.title || '', placeholder: 'Name your recording' });
  const category = select(S.categories.map((c) => [String(c.id), c.name]), track ? String(track.categoryId) : String(S.categories[0]?.id || ''));
  const mediaFile = input({ type: 'file', accept: 'audio/*,video/mp4,video/webm,video/quicktime' });
  const cover = imagePicker({ label: 'Cover image', currentUrl: track?.coverUrl, hint: 'Square images look best. If you skip this, a cover is generated.' });
  const description = textarea({ maxlength: 2000, placeholder: 'What is this track about?' }, track?.description);
  const howMade = textarea({ maxlength: 2000, placeholder: 'The beat, your mood, what you tried…' }, track?.howMade);
  const progressNote = textarea({ maxlength: 1000, placeholder: 'What changed compared to before? What did you learn?' }, track?.progressNote);
  const lyrics = textarea({ maxlength: 10000, rows: 8, placeholder: 'Your bars, line by line', disabled: !S.features.lyrics }, track?.lyrics);
  let timing = Array.isArray(track?.lyricsTiming) ? [...track.lyricsTiming] : null;
  let lineEnds = Array.isArray(track?.lyricsEnds) ? [...track.lyricsEnds] : null; // from auto-sync
  let edit = track?.edit ? JSON.parse(JSON.stringify(track.edit)) : null;
  let editTouched = false;
  let trimReset = null; // set by the trim tool; resets it when a new file is chosen
  let timingTouched = false;
  const date = input({ type: 'date', value: track?.recordedDate || '' });
  const time = input({ type: 'time', value: track?.recordedTime || '' });
  const album = select([['', 'No album'], ...S.albums.map((a) => [a.id, a.title])], track?.album?.id || '');

  // ---- unsaved changes survive a refresh or closed tab (kept in this browser only)
  const draftKey = `sa_draft_${track?.id || 'new'}`;
  const fields = { title, category, description, howMade, progressNote, lyrics, date, time, album };
  const snapshot = () => JSON.stringify({
    values: Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value])),
    timing: timingTouched ? timing : undefined,
    edit: editTouched ? edit : undefined,
  });
  const original = snapshot();
  let restoredDraft = null;
  try { restoredDraft = JSON.parse(localStorage.getItem(draftKey) || 'null'); } catch { restoredDraft = null; }
  if (restoredDraft?.values) {
    for (const [k, el] of Object.entries(fields)) if (typeof restoredDraft.values[k] === 'string') el.value = restoredDraft.values[k];
    if (restoredDraft.timingTouched) { timing = restoredDraft.timing ?? null; timingTouched = true; }
    if (restoredDraft.editTouched) { edit = restoredDraft.edit ?? null; editTouched = true; }
  }
  const pickedFile = () => Boolean(mediaFile.files[0] || cover.file());
  let draftTimer = 0;
  function saveDraftNow() {
    const now = snapshot();
    try {
      if (now === original && !pickedFile()) localStorage.removeItem(draftKey);
      else localStorage.setItem(draftKey, JSON.stringify({ savedAt: Date.now(), values: JSON.parse(now).values, timing, timingTouched, edit, editTouched, hadFile: pickedFile() }));
    } catch { /* storage full or blocked: nothing to do */ }
  }
  function scheduleDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraftNow, 250);
  }
  function clearDraft() {
    clearTimeout(draftTimer);
    try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
  }
  // Only a newly chosen file can't be brought back after a refresh, so only then ask before leaving.
  S.editorDirty = () => pickedFile();

  const mediaPreview = h('div', { class: 'preview-media' });
  const cardPreview = h('div', { class: 'preview-card' });
  const progress = h('div', { class: 'progress', hidden: true }, h('i'));
  const status = h('p', { class: 'status', role: 'status' });
  const fileInfo = h('div', { class: 'file-info', role: 'status' });
  const maxMb = S.features.maxUploadMb || 50;
  const announce = input({ type: 'checkbox', checked: track?.status !== 'published' });
  let autoTitle = '';

  // Length / size / resolution, plus friendly warnings about the chosen file.
  function describeFile(el, chosen) {
    const parts = [];
    if (Number.isFinite(el.duration)) parts.push(`Length ${formatDuration(el.duration)}`);
    if (chosen) parts.push(formatBytes(chosen.size));
    if (el.videoWidth) parts.push(`${el.videoWidth}×${el.videoHeight}`);
    const notes = [h('span', {}, parts.join(' · '))];
    if (chosen && Number.isFinite(el.duration) && el.duration < 10) {
      const secs = Math.max(1, Math.round(el.duration));
      notes.push(h('span', { class: 'warn' }, `Heads up: this file is only ${secs} second${secs === 1 ? '' : 's'} long. Is it the full recording?`));
    }
    fileInfo.replaceChildren(...notes);
  }

  function showMedia(url, type) {
    if (!url) {
      mediaPreview.replaceChildren();
      return;
    }
    const chosen = mediaFile.files[0];
    const el = type === 'video'
      ? h('video', { controls: true, playsinline: true, preload: 'metadata', poster: cover.previewUrl(), crossorigin: 'anonymous' })
      : h('audio', { controls: true, preload: 'metadata' });
    el.addEventListener('loadedmetadata', () => {
      if (chosen) duration = el.duration;
      describeFile(el, chosen);
      updateCard();
    });
    el.addEventListener('error', () => {
      if (!chosen) return;
      fileInfo.replaceChildren(h('span', { class: 'warn' }, `Your browser can't play this file, so visitors probably can't either. Export it as MP4 (H.264) or MP3 and try again. (${formatBytes(chosen.size)})`));
    });
    el.src = url;
    const tools = [];
    if (type === 'video') {
      tools.push(h('button', {
        class: 'btn small', type: 'button', style: 'margin-top:10px',
        onclick: async () => {
          const blob = await frameFromVideo(el);
          if (blob) {
            cover.setAuto(blob);
            toast('Cover set from this moment of the video');
          } else toast('Could not grab a picture from this video.');
        },
      }, 'Use this moment as the cover'));
    }
    mediaPreview.replaceChildren(el, ...tools);
  }

  function currentType() {
    const chosen = mediaFile.files[0];
    if (chosen) return chosen.type.startsWith('video/') ? 'video' : 'audio';
    return track?.mediaType || 'audio';
  }

  function updateCard() {
    const preview = {
      id: track?.id || 'preview',
      title: title.value.trim() || 'Untitled',
      category: S.categories.find((c) => String(c.id) === category.value)?.name || '',
      mediaType: currentType(),
      mediaUrl: null,
      coverUrl: cover.previewUrl(),
      description: description.value.trim(),
      recordedDate: date.value || null,
      duration: (() => {
        const raw = duration || track?.rawDuration || track?.duration || null;
        const map = edit && raw ? editMap(edit, raw) : null;
        return map ? map.length : raw;
      })(),
      plays: track?.plays || 0,
      publishedAt: track?.publishedAt || new Date().toISOString(),
    };
    cardPreview.replaceChildren(trackCard(preview, { href: null, preview: false }));
  }

  mediaFile.addEventListener('change', () => {
    const chosen = mediaFile.files[0];
    fileInfo.replaceChildren();
    if (chosen && chosen.size > maxMb * 1024 * 1024) {
      fileInfo.replaceChildren(h('span', { class: 'warn' }, `This file is ${formatBytes(chosen.size)}, over the ${maxMb} MB limit. Export a shorter clip or a smaller size (720p works well) and choose it again.`));
      mediaFile.value = '';
      return;
    }
    if (localMediaUrl) URL.revokeObjectURL(localMediaUrl);
    if (edit) {
      edit = null;
      editTouched = true;
    }
    trimReset?.();
    localMediaUrl = chosen ? URL.createObjectURL(chosen) : null;
    duration = null;
    wavePromise = chosen && S.features.waveform ? computeWaveform(chosen) : null;
    showMedia(localMediaUrl || track?.mediaUrl, currentType());
    if (chosen && (!title.value.trim() || title.value === autoTitle)) {
      autoTitle = cleanTitle(chosen.name);
      title.value = autoTitle;
    }
    // No cover yet? Make one from the video automatically.
    if (chosen && chosen.type.startsWith('video/') && !cover.hasOwnImage()) {
      autoCover(localMediaUrl).then((blob) => blob && mediaFile.files[0] === chosen && cover.setAuto(blob));
    }
    updateCard();
  });
  for (const el of [title, category, description, date]) el.addEventListener('input', updateCard);
  cover.onChange(updateCard);

  async function save(nextStatus) {
    setStatus(status, '');
    if (!title.value.trim()) return setStatus(status, 'Please add a title.', 'error');
    if (!category.value) return setStatus(status, 'Please choose a category.', 'error');
    if (isNew && !mediaFile.files[0]) return setStatus(status, 'Please choose an audio or video file.', 'error');
    if (mediaFile.files[0] && duration && duration < 5
      && !confirm(`This recording is only ${Math.max(1, Math.round(duration))} second(s) long. Save it anyway?`)) return;

    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => { b.disabled = true; });
    const bar = progress.firstChild;
    const showProgress = (fraction) => {
      progress.hidden = false;
      bar.style.width = `${Math.round(fraction * 100)}%`;
    };

    try {
      const body = {
        title: title.value,
        categoryId: Number(category.value),
        description: description.value,
        howMade: howMade.value,
        progressNote: progressNote.value,
        recordedDate: date.value,
        recordedTime: time.value,
        albumId: album.value,
        status: nextStatus,
      };
      if (S.features.lyrics) body.lyrics = lyrics.value;
      if (S.features.edits && editTouched) body.edit = edit;
      if (S.features.syncedLyrics) {
        const lineCount = lyrics.value.split(/\r?\n/).length;
        if (timingTouched) body.lyricsTiming = timing && timing.length === lineCount && timing.some((t) => t !== null) ? timing : null;
        if (timingTouched && S.features.lyricEnds) body.lyricsEnds = body.lyricsTiming && lineEnds && lineEnds.length === lineCount ? lineEnds : null;
        else if (timing && timing.length !== lineCount) body.lyricsTiming = null; // lyrics changed: old timing no longer fits
      }
      if (canAnnounce && nextStatus === 'published' && announce.checked) body.announce = true;
      if (mediaFile.files[0] && wavePromise) {
        setStatus(status, 'Reading the waveform…');
        const peaks = await withTimeout(wavePromise, 20000);
        if (peaks) body.waveform = peaks;
      }
      if (mediaFile.files[0]) {
        setStatus(status, 'Uploading your recording…');
        body.mediaPath = (await upload(mediaFile.files[0], 'media', (f) => showProgress(f * 0.9))).path;
        body.duration = duration;
      }
      const coverPath = await imageValue(cover, 'cover', (f) => showProgress(0.9 + f * 0.1));
      if (coverPath !== undefined) body.coverPath = coverPath;

      setStatus(status, 'Saving…');
      const saved = isNew
        ? await api('/api/studio/tracks', { method: 'POST', body })
        : await api(`/api/studio/tracks/${track.id}`, { method: 'PATCH', body });
      showProgress(1);
      clearDraft();
      await refreshTracks();
      let message = nextStatus === 'published' ? 'Published! It is live on the site.' : 'Saved as a draft';
      if (saved.announcement?.sent) message += ` Emailed ${plural(saved.announcement.sent, 'follower')}.`;
      if (saved.announcement?.error) message += ` Email not sent: ${saved.announcement.error}`;
      toast(message);
      openTab('tracks', saved.id);
    } catch (e) {
      setStatus(status, e.message, 'error');
      progress.hidden = true;
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  const published = track?.status === 'published';
  // Offer the release email the first time a track goes live.
  const canAnnounce = Boolean(S.features.emails) && !track?.announcedAt;
  const actions = h('div', { class: 'form-actions' },
    h('button', { class: 'btn primary', type: 'button', onclick: () => save('published') }, published ? 'Save changes' : 'Publish'),
    h('button', { class: 'btn', type: 'button', onclick: () => save('draft') }, published ? 'Unpublish (make draft)' : 'Save draft'),
    track ? h('a', { class: 'btn', href: `/track/${track.id}`, target: '_blank', html: icon('eye') }, published ? 'View on site' : 'Preview on site') : null,
    h('button', { class: 'btn', type: 'button', onclick: () => openTab('tracks') }, 'Back'),
  );

  const form = h('form', { class: 'panel', onsubmit: (e) => { e.preventDefault(); save(published ? 'published' : 'draft'); } },
    h('h2', {}, isNew ? 'New recording' : 'Edit recording'),
    restoredDraft?.values ? h('div', { class: 'draft-note' },
      h('span', {}, `↺ Restored your unsaved changes from ${new Date(restoredDraft.savedAt).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' })}.`,
        restoredDraft.hadFile ? ' Please choose your new audio/photo file again — browsers can’t keep files after a refresh.' : ''),
      h('button', { class: 'btn small', type: 'button', onclick: () => { clearDraft(); openTab('tracks', track?.id || 'new'); } }, 'Discard')) : null,
    h('p', { class: 'muted' }, 'Only title, category and the file are required. Everything else is up to you.'),
    field('Title *', title),
    field('Category *', category),
    field(isNew ? 'Audio or video file *' : 'Replace audio or video', mediaFile, {
      optional: !isNew,
      hint: 'MP3, M4A, WAV, OGG, FLAC, MP4, WEBM or MOV. Keep files under your storage plan limit (50 MB on Supabase Free).',
    }),
    fileInfo,
    trimTool(),
    cover.el,
    field('About this track', description, { optional: true }),
    field('How it was made', howMade, { optional: true }),
    field('Progress note', progressNote, { optional: true, hint: 'Shown on the Journey section and the track page.' }),
    field('Lyrics / bars', lyrics, { optional: true, hint: S.features.lyrics ? 'Shown on the track page and in the full-screen player. Searchable.' : MIGRATION_HINT }),
    syncTool(),
    h('div', { class: 'field-grid' }, field('Recording date', date, { optional: true }), field('Recording time', time, { optional: true })),
    field('Album', album, { optional: true }),
    progress,
    canAnnounce ? h('label', { class: 'check', style: 'margin-top:18px' }, announce, 'Email followers when this is published') : null,
    actions,
    status,
  );

  const previewCol = h('div', { class: 'preview-col' },
    h('div', { class: 'panel' }, h('h3', {}, 'Listen back'), h('p', { class: 'muted small' }, 'Check your recording before you publish.'), mediaPreview, waveTools()),
    h('div', { class: 'panel' }, h('h3', {}, 'Card preview'), h('p', { class: 'muted small' }, 'How it will look on the site.'), cardPreview),
  );

  // ---------------------------------------------------------- trim & cut
  // Non-destructive: saves start/end/cuts/fades; the original file stays as it is.
  function trimTool() {
    if (!S.features.edits) return null;
    const wrap = h('div', { class: 'trim-tool' });
    const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

    function intro() {
      const map = edit && (track?.rawDuration || duration) ? editMap(edit, track?.rawDuration || duration) : null;
      wrap.replaceChildren(
        h('button', { class: 'btn small', type: 'button', onclick: open }, ...L('scissors', edit ? 'Edited — change trim & cuts' : 'Trim & cut')),
        h('p', { class: 'hint' }, map
          ? `Plays ${formatDuration(map.length)} of ${formatDuration(track?.rawDuration || duration)}. The original recording is kept, so you can undo any time.`
          : 'Cut silence at the start or end, or remove a part in the middle. Nothing is deleted — you can undo any time.'),
      );
    }
    trimReset = intro;

    async function open() {
      const src = localMediaUrl || track?.mediaUrl;
      if (!src) return toast('Choose the audio or video file first.');
      wrap.replaceChildren(h('p', { class: 'hint' }, 'Reading the recording…'));
      const decoded = await decodePeaks(mediaFile.files[0] || src);
      if (!decoded) {
        wrap.replaceChildren(h('p', { class: 'hint' }, "Your browser couldn't read this file for editing. Try Chrome or Edge."));
        return;
      }
      build(decoded, src);
    }

    // CapCut-style editor: zoomable timeline, split at the playhead, tap a piece, delete it.
    function build({ peaks, duration: total }, src) {
      const isVideo = currentType() === 'video';
      const media = isVideo
        ? h('video', { src, preload: 'auto', playsinline: true, class: 'trim-video' })
        : h('audio', { src, preload: 'auto' });
      S.leave = () => media.pause();
      const r2 = (n) => Math.round(n * 100) / 100;
      const fmt2 = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
      const mergeCuts = (list) => {
        const out = [];
        for (const [a, b] of [...list].sort((p, q) => p[0] - q[0])) {
          const last = out[out.length - 1];
          if (last && a <= last[1] + 0.011) last[1] = Math.max(last[1], b);
          else out.push([a, b]);
        }
        return out;
      };

      // Pieces are the parts between split points. A deleted piece is covered by a cut.
      const st = {
        start: edit?.start ?? 0,
        end: edit?.end ?? total,
        cuts: mergeCuts((edit?.cuts || []).map((c) => [...c])),
        splits: [],
        fadeIn: edit?.fadeIn || 0,
        fadeOut: edit?.fadeOut || 0,
        selT: null, // a time inside the selected piece
        zoom: 1,
        view0: 0, // seconds at the left edge of the timeline
      };
      st.splits = [...new Set(st.cuts.flat().filter((t) => t > 0.02 && t < total - 0.02))].sort((a, b) => a - b);
      const undoStack = [];
      const redoStack = [];
      const snap = () => JSON.stringify({ start: st.start, end: st.end, cuts: st.cuts, splits: st.splits });
      const restoreSnap = (json) => Object.assign(st, JSON.parse(json));
      const remember = (before = snap()) => { undoStack.push(before); if (undoStack.length > 100) undoStack.shift(); redoStack.length = 0; };

      const pieces = () => {
        const bounds = [0, ...st.splits, total];
        const list = [];
        for (let i = 0; i < bounds.length - 1; i += 1) {
          const [a, b] = [bounds[i], bounds[i + 1]];
          if (b - a < 0.005) continue;
          const mid = (a + b) / 2;
          list.push({ a, b, n: list.length + 1, deleted: st.cuts.some(([x, y]) => mid >= x && mid <= y), trimmed: b <= st.start + 0.001 || a >= st.end - 0.001 });
        }
        return list;
      };
      const pieceAt = (t) => pieces().find((p) => t >= p.a && t < p.b) || null;
      const selected = () => (st.selT === null ? null : pieceAt(st.selT));

      const currentEdit = () => ({ start: r2(st.start), end: st.end >= total - 0.05 ? null : r2(st.end), cuts: st.cuts.map(([a, b]) => [r2(a), r2(b)]), fadeIn: st.fadeIn, fadeOut: st.fadeOut });
      const isUnchanged = () => st.start < 0.05 && st.end >= total - 0.05 && !st.cuts.length && !st.fadeIn && !st.fadeOut;
      const commit = () => {
        edit = isUnchanged() ? null : currentEdit();
        editTouched = true;
        updateCard();
        scheduleDraft();
      };

      // ---- elements
      const canvas = h('canvas', { class: 'tl-canvas', 'aria-label': 'Timeline. Tap to move the playhead and pick a piece. Drag to scroll, pinch or Ctrl + scroll to zoom. Drag the white handles to trim.' });
      const nav = h('canvas', { class: 'tl-nav', 'aria-label': 'Whole song. Tap or drag to jump there.' });
      const timeNow = h('b', { class: 'trim-now' }, '0:00.00');
      const info = h('span', { class: 'trim-info', role: 'status' });
      const guide = h('p', { class: 'trim-guide', role: 'status' });
      const pieceBar = h('div', { class: 'trim-piece' });
      const cutList = h('ul', { class: 'trim-cuts' });
      const startIn = input({ type: 'number', min: '0', step: '0.1', 'aria-label': 'Start (seconds)' });
      const endIn = input({ type: 'number', min: '0', step: '0.1', 'aria-label': 'End (seconds)' });
      const fadeSel = (value) => select([['0', 'None'], ['1', '1 s'], ['2', '2 s'], ['3', '3 s'], ['5', '5 s']], String(value));
      const fadeInSel = fadeSel(st.fadeIn);
      const fadeOutSel = fadeSel(st.fadeOut);
      const tbtn = (label, title, onclick, extra = {}) => h('button', { class: 'btn small', type: 'button', title, 'aria-label': title, onclick, ...extra }, label);
      const playBtn = tbtn(L('play', 'Play'), 'Play / pause (Space)', () => togglePlay(), { class: 'btn small primary' });
      const splitBtn = tbtn(L('split', 'Split'), 'Split at the playhead (S)', () => split(), { class: 'btn small tool-split' });
      const delBtn = tbtn(L('trash', 'Delete'), 'Delete the selected piece (Delete key)', () => toggleDelete());
      const undoBtn = tbtn(L('undo'), 'Undo (Ctrl+Z)', () => undo());
      const redoBtn = tbtn(L('redo'), 'Redo (Ctrl+Y)', () => redo());
      const zoomRange = h('input', { type: 'range', min: '0', max: '1000', value: '0', 'aria-label': 'Zoom the timeline' });

      // ---- geometry
      const RULER = 22;
      const FILM = isVideo ? 38 : 0;
      const W = () => canvas.clientWidth || 600;
      const maxZoom = () => Math.max(1, (total * 300) / W()); // up to 300 px per second
      const pps = () => (W() / total) * st.zoom;
      const clampView = () => { st.view0 = Math.min(Math.max(0, total - total / st.zoom), Math.max(0, st.view0)); };
      const X = (t) => (t - st.view0) * pps();
      const T = (x) => st.view0 + x / pps();
      const syncZoomRange = () => { zoomRange.value = String(Math.round((Math.log(st.zoom) / Math.log(maxZoom() || 1)) * 1000) || 0); };
      function zoomAt(z, x) {
        const t = T(x);
        st.zoom = Math.min(maxZoom(), Math.max(1, z));
        st.view0 = t - x / pps();
        clampView();
        syncZoomRange();
        draw();
      }
      const zoomAroundPlayhead = (z) => {
        const px = X(media.currentTime);
        zoomAt(z, px >= 0 && px <= W() ? px : W() / 2);
      };
      function showTime(t, follow = false) {
        const visible = total / st.zoom;
        if (follow ? X(t) > W() * 0.88 || X(t) < 0 : X(t) < 0 || X(t) > W()) {
          st.view0 = follow ? t - visible * 0.12 : t - visible / 2;
          clampView();
        }
      }
      function seek(t) {
        media.currentTime = Math.min(total, Math.max(0, t));
        showTime(media.currentTime);
        refresh();
      }

      // ---- filmstrip (video only): small pictures along the timeline
      const thumbs = [];
      let closed = false;
      async function makeThumbs() {
        const v = h('video', { src, muted: true, preload: 'auto', playsinline: true });
        const wait = (ev) => new Promise((resolve) => {
          const done = () => { clearTimeout(timer); v.removeEventListener(ev, done); resolve(); };
          const timer = setTimeout(done, 4000);
          v.addEventListener(ev, done);
        });
        if (v.readyState < 2) await wait('loadeddata');
        const n = Math.min(60, Math.max(8, Math.ceil(total / 4)));
        for (let i = 0; i < n && !closed; i += 1) {
          const t = ((i + 0.5) / n) * total;
          v.currentTime = t;
          await wait('seeked');
          if (!v.videoWidth) continue;
          const c = document.createElement('canvas');
          c.width = 96; c.height = 54;
          const k = Math.max(96 / v.videoWidth, 54 / v.videoHeight);
          c.getContext('2d').drawImage(v, (96 - v.videoWidth * k) / 2, (54 - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k);
          thumbs.push({ t, c });
          if (i % 4 === 3) draw();
        }
        v.removeAttribute('src');
        v.load();
        draw();
      }

      // ---- drawing
      const sizeCanvas = (c) => {
        const dpr = Math.min(2, devicePixelRatio || 1);
        const w = c.clientWidth || 600;
        const hh = c.clientHeight || 100;
        if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
        const g = c.getContext('2d');
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        return [g, w, hh];
      };
      const rr = (g, x, y, w, hh, r) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, Math.max(0, w), hh, r); else g.rect(x, y, Math.max(0, w), hh); };
      const peakBetween = (t0, t1) => {
        const n = peaks.length;
        const i0 = Math.max(0, Math.floor((t0 / total) * n));
        const i1 = Math.min(n, Math.max(i0 + 1, Math.ceil((t1 / total) * n)));
        let m = 0;
        for (let i = i0; i < i1; i += 1) if (peaks[i] > m) m = peaks[i];
        return m;
      };

      function draw() {
        clampView();
        const [g, w, hgt] = sizeCanvas(canvas);
        const p = pps();
        const list = pieces();
        const sel = selected();
        const now = media.currentTime;
        g.fillStyle = '#070a16';
        g.fillRect(0, 0, w, hgt);

        // ruler
        g.fillStyle = '#0d1328';
        g.fillRect(0, 0, w, RULER);
        const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * p >= 64) || 600;
        const minor = step / 5;
        g.font = '600 10px DM Sans, sans-serif';
        g.textBaseline = 'middle';
        for (let k = Math.floor(st.view0 / minor); k * minor <= T(w); k += 1) {
          const x = X(k * minor);
          const major = k % 5 === 0;
          g.fillStyle = major ? '#8f9cb9' : '#3a4767';
          g.fillRect(Math.round(x), RULER - (major ? 9 : 4), 1, major ? 9 : 4);
          if (major) {
            const t = k * minor;
            const label = step < 1 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}` : `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
            g.fillText(label, x + 3, 8);
          }
        }

        // pieces (clip boxes)
        const y0 = RULER + 6;
        const th = hgt - y0 - 6;
        for (const pc of list) {
          const xa = X(pc.a);
          const xb = X(pc.b);
          if (xb < 0 || xa > w) continue;
          g.fillStyle = pc.deleted ? '#2a0f18' : '#121c45';
          rr(g, xa + 1, y0, xb - xa - 2, th, 6);
          g.fill();
        }

        // filmstrip
        if (FILM && thumbs.length) {
          g.save();
          g.beginPath();
          g.rect(0, y0, w, FILM);
          g.clip();
          const tw = (FILM * 16) / 9;
          const tileDur = tw / p;
          for (let k = Math.max(0, Math.floor(st.view0 / tileDur)); k * tileDur < Math.min(total, T(w)); k += 1) {
            const mid = (k + 0.5) * tileDur;
            let best = thumbs[0];
            for (const th2 of thumbs) if (Math.abs(th2.t - mid) < Math.abs(best.t - mid)) best = th2;
            g.drawImage(best.c, X(k * tileDur), y0, tw, FILM);
          }
          g.restore();
        }

        // waveform, one bar per pixel column
        const wy = y0 + FILM;
        const wh = th - FILM;
        const mid = wy + wh / 2;
        let pi = 0;
        for (let x = 0; x < w; x += 1) {
          const t0 = T(x);
          if (t0 >= total) break;
          if (t0 < 0) continue;
          while (pi < list.length - 1 && t0 >= list[pi].b) pi += 1;
          const pc = list[pi];
          const kept = t0 >= st.start && t0 <= st.end && !pc.deleted;
          g.fillStyle = kept ? (sel === pc ? '#8fb0ff' : '#5b86ff') : pc.deleted ? '#8a3a4c' : '#2d3754';
          const bh = Math.max(1, peakBetween(t0, T(x + 1)) * (wh - 8));
          g.fillRect(x, mid - bh / 2, 1, bh);
        }

        // deleted pieces: stripes + label
        for (const pc of list) {
          if (!pc.deleted) continue;
          const xa = X(pc.a);
          const xb = X(pc.b);
          if (xb < 0 || xa > w) continue;
          g.save();
          rr(g, xa + 1, y0, xb - xa - 2, th, 6);
          g.clip();
          g.fillStyle = 'rgba(20,4,10,.45)';
          g.fillRect(xa, y0, xb - xa, th);
          g.strokeStyle = 'rgba(255,110,130,.35)';
          g.lineWidth = 2;
          for (let s = xa - th; s < xb; s += 12) { g.beginPath(); g.moveTo(s, y0 + th); g.lineTo(s + th, y0); g.stroke(); }
          if (xb - xa > 70) {
            g.fillStyle = '#ffc4cc';
            g.font = '700 11px DM Sans, sans-serif';
            g.fillText('Deleted', Math.max(xa, 0) + 8, y0 + 12);
          }
          g.restore();
        }

        // trimmed-off ends
        g.fillStyle = 'rgba(5,5,16,.7)';
        if (X(st.start) > 0) g.fillRect(0, y0, X(st.start), th);
        if (X(st.end) < w) g.fillRect(X(st.end), y0, w - X(st.end), th);

        // split lines
        g.fillStyle = 'rgba(255,255,255,.55)';
        for (const s of st.splits) { const x = X(s); if (x >= 0 && x <= w) g.fillRect(Math.round(x) - 1, y0 - 3, 2, th + 6); }

        // selected piece outline
        if (sel) {
          g.strokeStyle = '#ffffff';
          g.lineWidth = 2;
          rr(g, X(sel.a) + 2, y0 + 1, X(sel.b) - X(sel.a) - 4, th - 2, 6);
          g.stroke();
        }

        // trim handles
        for (const [t, side] of [[st.start, 1], [st.end, -1]]) {
          const x = X(t);
          if (x < -12 || x > w + 12) continue;
          g.fillStyle = '#ffffff';
          rr(g, side > 0 ? x : x - 11, y0, 11, th, 4);
          g.fill();
          g.fillStyle = '#7d8bab';
          const gx = side > 0 ? x + 4 : x - 7;
          g.fillRect(gx, y0 + th / 2 - 8, 1.5, 16);
          g.fillRect(gx + 3, y0 + th / 2 - 8, 1.5, 16);
        }

        // playhead
        const px = X(now);
        if (px >= -2 && px <= w + 2) {
          g.fillStyle = '#ffd36b';
          g.fillRect(Math.round(px) - 1, 0, 2, hgt);
          g.beginPath();
          g.moveTo(px - 6, 0);
          g.lineTo(px + 6, 0);
          g.lineTo(px, 8);
          g.fill();
        }
        timeNow.textContent = `${fmt2(now)} / ${fmt2(total)}`;
        drawNav(list);
      }

      // the whole song in one strip, with the zoomed-in window marked
      function drawNav(list) {
        const [g, w, hgt] = sizeCanvas(nav);
        g.fillStyle = '#070a16';
        g.fillRect(0, 0, w, hgt);
        let pi = 0;
        for (let x = 0; x < w; x += 1) {
          const t0 = (x / w) * total;
          while (pi < list.length - 1 && t0 >= list[pi].b) pi += 1;
          const kept = t0 >= st.start && t0 <= st.end && !list[pi].deleted;
          g.fillStyle = kept ? '#4565c9' : list[pi].deleted ? '#6e2d3c' : '#262f48';
          const bh = Math.max(1, peakBetween(t0, ((x + 1) / w) * total) * (hgt - 6));
          g.fillRect(x, hgt / 2 - bh / 2, 1, bh);
        }
        if (st.zoom > 1.01) {
          const a = (st.view0 / total) * w;
          const b = ((st.view0 + total / st.zoom) / total) * w;
          g.fillStyle = 'rgba(255,255,255,.12)';
          g.fillRect(a, 0, b - a, hgt);
          g.strokeStyle = '#ffffff';
          g.lineWidth = 1.5;
          g.strokeRect(a + 0.75, 0.75, b - a - 1.5, hgt - 1.5);
        }
        g.fillStyle = '#ffd36b';
        g.fillRect((media.currentTime / total) * w - 1, 0, 2, hgt);
      }

      function refresh() {
        startIn.value = st.start.toFixed(1);
        endIn.value = st.end.toFixed(1);
        const map = editMap(currentEdit(), total);
        info.textContent = `Final length ${formatDuration(map ? map.length : total)}${map && total - map.length >= 0.1 ? ` · ${(total - map.length).toFixed(1)} s removed` : ''}`;
        const sel = selected();
        setL(delBtn, sel?.deleted ? 'reset' : 'trash', sel?.deleted ? 'Restore' : 'Delete');
        delBtn.disabled = !sel;
        undoBtn.disabled = !undoStack.length;
        redoBtn.disabled = !redoStack.length;

        // what to do next, in plain words
        if (sel) {
          guide.textContent = sel.deleted
            ? 'This piece is deleted — it will be skipped. Press Restore to bring it back.'
            : 'Piece selected (white box). Press Delete to remove it, or Play piece to hear it first.';
        } else if (st.splits.length) {
          guide.textContent = 'Now tap the piece you want to remove (it gets a white box), then press Delete. Zoom in to place splits exactly.';
        } else {
          guide.textContent = 'To remove a part in the middle: tap the timeline where that part starts → Split. Tap where it ends → Split. Then tap the piece in between → Delete.';
        }
        pieceBar.replaceChildren(...(sel ? [
          h('span', {}, h('b', {}, `Piece ${sel.n}`), ` ${fmt(sel.a)} → ${fmt(sel.b)} · ${(sel.b - sel.a).toFixed(1)} s`),
          tbtn(L('play', 'Play piece'), 'Play only this piece', () => playOnly(sel)),
          tbtn(L(sel.deleted ? 'reset' : 'trash', sel.deleted ? 'Restore' : 'Delete'), sel.deleted ? 'Restore this piece' : 'Delete this piece', () => toggleDelete(), { class: `btn small${sel.deleted ? '' : ' danger'}` }),
          sel.deleted ? null : tbtn('Keep only this', 'Trim everything outside this piece', () => keepOnly(sel)),
          tbtn(L('x'), 'Deselect', () => { st.selT = null; refresh(); }),
        ].filter(Boolean) : []));
        pieceBar.hidden = !sel;
        cutList.replaceChildren(...st.cuts.map((c) => h('li', {},
          `Deleted ${fmt(c[0])} – ${fmt(c[1])}`,
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Restore this part', title: 'Restore', html: icon('close'), onclick: () => { remember(); restoreRange(c[0], c[1]); commit(); refresh(); } }))));
        draw();
      }

      // ---- editing actions
      function split() {
        const t = r2(media.currentTime);
        if (t < 0.1 || t > total - 0.1) return toast('Tap the timeline to move the yellow playhead first.');
        if (st.splits.some((s) => Math.abs(s - t) < 0.05)) return toast('There is already a split here.');
        remember();
        st.splits = [...st.splits, t].sort((a, b) => a - b);
        st.selT = null;
        commit();
        refresh();
      }
      const restoreRange = (a, b) => {
        st.cuts = st.cuts.flatMap(([x, y]) => [[x, Math.min(y, a)], [Math.max(x, b), y]]).filter(([x, y]) => y - x > 0.01);
      };
      function toggleDelete() {
        const sel = selected();
        if (!sel) return toast('Tap a piece on the timeline first.');
        const before = snap();
        if (sel.deleted) restoreRange(sel.a, sel.b);
        else {
          st.cuts = mergeCuts([...st.cuts, [sel.a, sel.b]]);
          const map = editMap(currentEdit(), total);
          if (!map || map.length < 0.3) {
            restoreSnap(before);
            return toast('That would delete everything. Keep at least one piece.');
          }
        }
        remember(before);
        commit();
        refresh();
      }
      function keepOnly(sel) {
        remember();
        st.start = sel.a;
        st.end = sel.b;
        commit();
        seek(sel.a);
      }
      function undo() {
        if (!undoStack.length) return;
        redoStack.push(snap());
        restoreSnap(undoStack.pop());
        commit();
        refresh();
      }
      function redo() {
        if (!redoStack.length) return;
        undoStack.push(snap());
        restoreSnap(redoStack.pop());
        commit();
        refresh();
      }

      // ---- playback (skips deleted parts, applies fades)
      let raf = 0;
      let only = null; // [a, b] while playing a single piece
      const loop = () => {
        const t = media.currentTime;
        if (only) {
          if (t >= only[1] - 0.02) { media.pause(); media.currentTime = only[0]; }
        } else {
          const map = editMap(currentEdit(), total);
          if (map && !media.paused) {
            const jump = map.jump(t);
            if (jump === 'end') { media.pause(); media.currentTime = map.start; }
            else if (jump !== null) media.currentTime = jump;
            media.volume = map.gain(media.currentTime);
          }
        }
        if (!media.paused) showTime(media.currentTime, true);
        draw();
        if (!media.paused) raf = requestAnimationFrame(loop);
      };
      function togglePlay() {
        if (!media.paused) return media.pause();
        only = null;
        const map = editMap(currentEdit(), total);
        if (map && (media.currentTime < map.start || media.currentTime >= map.end - 0.05)) media.currentTime = map.start;
        media.play().catch(() => {});
      }
      function playOnly(pc) {
        only = [pc.a, pc.b];
        media.volume = 1;
        media.currentTime = pc.a;
        media.play().catch(() => {});
      }
      media.addEventListener('play', () => { setL(playBtn, 'pause', 'Pause'); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); });
      media.addEventListener('pause', () => { setL(playBtn, 'play', 'Play'); only = null; media.volume = 1; draw(); });
      media.addEventListener('seeked', () => { if (media.paused) draw(); });
      if (isVideo) media.addEventListener('click', togglePlay);

      // ---- touch / mouse on the timeline
      const pointers = new Map();
      let gesture = null;
      const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, local(e));
        if (pointers.size === 2) {
          const [p1, p2] = [...pointers.values()];
          gesture = { kind: 'pinch', dist: Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1, zoom: st.zoom };
          return;
        }
        const { x, y } = local(e);
        const grab = e.pointerType === 'touch' ? 22 : 14;
        const ds = x - X(st.start);
        const de = X(st.end) - x;
        const onStart = ds > -grab / 2 && ds < grab;
        const onEnd = de > -grab / 2 && de < grab;
        if (y < RULER) { gesture = { kind: 'scrub' }; seek(T(x)); } else if (onStart || onEnd) {
          gesture = { kind: 'handle', which: onStart && (!onEnd || Math.abs(ds) <= Math.abs(de)) ? 'start' : 'end', before: snap() };
        } else gesture = { kind: 'tap', x0: x, view0: st.view0 };
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId) || !gesture) return;
        pointers.set(e.pointerId, local(e));
        const { x } = local(e);
        if (gesture.kind === 'pinch' && pointers.size === 2) {
          const [p1, p2] = [...pointers.values()];
          zoomAt(gesture.zoom * (Math.hypot(p1.x - p2.x, p1.y - p2.y) / gesture.dist), (p1.x + p2.x) / 2);
        } else if (gesture.kind === 'scrub') seek(T(x));
        else if (gesture.kind === 'handle') {
          let t = Math.min(total, Math.max(0, T(x)));
          for (const c of [media.currentTime, ...st.splits]) if (Math.abs(X(c) - x) < 8) t = c; // snap like a magnet
          if (gesture.which === 'start') st.start = Math.min(t, st.end - 0.3);
          else st.end = Math.max(t, st.start + 0.3);
          if (x < 20) st.view0 -= 6 / pps(); // drag past the edge: scroll
          if (x > W() - 20) st.view0 += 6 / pps();
          refresh();
        } else if (gesture.kind === 'tap' || gesture.kind === 'pan') {
          if (Math.abs(x - gesture.x0) > 6) gesture.kind = 'pan';
          if (gesture.kind === 'pan') { st.view0 = gesture.view0 - (x - gesture.x0) / pps(); draw(); }
        }
      });
      const endPointer = (e) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.delete(e.pointerId);
        if (!gesture) return;
        if (gesture.kind === 'pinch') { if (!pointers.size) gesture = null; return; }
        if (gesture.kind === 'tap' && e.type === 'pointerup') {
          const t = T(local(e).x);
          st.selT = t >= 0 && t <= total ? t : null;
          seek(t);
        }
        if (gesture.kind === 'handle' && snap() !== gesture.before) { remember(gesture.before); commit(); }
        gesture = null;
        refresh();
      };
      canvas.addEventListener('pointerup', endPointer);
      canvas.addEventListener('pointercancel', endPointer);
      canvas.addEventListener('wheel', (e) => {
        const { x } = local(e);
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          zoomAt(st.zoom * Math.exp(-e.deltaY * 0.01), x);
        } else if (st.zoom > 1.01 && (Math.abs(e.deltaX) > 0 || Math.abs(e.deltaY) > 0)) {
          e.preventDefault();
          st.view0 += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / pps();
          draw();
        }
      }, { passive: false });

      // the overview strip: tap or drag to jump there
      const navTo = (e) => {
        const r = nav.getBoundingClientRect();
        const t = ((e.clientX - r.left) / r.width) * total;
        st.view0 = t - total / st.zoom / 2;
        clampView();
        if (st.zoom <= 1.01) seek(t);
        else draw();
      };
      nav.addEventListener('pointerdown', (e) => { nav.setPointerCapture(e.pointerId); navTo(e); });
      nav.addEventListener('pointermove', (e) => { if (nav.hasPointerCapture(e.pointerId)) navTo(e); });

      zoomRange.addEventListener('input', () => zoomAroundPlayhead(maxZoom() ** (Number(zoomRange.value) / 1000)));

      const nudge = (d) => seek(media.currentTime + d);
      const setFromInput = (which, el) => el.addEventListener('change', () => {
        const v = Math.min(total, Math.max(0, Number(el.value) || 0));
        remember();
        if (which === 'start') st.start = Math.min(v, st.end - 0.3);
        else st.end = Math.max(v, st.start + 0.3);
        commit();
        refresh();
      });
      setFromInput('start', startIn);
      setFromInput('end', endIn);
      fadeInSel.addEventListener('change', () => { st.fadeIn = Number(fadeInSel.value); commit(); refresh(); });
      fadeOutSel.addEventListener('change', () => { st.fadeOut = Number(fadeOutSel.value); commit(); refresh(); });

      const panel = h('div', { class: 'trim-panel', tabindex: '0' });
      panel.addEventListener('keydown', (e) => {
        if (e.target.closest('input, select, textarea')) return;
        const k = e.key.toLowerCase();
        const mod = e.ctrlKey || e.metaKey;
        let used = true;
        if (k === ' ') togglePlay();
        else if (k === 's' && !mod) split();
        else if (k === 'delete' || k === 'backspace') toggleDelete();
        else if (k === 'arrowleft') nudge(e.shiftKey ? -1 : -0.1);
        else if (k === 'arrowright') nudge(e.shiftKey ? 1 : 0.1);
        else if (mod && k === 'z') (e.shiftKey ? redo : undo)();
        else if (mod && k === 'y') redo();
        else if (k === '+' || k === '=') zoomAroundPlayhead(st.zoom * 1.6);
        else if (k === '-') zoomAroundPlayhead(st.zoom / 1.6);
        else used = false;
        if (used) e.preventDefault();
      });

      panel.append(...[
        h('div', { class: 'trim-head' }, h('b', {}, L('scissors', 'Trim & cut')), info),
        isVideo ? media : null,
        h('div', { class: 'trim-bar' },
          playBtn,
          h('span', { class: 'trim-nudge' },
            tbtn(L('left'), 'Move playhead back 0.1 s (←)', () => nudge(-0.1)),
            timeNow,
            tbtn(L('right'), 'Move playhead forward 0.1 s (→)', () => nudge(0.1))),
          h('span', { class: 'trim-zoom' },
            tbtn(L('zoomout'), 'Zoom out (-)', () => zoomAroundPlayhead(st.zoom / 1.6)),
            zoomRange,
            tbtn(L('zoomin'), 'Zoom in (+)', () => zoomAroundPlayhead(st.zoom * 1.6)),
            tbtn(L('fit', 'Fit'), 'Show the whole song', () => zoomAt(1, 0)))),
        canvas,
        nav,
        h('div', { class: 'trim-bar' },
          splitBtn,
          delBtn,
          undoBtn,
          redoBtn,
          tbtn(L('trimstart', 'Start here'), 'Cut away everything before the playhead', () => { if (media.currentTime < st.end - 0.3) { remember(); st.start = media.currentTime; commit(); refresh(); } }),
          tbtn(L('trimend', 'End here'), 'Cut away everything after the playhead', () => { if (media.currentTime > st.start + 0.3) { remember(); st.end = media.currentTime; commit(); refresh(); } })),
        guide,
        pieceBar,
        cutList,
        h('details', { class: 'trim-more' },
          h('summary', {}, 'Exact times, fades & shortcuts'),
          h('div', { class: 'trim-grid' },
            h('label', {}, 'Start (s)', startIn),
            h('label', {}, 'End (s)', endIn),
            h('label', {}, 'Fade in', fadeInSel),
            h('label', {}, 'Fade out', fadeOutSel)),
          h('p', { class: 'hint' }, 'Keyboard: Space play/pause · S split · Delete remove piece · ← → move 0.1 s (Shift: 1 s) · + − zoom · Ctrl+Z undo. Mouse: Ctrl + scroll to zoom, scroll to move along. Phone: pinch to zoom, drag to move along.')),
        h('div', { class: 'form-actions' },
          h('button', {
            class: 'btn small danger', type: 'button',
            onclick: () => {
              remember();
              Object.assign(st, { start: 0, end: total, cuts: [], splits: [], fadeIn: 0, fadeOut: 0, selT: null });
              fadeInSel.value = '0';
              fadeOutSel.value = '0';
              commit();
              refresh();
              toast('Back to the original recording');
            },
          }, 'Undo all edits'),
          h('button', { class: 'btn small', type: 'button', onclick: () => { closed = true; media.pause(); S.leave = null; intro(); } }, 'Done')),
        h('p', { class: 'hint' }, 'Nothing is deleted from your file — edits are saved when you press Publish / Save changes.'),
        isVideo ? null : media,
      ].filter(Boolean));
      wrap.replaceChildren(panel);
      new ResizeObserver(() => { syncZoomRange(); draw(); }).observe(canvas);
      refresh();
      if (isVideo) makeThumbs().catch(() => {});
    }

    intro();
    return wrap;
  }

  // Karaoke timing: play the track and tap as each line starts.
  function syncTool() {
    if (!S.features.syncedLyrics) return null;
    const wrap = h('div', { class: 'sync-tool' });
    const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

    const autoStatus = h('p', { class: 'hint', role: 'status' });

    // ✨ Listen to the recording (free, in this browser) and line the lyrics up automatically.
    let listenTimer = 0;
    // Language of the song (remembered). Pick Español for Spanish and Spanglish songs.
    const savedLang = localStorage.getItem('sa_asr_lang');
    const langPick = select([['english', 'English'], ['spanish', 'Español'], ['mixed', 'Mixed / not sure (tries both)']], ['english', 'spanish', 'mixed'].includes(savedLang) ? savedLang : 'mixed', { 'aria-label': 'Song language' });
    langPick.addEventListener('change', () => { try { localStorage.setItem('sa_asr_lang', langPick.value); } catch { /* ignore */ } });
    async function autoRun(mode) {
      const src = mediaFile.files[0] || localMediaUrl || track?.mediaUrl;
      if (!src) return toast('Choose the audio or video file first.');
      const buttons = wrap.querySelectorAll('button');
      buttons.forEach((b) => { b.disabled = true; });
      const say = (text) => { autoStatus.textContent = text; };
      say('Getting ready…');
      try {
        const { transcribe, alignLines, wordsToLines } = await autoLyrics();
        const listen = (language) => transcribe(src, (p) => {
          if (p.stage === 'download') say(`Downloading the listening tool… ${p.pct !== null && p.pct !== undefined ? `${p.pct}%` : `${p.mb} MB`} (only the first time per language setting, about 80 MB)`);
          if (p.stage === 'decode') say('Reading the recording…');
          if (p.stage === 'listen') {
            clearInterval(listenTimer);
            const started = Date.now();
            const how = p.device === 'webgpu' ? 'fast mode' : 'normal mode';
            const tick = () => say(`🎧 Listening to ${formatDuration(p.seconds)} of music (${how})… ${formatDuration((Date.now() - started) / 1000)} so far. You can keep editing — just keep this tab open.`);
            tick();
            listenTimer = setInterval(tick, 1000);
          }
        }, language);
        const lines = lyrics.value.split(/\r?\n/);
        const lyricWordCount = lines.join(' ').split(/\s+/).filter(Boolean).length;
        // How good a listen was: matched lines if lyrics exist, otherwise words heard.
        // different words heard (a stuck loop repeats the same few, so it scores low)
        const variety = (h) => new Set(h.words.map((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, ''))).size;
        const score = (h) => (mode === 'align' ? alignLines(lines, h.words, h.duration).matched * 1000 : 0) + variety(h);
        const first = langPick.value === 'mixed' ? 'spanish' : langPick.value;
        let heard = await listen(first);
        const weak = heard.words.length < Math.max(12, (mode === 'align' ? lyricWordCount : 40) * 0.35);
        if (langPick.value === 'mixed' || weak) {
          const other = first === 'spanish' ? 'english' : 'spanish';
          say(`Trying ${other === 'spanish' ? 'Spanish' : 'English'} too, to catch more words…`);
          const second = await listen(other);
          if (score(second) > score(heard)) heard = second;
        }
        if (!heard.words.length) throw new Error("Couldn't make out the words over the beat. Try another Song language, or tap along");
        if (mode === 'write') {
          const result = wordsToLines(heard.words);
          lyrics.value = result.lines.join(String.fromCharCode(10));
          timing = result.timing;
          lineEnds = result.ends || null;
          timingTouched = true;
          intro();
          say(`✨ Wrote ${result.lines.length} lines and synced them. Read them through and fix any wrong words — the timing stays.`);
        } else {
          const result = alignLines(lines, heard.words, heard.duration);
          timing = result.timing;
          lineEnds = result.ends;
          timingTouched = true;
          intro();
          say(result.matched === result.total
            ? `✨ Synced all ${result.total} lines! Press “Synced — edit timing” to play it back and fix any line if needed.`
            : `✨ Synced! ${result.matched} of ${result.total} lines were heard clearly; the others were placed in between. Press “Synced — edit timing” to check and fix them.`);
        }
        scheduleDraft();
        toast('Lyrics synced — press Save to keep them');
      } catch (error) {
        console.warn(error);
        intro();
        say(`Auto-sync didn't work: ${error.message || error}. You can still tap along with “Sync lyrics to the music”.`);
      } finally {
        clearInterval(listenTimer);
        wrap.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    }

    function intro() {
      const hasLyrics = lyrics.value.trim().length > 0;
      // Two ways: the system writes AND syncs the lyrics, or he writes them and the system syncs.
      wrap.replaceChildren(
        h('div', { class: 'sync-choices' },
          h('button', {
            class: 'sync-choice', type: 'button',
            onclick: () => {
              if (hasLyrics && !confirm('Replace the lyrics in the box with what the system hears? (Your current lyrics will be overwritten.)')) return;
              autoRun('write');
            },
          }, h('b', {}, '✨ Write & sync for me'), h('span', {}, 'The system listens, writes the lyrics and syncs them. You just fix any wrong words.')),
          h('button', {
            class: `sync-choice${hasLyrics ? ' recommended' : ''}`, type: 'button', disabled: !hasLyrics,
            onclick: () => autoRun('align'),
          }, h('b', {}, '🎯 Sync my lyrics'), h('span', {}, hasLyrics ? 'You wrote the lyrics: the system lines each one up with your voice. Most accurate.' : 'Type or paste your lyrics in the box above first.'))),
        h('div', { class: 'form-actions', style: 'margin-top:10px' },
          h('label', { class: 'lang-pick', style: 'margin:0' }, h('span', {}, 'Song language'), langPick),
          hasLyrics ? h('button', { class: 'btn small', type: 'button', onclick: build }, timing ? '✓ Synced — edit timing' : '🎤 Sync by tapping') : null),
        h('p', { class: 'hint' }, 'Free and private: it listens right here in your browser. A 3-minute song takes about 1–3 minutes; you can keep editing meanwhile.'),
        autoStatus,
      );
    }
    lyrics.addEventListener('input', () => { if (!wrap.querySelector('.sync-panel')) intro(); });

    function build() {
      const src = localMediaUrl || track?.mediaUrl;
      if (!src) return toast('Choose the audio or video file first.');
      const lines = lyrics.value.split(/\r?\n/);
      if (!lines.some((l) => l.trim())) return toast('Write the lyrics first.');
      if (!timing || timing.length !== lines.length) timing = lines.map(() => null);
      const nextIndex = (from) => {
        for (let i = from; i < lines.length; i += 1) if (lines[i].trim()) return i;
        return -1;
      };
      let next = nextIndex(0);
      while (next >= 0 && timing[next] !== null) next = nextIndex(next + 1);

      const audio = h('audio', { src, controls: true, preload: 'auto' });
      const list = h('ol', { class: 'sync-lines' });
      const status = h('p', { class: 'hint', role: 'status' });

      function draw() {
        list.replaceChildren(...lines.map((line, i) => h('li', {
          class: [i === next ? 'next' : '', line.trim() ? '' : 'blank'].join(' ').trim(),
          'data-i': String(i),
          title: line.trim() ? 'Click to fix this line: it plays from just before it, then press TAP when the line starts' : null,
          onclick: () => {
            if (!line.trim()) return;
            // Select this line and play from a moment before it, so TAP can re-time it.
            next = i;
            const from = timing[i] !== null ? Math.max(0, timing[i] - 2) : audio.currentTime;
            audio.currentTime = from;
            audio.play().catch(() => {});
            draw();
          },
        }, h('span', { class: 't' }, timing[i] === null ? '–:––' : fmt(timing[i])), h('span', {}, line || ' '))));
        const total = lines.filter((l) => l.trim()).length;
        const done = timing.filter((t) => t !== null).length;
        status.textContent = next < 0 ? `All ${total} lines timed. Press Publish / Save to keep it.` : `${done} of ${total} lines timed. Next: “${lines[next].trim()}”`;
        list.querySelector('.next')?.scrollIntoView({ block: 'nearest' });
      }

      function tap() {
        if (next < 0) next = nextIndex(0); // everything timed already: start over from the top
        if (next < 0) return;
        if (audio.paused) audio.play().catch(() => {});
        timing[next] = Math.round(audio.currentTime * 100) / 100;
        if (lineEnds) lineEnds[next] = null; // its old end time may no longer fit; the site estimates it
        timingTouched = true;
        next = nextIndex(next + 1);
        draw();
      }

      function undo() {
        let last = -1;
        timing.forEach((t, i) => { if (t !== null && (next < 0 || i < next)) last = i; });
        if (last < 0) return;
        audio.currentTime = Math.max(0, timing[last] - 2);
        timing[last] = null;
        timingTouched = true;
        next = last;
        draw();
      }

      // Highlight the line that is playing, to check the timing.
      audio.addEventListener('timeupdate', () => {
        let playing = -1;
        timing.forEach((t, i) => { if (t !== null && t <= audio.currentTime + 0.1) playing = i; });
        list.querySelectorAll('li').forEach((li) => li.classList.toggle('playing', Number(li.dataset.i) === playing));
      });

      const panel = h('div', {
        class: 'sync-panel', tabindex: '0',
        onkeydown: (event) => {
          if (event.target.tagName === 'AUDIO') return;
          if (event.code === 'Space' || event.key === 'Enter') {
            event.preventDefault();
            tap();
          }
        },
      },
      h('p', { class: 'hint' }, 'Press ▶ then hit TAP (or the Space bar) the moment each line starts. To fix one line: click it (it plays from just before), then TAP when the line starts.'),
      audio,
      h('div', { class: 'form-actions' },
        h('button', { class: 'btn primary', type: 'button', onclick: tap }, 'TAP — next line'),
        h('button', { class: 'btn small', type: 'button', onclick: undo }, 'Undo'),
        h('button', {
          class: 'btn small', type: 'button',
          onclick: () => {
            timing = lines.map(() => null);
            timingTouched = true;
            next = nextIndex(0);
            audio.currentTime = 0;
            draw();
          },
        }, 'Start over'),
        h('button', {
          class: 'btn small danger', type: 'button',
          onclick: () => {
            timing = null;
            timingTouched = true;
            intro();
            toast('Sync removed (saved when you press Save)');
          },
        }, 'Remove sync'),
        h('button', { class: 'btn small', type: 'button', onclick: intro }, 'Close')),
      status, list);
      wrap.replaceChildren(panel);
      draw();
      panel.focus();
    }

    intro();
    return wrap;
  }

  function waveTools() {
    if (!track || track.waveform) return null;
    if (!S.features.waveform) return h('p', { class: 'hint' }, `Waveform: ${MIGRATION_HINT}`);
    const note = h('p', { class: 'hint', role: 'status' });
    const button = h('button', {
      class: 'btn small', type: 'button', style: 'margin-top:12px',
      onclick: async () => {
        button.disabled = true;
        note.textContent = 'Reading the audio…';
        const ok = await makeWaveform(track);
        note.textContent = ok ? 'Waveform added.' : 'Could not read this file in your browser. Try Chrome or Edge.';
        button.hidden = ok;
        button.disabled = false;
      },
    }, 'Create waveform');
    return h('div', {}, button, note);
  }

  showMedia(track?.mediaUrl, track?.mediaType);
  updateCard();
  // Older video without a cover: offer one made from the video (saved with the next save).
  if (track?.mediaType === 'video' && !track.coverUrl) {
    autoCover(track.mediaUrl).then((blob) => blob && !cover.hasOwnImage() && cover.setAuto(blob));
  }
  for (const type of ['input', 'change', 'click', 'pointerup']) form.addEventListener(type, scheduleDraft);
  // A song made in the Music Studio arrives here ready to publish.
  if (isNew && S.pendingMedia) {
    const file = S.pendingMedia;
    S.pendingMedia = null;
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      mediaFile.files = dt.files;
      queueMicrotask(() => mediaFile.dispatchEvent(new Event('change')));
    } catch { toast('Choose the exported song file to upload it.'); }
  }
  return h('div', { class: 'editor' }, form, previewCol);
}

// --------------------------------------------------------------- albums
views.albums = (editId) => {
  if (editId === 'new') return albumEditor(null);
  if (editId && S.albums.some((a) => a.id === editId)) return albumEditor(S.albums.find((a) => a.id === editId));
  const root = h('div', {}, head('Albums', 'Group tracks into collections. Albums appear on the site once they have a published track.',
    h('button', { class: 'btn primary', type: 'button', html: icon('plus'), onclick: () => openTab('albums', 'new') }, 'New album')));
  if (!S.albums.length) {
    root.append(h('p', { class: 'empty' }, 'No albums yet.'));
    return root;
  }
  root.append(h('div', { class: 'panel' }, h('ul', { class: 'list' }, ...S.albums.map((a) => {
    const count = S.tracks.filter((t) => t.album?.id === a.id).length;
    return h('li', { class: 'row' }, thumb(a),
      h('div', {}, h('div', { class: 'row-title' }, a.title), h('div', { class: 'row-sub' }, plural(count, 'track'), a.releaseDate ? ` · ${formatDate(a.releaseDate)}` : '')),
      h('div', { class: 'row-actions' },
        h('button', { class: 'btn small', type: 'button', html: icon('edit'), onclick: () => openTab('albums', a.id) }, 'Edit'),
        h('button', { class: 'btn small danger', type: 'button', html: icon('trash'), onclick: () => deleteAlbum(a) }, 'Delete')));
  }))));
  return root;
};

async function deleteAlbum(album) {
  if (!confirm(`Delete the album “${album.title}”? Its tracks stay on the site — they just won't be in an album.`)) return;
  try {
    await api(`/api/studio/albums/${album.id}`, { method: 'DELETE' });
    S.albums = S.albums.filter((a) => a.id !== album.id);
    await refreshTracks();
    toast('Album deleted');
    openTab('albums');
  } catch (e) {
    toast(e.message);
  }
}

function albumEditor(album) {
  const title = input({ maxlength: 120, value: album?.title || '', required: true });
  const description = textarea({ maxlength: 2000 }, album?.description);
  const releaseDate = input({ type: 'date', value: album?.releaseDate || '' });
  const cover = imagePicker({ label: 'Album cover', currentUrl: album?.coverUrl, hint: 'If empty, the first track cover is used.' });
  const status = h('p', { class: 'status', role: 'status' });

  async function save() {
    if (!title.value.trim()) return setStatus(status, 'Please add an album title.', 'error');
    setStatus(status, 'Saving…');
    try {
      const body = { title: title.value, description: description.value, releaseDate: releaseDate.value };
      const coverPath = await imageValue(cover, 'album');
      if (coverPath !== undefined) body.coverPath = coverPath;
      const saved = album
        ? await api(`/api/studio/albums/${album.id}`, { method: 'PATCH', body })
        : await api('/api/studio/albums', { method: 'POST', body });
      S.albums = await api('/api/studio/albums');
      await refreshTracks();
      toast('Album saved');
      openTab('albums', saved.id);
    } catch (e) {
      setStatus(status, e.message, 'error');
    }
  }

  const root = h('div', {},
    h('form', { class: 'panel', onsubmit: (e) => { e.preventDefault(); save(); } },
      h('h2', {}, album ? 'Edit album' : 'New album'),
      field('Album title *', title),
      field('Description', description, { optional: true }),
      field('Release date', releaseDate, { optional: true }),
      cover.el,
      h('div', { class: 'form-actions' },
        h('button', { class: 'btn primary', type: 'submit' }, 'Save album'),
        album ? h('a', { class: 'btn', href: `/album/${album.id}`, target: '_blank', html: icon('eye') }, 'View') : null,
        h('button', { class: 'btn', type: 'button', onclick: () => openTab('albums') }, 'Back')),
      status,
    ),
  );
  if (album) root.append(albumTracks(album));
  return root;
}

function albumTracks(album) {
  let order = S.tracks
    .filter((t) => t.album?.id === album.id)
    .sort((a, b) => (a.albumPosition ?? 1e9) - (b.albumPosition ?? 1e9));
  const list = h('ul', { class: 'list order-list' });
  const status = h('p', { class: 'status', role: 'status' });
  const others = S.tracks.filter((t) => t.album?.id !== album.id);
  const addSelect = select([['', 'Choose a track…'], ...others.map((t) => [t.id, `${t.title}${t.album ? ` (in ${t.album.title})` : ''}`])], '');

  function draw() {
    list.replaceChildren(...order.map((t, i) => h('li', { class: 'row' },
      h('span', { class: 'order-num' }, String(i + 1).padStart(2, '0')),
      h('div', {}, h('div', { class: 'row-title' }, t.title), h('div', { class: 'row-sub' }, h('span', { class: `pill ${t.status}` }, t.status), t.category)),
      h('div', { class: 'row-actions' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Move up', html: icon('up'), disabled: i === 0, onclick: () => move(i, -1) }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Move down', html: icon('down'), disabled: i === order.length - 1, onclick: () => move(i, 1) }),
        h('button', { class: 'btn small', type: 'button', onclick: () => setAlbum(t, '') }, 'Remove')),
    )));
    if (!order.length) list.append(h('li', { class: 'muted small' }, 'No tracks in this album yet.'));
  }
  function move(i, dir) {
    [order[i], order[i + dir]] = [order[i + dir], order[i]];
    draw();
  }
  async function saveOrder() {
    try {
      await api(`/api/studio/albums/${album.id}/order`, { method: 'PUT', body: { trackIds: order.map((t) => t.id) } });
      await refreshTracks();
      setStatus(status, 'Order saved.', 'ok');
    } catch (e) {
      setStatus(status, e.message, 'error');
    }
  }
  async function setAlbum(track, albumId) {
    try {
      await api(`/api/studio/tracks/${track.id}`, { method: 'PATCH', body: { albumId } });
      await refreshTracks();
      openTab('albums', album.id);
    } catch (e) {
      setStatus(status, e.message, 'error');
    }
  }
  draw();
  return h('div', { class: 'panel' },
    h('h3', {}, 'Tracks in this album'),
    h('p', { class: 'muted small' }, 'Use the arrows to set the running order, then save.'),
    list,
    h('div', { class: 'form-actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: saveOrder }, 'Save order'),
      addSelect,
      h('button', { class: 'btn', type: 'button', onclick: () => addSelect.value && setAlbum(S.tracks.find((t) => t.id === addSelect.value), album.id) }, 'Add to album')),
    status,
  );
}

// -------------------------------------------------------------- journey
views.journey = () => {
  const root = h('div', {}, head('Journey', 'Your progress, in your own words. Automatic milestones (first upload, 10th track, first mix…) are calculated from real uploads — nothing is made up.'));
  const published = S.tracks.filter((t) => t.status === 'published');
  const trackOptions = [['', 'Automatic (earliest vs latest)'], ...published.map((t) => [t.id, `${t.title}${t.recordedDate ? ` · ${t.recordedDate}` : ''}`])];

  // Then & now
  const early = select(trackOptions, S.profile.compareEarlyId || '');
  const recent = select(trackOptions, S.profile.compareRecentId || '');
  const compareStatus = h('p', { class: 'status', role: 'status' });
  root.append(h('form', {
    class: 'panel',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        S.profile = await api('/api/studio/profile', { method: 'PATCH', body: { compareEarlyId: early.value, compareRecentId: recent.value } });
        setStatus(compareStatus, 'Saved.', 'ok');
      } catch (err) {
        setStatus(compareStatus, err.message, 'error');
      }
    },
  },
  h('h3', {}, 'Then & now'),
  h('p', { class: 'muted small' }, 'Pick an early take and a recent one for visitors to compare. Leave on automatic to use the earliest and latest dated recordings.'),
  h('div', { class: 'field-grid' }, field('Early take', early), field('Recent take', recent)),
  h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save comparison')),
  compareStatus));

  // Milestones
  const list = h('ul', { class: 'list' });
  const draw = () => {
    list.replaceChildren(...S.milestones.map((m) => h('li', { class: 'row no-thumb' },
      h('div', {}, h('div', { class: 'row-title' }, m.title), h('div', { class: 'row-sub' }, m.date ? formatDate(m.date) : 'No date', m.note ? ` · ${m.note.slice(0, 80)}` : '')),
      h('div', { class: 'row-actions' },
        h('button', { class: 'btn small', type: 'button', onclick: () => fill(m) }, 'Edit'),
        h('button', {
          class: 'btn small danger', type: 'button',
          onclick: async () => {
            if (!confirm(`Delete milestone “${m.title}”?`)) return;
            await api(`/api/studio/milestones/${m.id}`, { method: 'DELETE' }).catch((e) => toast(e.message));
            S.milestones = S.milestones.filter((x) => x.id !== m.id);
            draw();
          },
        }, 'Delete')),
    )));
    if (!S.milestones.length) list.append(h('li', { class: 'muted small' }, 'No personal milestones yet.'));
  };

  let editing = null;
  const mTitle = input({ maxlength: 120, placeholder: 'e.g. First time recording with a live beat' });
  const mDate = input({ type: 'date' });
  const mNote = textarea({ maxlength: 1000, placeholder: 'What happened? Why does it matter to you?' });
  const mTrack = select([['', 'No linked track'], ...S.tracks.map((t) => [t.id, t.title])], '');
  const mStatus = h('p', { class: 'status', role: 'status' });
  const submit = h('button', { class: 'btn primary', type: 'submit' }, 'Add milestone');
  function fill(m) {
    editing = m;
    mTitle.value = m?.title || '';
    mDate.value = m?.date || '';
    mNote.value = m?.note || '';
    mTrack.value = m?.trackId || '';
    submit.textContent = m ? 'Save milestone' : 'Add milestone';
    if (m) mTitle.focus();
  }

  draw();
  root.append(h('div', { class: 'panel' }, h('h3', {}, 'Your milestones'), list));
  root.append(h('form', {
    class: 'panel',
    onsubmit: async (e) => {
      e.preventDefault();
      const body = { title: mTitle.value, date: mDate.value, note: mNote.value, trackId: mTrack.value };
      try {
        const saved = editing
          ? await api(`/api/studio/milestones/${editing.id}`, { method: 'PATCH', body })
          : await api('/api/studio/milestones', { method: 'POST', body });
        S.milestones = editing ? S.milestones.map((m) => (m.id === saved.id ? saved : m)) : [...S.milestones, saved];
        fill(null);
        draw();
        setStatus(mStatus, 'Saved.', 'ok');
      } catch (err) {
        setStatus(mStatus, err.message, 'error');
      }
    },
  },
  h('h3', {}, 'Add a milestone'),
  field('Title *', mTitle),
  h('div', { class: 'field-grid' }, field('Date', mDate, { optional: true }), field('Linked track', mTrack, { optional: true })),
  field('Note', mNote, { optional: true }),
  h('div', { class: 'form-actions' }, submit, h('button', { class: 'btn', type: 'button', onclick: () => fill(null) }, 'Clear')),
  mStatus));
  return root;
};

// -------------------------------------------------------------- profile
views.profile = () => {
  const p = S.profile;
  const artistName = input({ maxlength: 60, value: p.artistName || 'Surgthflur', required: true });
  const tagline = input({ maxlength: 140, value: p.tagline || '', placeholder: 'Shown under the big headline on the homepage' });
  const bio = textarea({ maxlength: 2000, placeholder: 'Introduce yourself in your own words' }, p.bio);
  const siteIntro = textarea({ maxlength: 2000, placeholder: 'Why did you make this site?' }, p.siteIntro);
  const tiktok = input({ type: 'url', value: p.tiktokUrl || '', placeholder: 'https://www.tiktok.com/@…' });
  const youtube = input({ type: 'url', value: p.youtubeUrl || '', placeholder: 'https://www.youtube.com/@…' });
  const facebook = input({ type: 'url', value: p.facebookUrl || '', placeholder: 'https://www.facebook.com/…' });
  const photo = imagePicker({ label: 'Profile photo', currentUrl: p.photoUrl, round: true });
  const featured = select([['', 'Newest upload (automatic)'], ...S.tracks.filter((t) => t.status === 'published').map((t) => [t.id, t.title])], p.featuredTrackId || '', { disabled: !S.features.featured });
  const status = h('p', { class: 'status', role: 'status' });

  return h('div', {}, head('Profile', 'Everything here is optional. Social links only show on the site if you add them.'),
    h('form', {
      class: 'panel',
      onsubmit: async (e) => {
        e.preventDefault();
        setStatus(status, 'Saving…');
        try {
          const body = {
            artistName: artistName.value, tagline: tagline.value, bio: bio.value, siteIntro: siteIntro.value,
            tiktokUrl: tiktok.value, youtubeUrl: youtube.value, facebookUrl: facebook.value,
          };
          if (S.features.featured) body.featuredTrackId = featured.value;
          const photoPath = await imageValue(photo, 'photo');
          if (photoPath !== undefined) body.photoPath = photoPath;
          S.profile = await api('/api/studio/profile', { method: 'PATCH', body });
          toast('Profile saved');
          openTab('profile');
        } catch (err) {
          setStatus(status, err.message, 'error');
        }
      },
    },
    photo.el,
    h('div', { class: 'field-grid' }, field('Artist name *', artistName), field('Homepage tagline', tagline, { optional: true })),
    field('Featured on the homepage', featured, { optional: true, hint: S.features.featured ? 'The track in the big spinning record. Automatic = always the newest upload.' : 'Needs database update 003: run supabase/migrations/003_featured_and_announcements.sql in Supabase.' }),
    field('About Surgthflur', bio, { optional: true }),
    field('About this site', siteIntro, { optional: true }),
    field('TikTok link', tiktok, { optional: true }),
    field('YouTube link', youtube, { optional: true }),
    field('Facebook link', facebook, { optional: true }),
    h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save profile')),
    status));
};

// ----------------------------------------------------------- categories
views.categories = () => {
  const root = h('div', {}, head('Categories', 'The filter buttons visitors see. Add new ones any time.'));
  const list = h('ul', { class: 'list' }, ...S.categories.map((c) => {
    const name = input({ value: c.name, maxlength: 40, 'aria-label': 'Category name' });
    const used = S.tracks.filter((t) => t.categoryId === c.id).length;
    return h('li', { class: 'row no-thumb' },
      h('div', { class: 'field', style: 'margin:0' }, name, h('p', { class: 'hint' }, plural(used, 'track'))),
      h('div', { class: 'row-actions' },
        h('button', {
          class: 'btn small', type: 'button',
          onclick: async () => {
            try {
              await api(`/api/studio/categories/${c.id}`, { method: 'PATCH', body: { name: name.value } });
              S.categories = await api('/api/studio/categories');
              await refreshTracks();
              toast('Category renamed');
            } catch (e) {
              toast(e.message);
            }
          },
        }, 'Rename'),
        h('button', {
          class: 'btn small danger', type: 'button',
          onclick: async () => {
            if (!confirm(`Delete the category “${c.name}”?`)) return;
            try {
              await api(`/api/studio/categories/${c.id}`, { method: 'DELETE' });
              S.categories = S.categories.filter((x) => x.id !== c.id);
              openTab('categories');
            } catch (e) {
              toast(e.message);
            }
          },
        }, 'Delete')));
  }));
  const newName = input({ maxlength: 40, placeholder: 'e.g. Live session' });
  root.append(h('div', { class: 'panel' }, list), h('form', {
    class: 'panel',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('/api/studio/categories', { method: 'POST', body: { name: newName.value } });
        S.categories = await api('/api/studio/categories');
        openTab('categories');
      } catch (err) {
        toast(err.message);
      }
    },
  }, field('New category', newName), h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Add category'))));
  return root;
};

// ------------------------------------------------------------ followers
views.followers = () => {
  const root = h('div', {}, head('Followers', 'People who asked for email updates about new music.',
    h('a', { class: 'btn', href: '/api/studio/subscribers.csv', html: icon('download') }, 'Download CSV')));
  const body = h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'Loading…'));
  root.append(body, h('div', { class: 'panel' },
    h('h3', {}, 'New-release emails'),
    h('p', { class: 'muted small' }, {
      ready: '✔ Ready. When you publish a track, tick “Email followers when this is published” and everyone here gets a message with a Listen button and an unsubscribe link.',
      'needs-migration': 'Almost ready: run supabase/migrations/003_featured_and_announcements.sql in the Supabase SQL Editor.',
      'not-configured': 'Not set up yet. Add RESEND_API_KEY and EMAIL_FROM to the server settings (see README → New-release emails). Until then you can download the CSV above and use any mailing tool.',
    }[S.features.emailSetup] || '')));
  api('/api/studio/subscribers').then((rows) => {
    if (!rows.length) {
      body.replaceChildren(h('p', { class: 'muted' }, 'No followers yet. The follow form is at the bottom of the homepage.'));
      return;
    }
    body.replaceChildren(h('p', { class: 'muted small' }, plural(rows.length, 'follower')), h('div', { class: 'table-wrap' }, h('table', { class: 'simple' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Email'), h('th', {}, 'Joined'), h('th', {}, ''))),
      h('tbody', {}, ...rows.map((r) => h('tr', {},
        h('td', {}, r.email), h('td', {}, formatDate(r.createdAt)),
        h('td', {}, h('button', {
          class: 'btn small danger', type: 'button',
          onclick: async () => {
            if (!confirm(`Remove ${r.email}?`)) return;
            await api(`/api/studio/subscribers/${r.id}`, { method: 'DELETE' }).catch((e) => toast(e.message));
            openTab('followers');
          },
        }, 'Remove'))))))));
  }).catch((e) => body.replaceChildren(h('p', { class: 'status error' }, e.message)));
  return root;
};

// -------------------------------------------------------------- account
views.account = () => {
  const current = input({ type: 'password', autocomplete: 'current-password', required: true });
  const next = input({ type: 'password', autocomplete: 'new-password', minlength: 10, required: true });
  const status = h('p', { class: 'status', role: 'status' });
  return h('div', {}, head('Account', `Signed in as ${S.email}`),
    h('form', {
      class: 'panel',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api('/api/auth/password', { method: 'POST', body: { current: current.value, next: next.value } });
          current.value = '';
          next.value = '';
          setStatus(status, 'Password changed.', 'ok');
        } catch (err) {
          setStatus(status, err.message, 'error');
        }
      },
    },
    h('h3', {}, 'Change password'),
    field('Current password', current),
    field('New password', next, { hint: 'At least 10 characters. A short sentence is easy to remember and hard to guess.' }),
    h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Change password')),
    status),
    h('div', { class: 'panel' }, h('h3', {}, 'Sign out'), h('p', { class: 'muted small' }, 'Sign out on shared computers.'),
      h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'button', onclick: logout }, 'Sign out'))));
};

// ================================================================= auth
function showLogin(message = '') {
  $('#loading').hidden = true;
  $('#app').hidden = true;
  $('#logout').hidden = true;
  $('#login').hidden = false;
  setStatus($('#login-message'), message, 'error');
  $('#login-email').focus();
}

// No connection: the Music Studio still works on this device (the service worker keeps a copy,
// songs are saved in this browser). Publishing, online songs and the other tabs need the internet.
function showOffline() {
  S.offline = true;
  $('#login').hidden = true;
  $('#loading').hidden = true;
  $('#logout').hidden = true;
  $('#app').hidden = false;
  document.querySelectorAll('#tabs [data-tab]').forEach((b) => { b.hidden = b.dataset.tab !== 'music'; });
  const retry = h('button', { class: 'btn small', type: 'button', onclick: () => location.reload() }, 'Try again');
  const text = h('span', {}, 'You’re offline. The Music Studio works on this device and your songs are saved in this browser. Connect again to save online and publish.');
  $('#offline-note')?.remove();
  $('#app').before(h('p', { class: 'status offline-note', id: 'offline-note', role: 'status' }, text, ' ', retry));
  addEventListener('online', () => { text.textContent = 'You’re back online. Reload to sign in and save online (your song is kept).'; retry.textContent = 'Reload'; }, { once: true });
  openTab('music');
}
// fetch() failed without an answer from the server: no internet (or the server is down)
const isNetworkError = (e) => e instanceof TypeError || !navigator.onLine;

async function showApp() {
  $('#login').hidden = true;
  $('#loading').hidden = false;
  try {
    await loadAll();
  } catch (e) {
    if (isNetworkError(e)) { showOffline(); return; }
    $('#loading').textContent = e.message;
    return;
  }
  $('#loading').hidden = true;
  $('#app').hidden = false;
  $('#logout').hidden = false;
  const [tab, sub, jamId] = decodeURIComponent(location.hash.slice(1)).split('/');
  // a live-jam invite (#music/jam/<song id>): remember the id, openTab shortens the address
  if (tab === 'music' && sub === 'jam' && jamId) { try { sessionStorage.setItem('sa_jam', jamId); } catch { /* ignore */ } }
  if (views[tab]) openTab(tab, ...(sub ? [sub] : []));
  else openTab('overview');
}

async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  S.email = null;
  showLogin();
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button');
  button.disabled = true;
  setStatus($('#login-message'), '');
  try {
    const me = await api('/api/auth/login', { method: 'POST', body: { email: form.email.value, password: form.password.value } });
    S.email = me.email;
    form.password.value = '';
    showApp();
  } catch (e) {
    setStatus($('#login-message'), e.message, 'error');
  } finally {
    button.disabled = false;
  }
});

$('#logout').addEventListener('click', logout);
addEventListener('beforeunload', (event) => {
  if (S.editorDirty?.()) {
    event.preventDefault();
    event.returnValue = '';
  }
});
$('#tabs').addEventListener('click', (event) => {
  const button = event.target.closest('[data-tab]');
  if (button) openTab(button.dataset.tab);
});

(async function boot() {
  try {
    const response = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      S.email = data.email;
      showApp();
    } else {
      showLogin(response.status === 503 ? data.error : '');
    }
  } catch {
    // offline (opened from the home screen or the saved copy): make music without signing in
    showOffline();
  }
}());

// installable + offline Music Studio
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
