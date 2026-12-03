// Splits a song into parts (vocals / drums / bass / music) without uploading it.
// How: the song is cut into short slices of frequencies (STFT). For each slice
//  - vocals are usually in the middle of a stereo mix (same in left and right),
//  - drums are short bursts across many frequencies (percussive),
//  - melody and vocals are steady tones (harmonic),
//  - bass is the lowest frequencies.
// Masks built from these clues keep or remove each part; then the slices are
// joined back together. Works best on stereo, studio-mixed songs.

const N = 2048; // window (≈46 ms)
const HOP = 1024; // 50% overlap with a square-root Hann window = perfect rebuild
const MED = 17; // median length (frames / bins) for drums vs melody

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k += 1) {
        const a = i + k;
        const b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i += 1) { re[i] /= n; im[i] /= n; }
}

const tmp = new Float32Array(64);
function median(arr, n) {
  for (let i = 0; i < n; i += 1) tmp[i] = arr[i];
  // insertion sort: n is tiny (17)
  for (let i = 1; i < n; i += 1) { const v = tmp[i]; let j = i - 1; while (j >= 0 && tmp[j] > v) { tmp[j + 1] = tmp[j]; j -= 1; } tmp[j + 1] = v; }
  return tmp[n >> 1];
}

self.onmessage = (e) => {
  const { L, R, sr, stem } = e.data;
  const len = L.length;
  const bins = N / 2 + 1;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i += 1) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const frames = Math.ceil((len + N) / HOP);
  const half = MED >> 1;
  // ring buffers: spectra of the last MED frames
  const ringRe = Array.from({ length: MED }, () => new Float32Array(N));
  const ringIm = Array.from({ length: MED }, () => new Float32Array(N));
  const ringMag = Array.from({ length: MED }, () => new Float32Array(bins));
  const outL = new Float32Array(len);
  const outR = new Float32Array(len);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const col = new Float32Array(MED);
  const binHz = sr / N;
  // is the file really stereo? (vocal tricks need a stereo mix)
  let diff = 0; let sum = 0;
  for (let i = 0; i < len; i += 64) { diff += Math.abs(L[i] - R[i]); sum += Math.abs(L[i]) + Math.abs(R[i]); }
  const stereo = sum > 0 && diff / sum > 0.002;

  const process = (c) => {
    const slot = c % MED;
    const Xre = ringRe[slot];
    const Xim = ringIm[slot];
    const mag = ringMag[slot];
    for (let k = 0; k < N; k += 1) { re[k] = 0; im[k] = 0; }
    for (let b = 0; b < bins; b += 1) {
      // drums vs melody: compare across time (steady = melody) and across frequency (burst = drums)
      for (let t = 0; t < MED; t += 1) col[t] = ringMag[t][b];
      const H = median(col, MED);
      let n = 0;
      for (let k = Math.max(0, b - half); k <= Math.min(bins - 1, b + half); k += 1) col[n++] = mag[k];
      const P = median(col, n);
      const p2 = P * P;
      const h2 = H * H;
      const perc = p2 / (p2 + h2 + 1e-12);
      const harm = 1 - perc;
      // vocals: centre-panned and steady, in the voice range
      const k2 = (N - b) % N;
      // L and R of this bin (packed: X = FFT(L + iR))
      const xr = Xre[b]; const xi = Xim[b]; const yr = Xre[k2]; const yi = Xim[k2];
      const lr = (xr + yr) / 2; const li = (xi - yi) / 2;
      const rr = (xi + yi) / 2; const ri = (yr - xr) / 2;
      const lm = Math.hypot(lr, li); const rm = Math.hypot(rr, ri);
      const dm = Math.hypot(lr - rr, li - ri);
      const hz = b * binHz;
      const inVoice = hz > 140 && hz < 8000 ? 1 : hz > 90 && hz < 12000 ? 0.4 : 0;
      const centre = stereo ? Math.max(0, 1 - dm / (lm + rm + 1e-9)) : 0.5;
      const voc = Math.min(1, (centre ** 3) * harm * inVoice * 1.4);
      const bass = hz < 170 ? harm : 0;
      let g;
      if (stem === 'vocals') g = voc;
      else if (stem === 'instrumental') g = 1 - voc;
      else if (stem === 'drums') g = perc * (hz < 40 ? 0.5 : 1);
      else if (stem === 'nodrums') g = 1 - perc;
      else if (stem === 'bass') g = bass;
      else g = harm * (1 - voc) * (hz < 170 ? 0.6 : 1); // music: no drums, no vocals
      // rebuild L and R with the mask, packed again as one complex spectrum
      const gl_r = lr * g; const gl_i = li * g; const gr_r = rr * g; const gr_i = ri * g;
      re[b] = gl_r - gr_i; im[b] = gl_i + gr_r;
      if (b > 0 && b < N / 2) { re[k2] = gl_r + gr_i; im[k2] = -gl_i + gr_r; }
    }
    fft(re, im, true);
    const start = c * HOP - N;
    for (let k = 0; k < N; k += 1) {
      const i = start + k;
      if (i < 0 || i >= len) continue;
      outL[i] += re[k] * win[k];
      outR[i] += im[k] * win[k];
    }
  };

  for (let f = 0; f < frames + half; f += 1) {
    if (f < frames) {
      const start = f * HOP - N;
      for (let k = 0; k < N; k += 1) {
        const i = start + k;
        const ok = i >= 0 && i < len;
        re[k] = ok ? L[i] * win[k] : 0;
        im[k] = ok ? R[i] * win[k] : 0;
      }
      fft(re, im, false);
      const slot = f % MED;
      ringRe[slot].set(re);
      ringIm[slot].set(im);
      const mag = ringMag[slot];
      for (let b = 0; b < bins; b += 1) {
        const k2 = (N - b) % N;
        // magnitude of the mid (L+R) signal from the packed spectrum
        const lr = (re[b] + re[k2]) / 2; const li = (im[b] - im[k2]) / 2;
        const rr = (im[b] + im[k2]) / 2; const ri = (re[k2] - re[b]) / 2;
        mag[b] = Math.hypot(lr + rr, li + ri) / 2;
      }
    } else {
      const slot = f % MED;
      ringMag[slot].fill(0);
    }
    const c = f - half;
    if (c >= 0) process(c);
    if (f % 200 === 0) self.postMessage({ progress: f / (frames + half) });
  }
  self.postMessage({ L: outL, R: outR, stereo }, [outL.buffer, outR.buffer]);
};
