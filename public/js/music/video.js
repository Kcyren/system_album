// Lyric / visualizer video: turns the song into a video for TikTok, Reels, Shorts or YouTube.
// The mix is played (silently) into a canvas recording: your cover (or a moving gradient),
// the title, the lyrics line by line (from the teleprompter times) and bars that move
// with the music. Saved as MP4 where the browser can, otherwise WebM.
import { L, ic } from './icons.js';

const FORMATS = {
  vertical: { name: 'Vertical 9:16 (TikTok, Reels, Shorts)', w: 1080, h: 1920 },
  square: { name: 'Square 1:1 (Instagram post)', w: 1080, h: 1080 },
  wide: { name: 'Wide 16:9 (YouTube)', w: 1920, h: 1080 },
};

function pickMime() {
  const opts = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return opts.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}

export function videoPanel(app, { renderMix }) {
  const { h, toast } = app;
  let cover = null; // HTMLImageElement
  let bgCache = null; // the blurred cover background
  let job = null;

  const fmt = h('select', { 'aria-label': 'Video size' }, ...Object.entries(FORMATS).map(([id, f]) => h('option', { value: id }, f.name)));
  const part = h('select', { 'aria-label': 'Which part of the song' },
    h('option', { value: 'all' }, 'The whole song'),
    h('option', { value: 'hook' }, 'Only the hook (best for TikTok / Reels)'),
    h('option', { value: '30' }, '30 seconds from the playhead'),
    h('option', { value: '15' }, '15 seconds from the playhead'));
  const titleIn = h('input', { maxlength: '60', 'aria-label': 'Title on the video', placeholder: 'Song title' });
  const artistIn = h('input', { maxlength: '60', 'aria-label': 'Artist on the video', placeholder: 'Artist name' });
  const lyricsOn = h('input', { type: 'checkbox', checked: true });
  const barsOn = h('input', { type: 'checkbox', checked: true });
  const coverIn = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const coverBtn = h('button', { class: 'btn small', type: 'button', onclick: () => coverIn.click() }, L('import', 'Pick a cover picture'));
  const preview = h('canvas', { class: 'vid-preview', width: '270', height: '480', 'aria-label': 'Video preview' });
  const makeBtn = h('button', { class: 'btn primary', type: 'button' }, L('download', 'Make the video'));
  const bar = h('div', { class: 'progress', hidden: true }, h('i'));
  const status = h('span', { class: 'muted small', role: 'status' });

  coverIn.addEventListener('change', () => {
    const f = coverIn.files[0];
    coverIn.value = '';
    if (!f) return;
    const img = new Image();
    img.onload = () => { cover = img; coverBtn.replaceChildren(...L('check', 'Cover picked — change')); paintPreview(); };
    img.onerror = () => toast('That picture could not be opened.');
    img.src = URL.createObjectURL(f);
  });

  // which stretch of the song goes in the video
  function range() {
    const end = app.song.songEnd();
    const at = Math.max(0, app.song.position());
    if (part.value === 'all') return [0, end];
    if (part.value === 'hook') {
      const hook = app.song.sections().find((s) => /hook|chorus/i.test(s.name));
      if (hook) return [hook.start, Math.min(end, hook.end)];
      toast('No “Hook” section yet — using 30 seconds from the playhead. (Add a section called Hook to pick it.)');
      return [Math.min(at, Math.max(0, end - 30)), Math.min(end, at + 30)];
    }
    const len = Number(part.value);
    const a = Math.min(at, Math.max(0, end - len));
    return [a, Math.min(end, a + len)];
  }
  // lyric line at song time t: { cur, next }
  function lyricAt(t) {
    const ly = app.song.lyrics();
    const lines = ly.text.split(/\r?\n/);
    const timed = lines.map((text, i) => ({ text: text.trim(), t: ly.times?.[i] })).filter((x) => x.text && Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
    let i = -1;
    for (let k = 0; k < timed.length; k += 1) if (timed[k].t <= t + 0.05) i = k;
    return { cur: timed[i]?.text || '', next: timed[i + 1]?.text || '', timed: timed.length > 0 };
  }

  // draws one frame. levels: 0..1 per bar; t: song time; p: 0..1 through the video
  function frame(g, W, H, { t, p, levels, bass }) {
    const s = Math.min(W, H) / 1080;
    // background: the cover, blurred and darkened, or a slow moving gradient
    if (cover) {
      // blurred once, then reused every frame (blurring 30 times a second would stutter)
      const key = `${W}x${H}|${cover.src}`;
      if (bgCache?.key !== key) {
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        const cg = c.getContext('2d');
        const k = Math.max(W / cover.width, H / cover.height) * 1.15;
        cg.filter = `blur(${Math.round(40 * s)}px) brightness(0.45)`;
        cg.drawImage(cover, (W - cover.width * k) / 2, (H - cover.height * k) / 2, cover.width * k, cover.height * k);
        bgCache = { key, c };
      }
      g.drawImage(bgCache.c, 0, 0);
    } else {
      const a = t * 0.15;
      const gr = g.createLinearGradient(W * (0.5 + 0.5 * Math.cos(a)), 0, W * (0.5 - 0.5 * Math.cos(a)), H);
      gr.addColorStop(0, '#1b1446');
      gr.addColorStop(0.5, '#0b1a3a');
      gr.addColorStop(1, '#3a0f2e');
      g.fillStyle = gr;
      g.fillRect(0, 0, W, H);
    }
    const tall = H > W * 1.2;
    const wide = W > H * 1.2;
    // cover art (pulses a little with the bass)
    const size = (wide ? H * 0.5 : W * (tall ? 0.72 : 0.5)) * (1 + bass * 0.035);
    const cx = wide ? W * 0.28 : W / 2;
    const cy = wide ? H * 0.45 : tall ? H * 0.33 : H * 0.36;
    g.save();
    g.shadowColor = '#000c';
    g.shadowBlur = 60 * s;
    if (cover) {
      const k = Math.max(size / cover.width, size / cover.height);
      g.beginPath();
      g.roundRect?.(cx - size / 2, cy - size / 2, size, size, 28 * s);
      g.clip();
      g.drawImage(cover, cx - (cover.width * k) / 2, cy - (cover.height * k) / 2, cover.width * k, cover.height * k);
    } else {
      // a vinyl record when there is no cover
      g.translate(cx, cy);
      g.rotate(t * 1.8);
      g.fillStyle = '#0c0c10';
      g.beginPath(); g.arc(0, 0, size / 2, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#ffffff12';
      for (let r = size * 0.22; r < size / 2; r += 6 * s) { g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); }
      g.fillStyle = '#5b86ff';
      g.beginPath(); g.arc(0, 0, size * 0.18, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffffaa';
      g.fillRect(size * 0.05, -2 * s, size * 0.11, 4 * s);
    }
    g.restore();
    // text block
    const tx = wide ? W * 0.56 : W / 2;
    g.textAlign = wide ? 'left' : 'center';
    let ty = wide ? H * 0.2 : cy + size / 2 + 80 * s;
    g.fillStyle = '#fff';
    g.font = `800 ${Math.round(54 * s)}px system-ui, sans-serif`;
    g.fillText(titleIn.value || app.song.title(), tx, ty, wide ? W * 0.4 : W * 0.88);
    ty += 52 * s;
    g.fillStyle = '#ffffffb0';
    g.font = `600 ${Math.round(34 * s)}px system-ui, sans-serif`;
    if (artistIn.value) g.fillText(artistIn.value, tx, ty, W * 0.88);
    ty += 90 * s;
    // lyrics: the line being sung big, the next one smaller
    if (lyricsOn.checked) {
      const { cur, next } = lyricAt(t);
      const wrap = (text, max, font, lh, color) => {
        g.font = font;
        g.fillStyle = color;
        const words = text.split(/\s+/);
        let line = '';
        for (const w of words) {
          const test = line ? `${line} ${w}` : w;
          if (g.measureText(test).width > max && line) { g.fillText(line, tx, ty); ty += lh; line = w; } else line = test;
        }
        if (line) { g.fillText(line, tx, ty); ty += lh; }
      };
      const maxW = wide ? W * 0.4 : W * 0.86;
      if (cur) wrap(cur, maxW, `800 ${Math.round(64 * s)}px system-ui, sans-serif`, 76 * s, '#ffffff');
      ty += 18 * s;
      if (next) wrap(next, maxW, `600 ${Math.round(40 * s)}px system-ui, sans-serif`, 50 * s, '#ffffff70');
    }
    // music bars along the bottom
    if (barsOn.checked && levels) {
      const n = levels.length;
      const bw = (W * 0.86) / n;
      const base = H - 110 * s;
      for (let i = 0; i < n; i += 1) {
        const v = levels[i];
        const bh = Math.max(4 * s, v * 220 * s);
        const hue = 220 + (i / n) * 110;
        g.fillStyle = `hsl(${hue} 90% ${55 + v * 20}%)`;
        g.fillRect(W * 0.07 + i * bw + bw * 0.15, base - bh, bw * 0.7, bh);
      }
    }
    // progress line
    g.fillStyle = '#ffffff30';
    g.fillRect(W * 0.07, H - 60 * s, W * 0.86, 6 * s);
    g.fillStyle = '#fff';
    g.fillRect(W * 0.07, H - 60 * s, W * 0.86 * p, 6 * s);
  }
  function paintPreview() {
    const f = FORMATS[fmt.value];
    const scale = 270 / Math.max(f.w, f.h) * (f.h > f.w ? 1.78 : 1);
    preview.width = Math.round(f.w * scale);
    preview.height = Math.round(f.h * scale);
    const g = preview.getContext('2d');
    g.save();
    g.scale(preview.width / f.w, preview.height / f.h);
    const t = Math.max(0, app.song.position());
    frame(g, f.w, f.h, { t, p: 0.35, levels: Array.from({ length: 48 }, (_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i * 0.7 + t))), bass: 0.3 });
    g.restore();
  }

  async function make() {
    if (job) { job.cancel(); return; }
    const mime = pickMime();
    if (!mime || !HTMLCanvasElement.prototype.captureStream) return toast('This browser can’t make videos. Try Chrome or Edge on a computer.');
    const [a, b] = range();
    if (!(b > a + 1)) return toast('Add or record something first.');
    makeBtn.disabled = true;
    status.textContent = 'Mixing your song…';
    let mix;
    try { mix = await renderMix(); } finally { makeBtn.disabled = false; }
    if (!mix) { status.textContent = ''; return; }
    const f = FORMATS[fmt.value];
    const canvas = h('canvas', { width: String(f.w), height: String(f.h) });
    const g = canvas.getContext('2d');
    // its own audio context: the song plays into the recording only (you don't hear it twice)
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = mix;
    const an = ctx.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0.75;
    const dest = ctx.createMediaStreamDestination();
    src.connect(an);
    src.connect(dest);
    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const recd = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: f.w * f.h > 1.5e6 ? 8e6 : 5e6, audioBitsPerSecond: 192000 });
    const chunks = [];
    recd.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const spec = new Uint8Array(an.frequencyBinCount);
    const N = 48;
    let raf = 0;
    let cancelled = false;
    const t0 = ctx.currentTime + 0.25;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const t = a + Math.max(0, ctx.currentTime - t0);
      an.getByteFrequencyData(spec);
      // log-spaced bars, 40 Hz .. 14 kHz
      const levels = [];
      for (let i = 0; i < N; i += 1) {
        const lo = Math.floor((40 * (350 ** (i / N))) / (ctx.sampleRate / 2) * spec.length);
        const hi = Math.max(lo + 1, Math.floor((40 * (350 ** ((i + 1) / N))) / (ctx.sampleRate / 2) * spec.length));
        let m = 0; for (let k = lo; k < hi && k < spec.length; k += 1) m = Math.max(m, spec[k]);
        levels.push(m / 255);
      }
      const bass = (levels[0] + levels[1] + levels[2]) / 3;
      frame(g, f.w, f.h, { t, p: Math.min(1, (t - a) / (b - a)), levels, bass });
      bar.firstChild.style.width = `${Math.round(Math.min(1, (t - a) / (b - a)) * 100)}%`;
    };
    const finished = new Promise((resolve) => { recd.onstop = resolve; });
    frame(g, f.w, f.h, { t: a, p: 0, levels: new Array(N).fill(0), bass: 0 });
    recd.start(1000);
    src.start(t0, a, b - a);
    draw();
    job = { cancel: () => { cancelled = true; try { src.stop(); } catch { /* done */ } } };
    src.onended = () => { setTimeout(() => recd.state !== 'inactive' && recd.stop(), 300); };
    makeBtn.replaceChildren(...L('x', 'Cancel'));
    bar.hidden = false;
    status.textContent = `Recording the video in real time (${Math.round(b - a)} s) — keep this tab open and in front.`;
    await finished;
    cancelAnimationFrame(raf);
    ctx.close();
    job = null;
    bar.hidden = true;
    makeBtn.replaceChildren(...L('download', 'Make the video'));
    if (cancelled) { status.textContent = 'Video cancelled.'; return; }
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    const blob = new Blob(chunks, { type: mime.split(';')[0] });
    const name = `${(titleIn.value || app.song.title()).replace(/[\\/:*?"<>|]/g, '').slice(0, 60) || 'My song'}${part.value === 'all' ? '' : ' (clip)'}.${ext}`;
    const link = h('a', { href: URL.createObjectURL(blob), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 120000);
    status.textContent = ext === 'mp4' ? `Saved “${name}”.` : `Saved “${name}” (WebM). TikTok / Instagram want MP4: open it in CapCut or any converter, or use Chrome 130+ which saves MP4 directly.`;
    toast('Video saved to your downloads.');
    app.lastVideo = { size: blob.size, type: blob.type, seconds: b - a, chunks: chunks.length };
  }
  makeBtn.addEventListener('click', make);
  for (const c of [fmt, part, lyricsOn, barsOn]) c.addEventListener('change', paintPreview);
  titleIn.addEventListener('input', paintPreview);
  artistIn.addEventListener('input', paintPreview);

  const el = h('div', { class: 'panel vid', hidden: true },
    h('div', { class: 'kp-head' }, h('b', {}, L('send', 'Lyric / visualizer video')), h('button', { class: 'btn small', type: 'button', 'aria-label': 'Close', onclick: () => toggle(false) }, ic('x'))),
    h('div', { class: 'vid-body' },
      h('div', { class: 'vid-form' },
        h('label', {}, 'Size', fmt),
        h('label', {}, 'Part', part),
        h('label', {}, 'Title', titleIn),
        h('label', {}, 'Artist', artistIn),
        h('div', { class: 'vid-row' }, coverBtn, coverIn),
        h('label', { class: 'check' }, lyricsOn, 'Show the lyrics (time them in the Lyrics panel first)'),
        h('label', { class: 'check' }, barsOn, 'Moving music bars'),
        h('div', { class: 'vid-row' }, makeBtn, status),
        bar,
        h('p', { class: 'hint' }, 'The video is recorded while the song plays (silently), so a 3-minute song takes 3 minutes. Everything happens on this device.')),
      preview));
  function toggle(show = el.hidden) {
    el.hidden = !show;
    if (show) {
      if (!titleIn.value) titleIn.value = app.song.title();
      paintPreview();
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else job?.cancel();
  }
  return { el, toggle };
}
