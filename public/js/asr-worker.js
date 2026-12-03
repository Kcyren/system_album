// Runs the free Whisper speech model in a background thread so the Studio
// never freezes while it listens. Everything (code, engine, model) is served
// from this site — no outside servers, so nothing can be blocked.
//   in:  { audio: Float32Array (16 kHz mono), language: 'english' | 'spanish' }
//   out: { type: 'progress', stage, pct, mb, device } | { type: 'result', text, chunks, segmentsOnly } | { type: 'error', message }

const VENDOR = '/vendor/transformers-3.0.2/';
const MODEL = 'whisper-base'; // multilingual: English, Spanish (incl. Latin American), Spanglish…

let asrPromise = null;
let lastReport = 0;

function loadModel() {
  if (!asrPromise) {
    asrPromise = (async () => {
      const { pipeline, env } = await import(`${VENDOR}transformers.min.js`);
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      env.localModelPath = '/vendor/models/';
      env.backends.onnx.wasm.wasmPaths = VENDOR;
      return pipeline('automatic-speech-recognition', MODEL, {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: (p) => {
          // Report the big model files only, at most ~4 times a second.
          if (p.status !== 'progress' || !/\.onnx/.test(p.file || '')) return;
          const now = Date.now();
          if (now - lastReport < 250 && p.progress < 100) return;
          lastReport = now;
          self.postMessage({ type: 'progress', stage: 'download', pct: Number(p.total) ? Math.round(p.progress || 0) : null, mb: Math.round((Number(p.loaded) || 0) / 1048576) });
        },
      });
    })().catch((error) => {
      asrPromise = null;
      throw error;
    });
  }
  return asrPromise;
}

// Listens to the song in short pieces, each on its own, so one confused
// piece (e.g. a loud beat with no voice) can't throw off the rest.
const RATE = 16000;
const WINDOW = 28; // seconds per piece
const OVERLAP = 3; // seconds shared with the next piece (words there are kept once)

self.onmessage = async ({ data }) => {
  try {
    const asr = await loadModel();
    const audio = data.audio;
    const total = audio.length / RATE;
    const options = { task: 'transcribe', language: data.language === 'spanish' ? 'spanish' : 'english' };
    const starts = [];
    for (let t = 0; t < total; t += WINDOW - OVERLAP) {
      starts.push(t);
      if (t + WINDOW >= total) break;
    }
    const chunks = [];
    let segmentsOnly = false;
    for (let n = 0; n < starts.length; n += 1) {
      const from = starts[n];
      const to = Math.min(total, from + WINDOW);
      self.postMessage({ type: 'progress', stage: 'listen', device: 'wasm', piece: n + 1, pieces: starts.length });
      const piece = audio.subarray(Math.floor(from * RATE), Math.floor(to * RATE));
      // skip pieces that are (almost) silent
      let energy = 0;
      for (let k = 0; k < piece.length; k += 64) energy += piece[k] * piece[k];
      if (energy / (piece.length / 64) < 1e-5) continue;
      let out;
      try {
        out = await asr(piece, { ...options, return_timestamps: 'word' });
      } catch {
        out = await asr(piece, { ...options, return_timestamps: true });
        segmentsOnly = true;
      }
      // keep each word once: the overlap belongs to whichever piece has it nearer its middle
      const keepFrom = n === 0 ? 0 : from + OVERLAP / 2;
      const keepTo = n === starts.length - 1 ? Infinity : to - OVERLAP / 2;
      for (const c of out.chunks || []) {
        const [a, b] = c.timestamp || [];
        if (!Number.isFinite(a)) continue;
        const start = from + a;
        if (start < keepFrom || start >= keepTo) continue;
        if (a > to - from + 0.5) continue; // stamped past the end of this piece: invented
        chunks.push({ text: c.text, timestamp: [start, from + (Number.isFinite(b) ? b : a + 0.4)] });
      }
    }
    self.postMessage({ type: 'result', text: chunks.map((c) => c.text).join(''), chunks, segmentsOnly });
  } catch (error) {
    self.postMessage({ type: 'error', message: error?.message || String(error) });
  }
};
