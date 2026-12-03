// Audio worklet: hands raw microphone samples (with their exact audio-clock time)
// to the Music Studio recorder in chunks.
class SaRec extends AudioWorkletProcessor {
  constructor() { super(); this.on = true; this.buf = []; this.n = 0; this.t = null;
    this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.on = false; } }; }
  flush() { if (this.n) { this.port.postMessage({ t: this.t, d: this.buf }); this.buf = []; this.n = 0; this.t = null; } }
  process(inputs) { const c = inputs[0] && inputs[0][0]; if (c && this.on) { if (this.t === null) this.t = currentTime;
    this.buf.push(c.slice(0)); this.n += c.length; if (this.n >= 8192) this.flush(); } return this.on; }
}
registerProcessor('sa-rec', SaRec);
