// Live auto-tune for the headphones while singing.
// Every ~10 ms it measures the sung pitch (YIN), picks the nearest note in the
// song's key and shifts the voice there with a small two-tap pitch shifter
// (about 20 ms of delay). Settings arrive through the port:
// { key, scale: 'minor' | 'major', steps: [0..11] notes allowed (optional), amount: 0..1,
//   speed: seconds (0 = instant), keep: semitones left alone, vib: [Hz, semitones] | null,
//   shift: semitones added after tuning, on }
const SCALES = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] };

class LiveTune extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.cfg = { key: 9, scale: 'minor', amount: 1, speed: 0.03, on: true, ...(options?.processorOptions || {}) };
    this.port.onmessage = (e) => Object.assign(this.cfg, e.data);
    this.ds = Math.max(1, Math.round(sampleRate / 12000)); // detect on a lighter, downsampled copy
    this.fs = sampleRate / this.ds;
    this.win = 384; // ≈ 32 ms of downsampled audio
    this.maxLag = Math.floor(this.fs / 75);
    this.minLag = Math.floor(this.fs / 1000);
    this.hist = new Float32Array(this.win + this.maxLag + 2);
    this.hn = 0;
    this.dsAcc = 0;
    this.dsCount = 0;
    this.sinceDetect = 0;
    this.d = new Float32Array(this.maxLag + 2);
    this.target = 1;
    this.ratio = 1;
    // pitch shifter
    this.N = 8192;
    this.ring = new Float32Array(this.N);
    this.w = 0;
    this.W = Math.round(sampleRate * 0.022);
    this.phase = 0;
    this.vibT = 0;
  }

  detect() {
    const x = this.hist;
    const W = this.win;
    let energy = 0;
    for (let j = 0; j < W; j += 1) energy += x[j] * x[j];
    if (Math.sqrt(energy / W) < 0.01) return 0;
    const d = this.d;
    let running = 0;
    for (let tau = 1; tau <= this.maxLag; tau += 1) {
      let s = 0;
      for (let j = 0; j < W; j += 1) { const diff = x[j] - x[j + tau]; s += diff * diff; }
      running += s;
      d[tau] = running ? (s * tau) / running : 1;
    }
    let tau = this.minLag;
    for (; tau <= this.maxLag; tau += 1) if (d[tau] < 0.15) break;
    if (tau > this.maxLag) return 0;
    while (tau + 1 <= this.maxLag && d[tau + 1] < d[tau]) tau += 1;
    // parabolic interpolation between lags for a precise pitch
    const a = d[tau - 1] ?? d[tau];
    const b = d[tau];
    const c = d[tau + 1] ?? d[tau];
    const den = a - 2 * b + c;
    const shift = den ? Math.max(-1, Math.min(1, (a - c) / (2 * den))) : 0;
    return this.fs / (tau + shift);
  }

  snap(m) {
    const { key, scale } = this.cfg;
    const steps = this.cfg.steps || SCALES[scale] || SCALES.minor;
    let best = Math.round(m);
    let dist = Infinity;
    for (let n = Math.floor(m) - 3; n <= Math.ceil(m) + 3; n += 1) {
      if (steps.includes((((n - key) % 12) + 12) % 12) && Math.abs(n - m) < dist) { best = n; dist = Math.abs(n - m); }
    }
    return best;
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const out = outputs[0];
    if (!input) return true;
    const { on, amount, speed } = this.cfg;
    const alpha = speed > 0 ? 1 - Math.exp(-1 / (speed * sampleRate)) : 1;
    const len = this.hist.length;
    for (let i = 0; i < input.length; i += 1) {
      const v = input[i];
      // --- feed the pitch detector (downsampled history, newest at the end)
      this.dsAcc += v;
      this.dsCount += 1;
      if (this.dsCount === this.ds) {
        this.hist.copyWithin(0, 1);
        this.hist[len - 1] = this.dsAcc / this.ds;
        this.dsAcc = 0;
        this.dsCount = 0;
        this.sinceDetect += 1;
        if (this.sinceDetect >= 120) { // ≈ every 10 ms
          this.sinceDetect = 0;
          const f = this.detect();
          if (on && f > 0) {
            const m = 69 + 12 * Math.log2(f / 440);
            let fix = this.snap(m) - m;
            if (this.cfg.keep && Math.abs(fix) < this.cfg.keep) fix = 0;
            this.voiced = true;
            this.target = 2 ** ((fix * amount + (this.cfg.shift || 0)) / 12);
          } else { this.voiced = false; this.target = on && this.cfg.shift ? 2 ** (this.cfg.shift / 12) : 1; }
        }
      }
      this.ratio += (this.target - this.ratio) * alpha;
      let ratio = this.ratio;
      const vib = this.cfg.vib;
      if (on && vib && this.voiced) { this.vibT += 1 / sampleRate; ratio *= 2 ** ((vib[1] * Math.sin(2 * Math.PI * vib[0] * this.vibT)) / 12); }
      // --- two-tap pitch shifter
      this.ring[this.w] = v;
      this.phase = (this.phase + (1 - ratio) / this.W + 1) % 1;
      const p2 = (this.phase + 0.5) % 1;
      const read = (p) => {
        const delay = 2 + p * this.W;
        let pos = this.w - delay;
        while (pos < 0) pos += this.N;
        const i0 = Math.floor(pos);
        const frac = pos - i0;
        const a = this.ring[i0 % this.N];
        const b = this.ring[(i0 + 1) % this.N];
        return a + (b - a) * frac;
      };
      const g1 = Math.sin(Math.PI * this.phase) ** 2;
      const g2 = Math.sin(Math.PI * p2) ** 2;
      const y = read(this.phase) * g1 + read(p2) * g2;
      this.w = (this.w + 1) % this.N;
      for (let c = 0; c < out.length; c += 1) out[c][i] = y;
    }
    return true;
  }
}
registerProcessor('sa-live-tune', LiveTune);
