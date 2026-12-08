// "Check my mic": listens for a few seconds (first quiet, then you sing / talk) and says in
// plain words if something is wrong: no sound, static / crackle, hum, hiss, dropouts, clipping,
// phone filters on, or a sample-rate mismatch — each with what to do about it.
// Loaded only when the button is pressed, so it costs nothing on page load.
import { audio, recorderNode } from './engine.js';

// capture `sec` seconds of exactly what gets recorded (after input choice + mic volume)
async function grab(app, sec) {
  const ctx = audio();
  const node = await recorderNode(ctx);
  const parts = [];
  node.port.onmessage = (e) => parts.push(...e.data.d);
  const sink = ctx.createGain();
  sink.gain.value = 0;
  app.mic.input.connect(node);
  node.connect(sink).connect(ctx.destination);
  await new Promise((r) => setTimeout(r, sec * 1000));
  node.port.postMessage('stop');
  await new Promise((r) => setTimeout(r, 120));
  try { app.mic.input.disconnect(node); } catch { /* gone */ }
  node.disconnect();
  const n = parts.reduce((m, a) => m + a.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const a of parts) { out.set(a, o); o += a.length; }
  return out;
}

const dB = (v) => 20 * Math.log10(v || 1e-9);
function stats(x) {
  let s = 0; let p = 0; let sum = 0; let over = 0;
  for (let i = 0; i < x.length; i += 1) { const v = x[i]; sum += v; s += v * v; const a = Math.abs(v); if (a > p) p = a; if (a >= 0.985) over += 1; }
  return { rms: Math.sqrt(s / (x.length || 1)), peak: p, mean: sum / (x.length || 1), over };
}
// strength of one frequency (Goertzel), as an RMS level
function tone(x, f, sr) {
  const k = 2 * Math.cos((2 * Math.PI * f) / sr);
  let s1 = 0; let s2 = 0;
  for (let i = 0; i < x.length; i += 1) { const s0 = x[i] + k * s1 - s2; s2 = s1; s1 = s0; }
  const pw = s1 * s1 + s2 * s2 - k * s1 * s2;
  return (2 * Math.sqrt(Math.max(0, pw)) / x.length) / Math.SQRT2;
}
// clicks / crackle: sudden jumps a voice or a room can't make (second difference far above its block's usual size)
function clicks(x, strict) {
  const B = 256; let count = 0; const e = new Float32Array(B);
  for (let b = 2; b + B < x.length; b += B) {
    for (let i = 0; i < B; i += 1) e[i] = Math.abs(x[b + i] - 2 * x[b + i - 1] + x[b + i - 2]);
    const sorted = Float32Array.from(e).sort();
    const med = sorted[B >> 1] || 1e-6;
    const lim = Math.max(strict ? 0.015 : 0.04, med * (strict ? 14 : 24));
    for (let i = 0; i < B; i += 1) if (e[i] > lim) { count += 1; i += 32; }
  }
  return count;
}
// dropouts: the sound suddenly goes to exact zero for a moment (the computer / USB missed audio)
function dropouts(x) {
  let n = 0; let run = 0; let seen = false; // only gaps after the sound has started count
  for (let i = 0; i < x.length; i += 1) {
    if (x[i] === 0) { if (seen) run += 1; } else { if (run >= 24 && run < x.length / 2) n += 1; run = 0; seen = true; }
  }
  return n;
}

export async function micCheck(app, say) {
  if (!(await app.mic.ensure())) return null;
  const ctx = audio();
  const sr = ctx.sampleRate;
  const track = app.mic.stream.getAudioTracks()[0];
  const set = track?.getSettings?.() || {};
  say('Step 1 of 2: stay quiet for 3 seconds (don’t touch the mic)…');
  const quiet = await grab(app, 3);
  say('Step 2 of 2: now sing or talk at your normal loud volume for 4 seconds…');
  const loud = await grab(app, 4);
  say('Checking…');
  const q = stats(quiet); const l = stats(loud);
  const res = []; // { level: 'ok' | 'warn' | 'bad', title, fix }
  const add = (level, title, fix = '') => res.push({ level, title, fix });

  // 1. any sound at all?
  if (q.peak === 0 && l.peak === 0) {
    add('bad', 'No sound is coming in at all (complete silence).',
      `Check: the right microphone is chosen above · the mic is in the input you picked (try “Input 1” / “Input 2”) · on a Scarlett, a condenser mic needs the 48V button ON · the cable is pushed in fully · Windows: Settings › Sound › Input, the mic is not muted and its volume is up.`);
    return { res, set };
  }
  if (l.peak < 0.004) {
    add('bad', `Almost no voice signal (loudest ${Math.round(dB(l.peak))} dB).`,
      'Turn the Gain knob on the Scarlett up (ring green while singing) · condenser mic: press 48V · check you picked the right input (Input 1 / 2) · move closer (a hand’s width from the mic).');
  }
  // 2. browser filters (they make vocals sound like a phone call)
  if (set.echoCancellation || set.noiseSuppression || set.autoGainControl) {
    add('warn', 'This browser kept some phone-call filters on (echo / noise / auto-volume).',
      'Use Chrome or Edge for the cleanest sound, and make sure Windows “Audio enhancements” is off for the mic (Settings › Sound › your mic › Audio enhancements: Off).');
  } else add('ok', 'Raw recording: no phone-call filters.');
  // 3. clipping
  if (l.over > 8) add('bad', 'Too loud: your voice hits 0 dB and distorts (clipping).', 'Turn the Gain knob on the Scarlett down until its ring stays green / yellow on your loudest notes (never red). Mic volume here: 100%.');
  else if (l.peak > 0.5) add('ok', `Good level: loudest part ${Math.round(dB(l.peak))} dB.`);
  else if (l.peak >= 0.004) add(l.peak < 0.06 ? 'warn' : 'ok', `Loudest part ${Math.round(dB(l.peak))} dB${l.peak < 0.06 ? ' — a bit quiet' : ' — fine'}.`, l.peak < 0.06 ? 'Raise the gain a little: aim for −12 to −6 dB on your loudest part.' : '');
  // 4. background noise / hiss
  const floor = dB(q.rms);
  if (floor > -40) add('bad', `Lots of background noise / hiss while quiet (${Math.round(floor)} dB).`, 'Turn off fans / AC, move away from the computer, lower the gain a little and sing closer instead. If the hiss is steady even with nothing plugged in, the cable or the mic may be faulty.');
  else if (floor > -52) add('warn', `Some background noise while quiet (${Math.round(floor)} dB).`, 'Fine for demos. For the cleanest vocal: a quieter room, sing closer, gain slightly lower.');
  else add('ok', `Quiet background (${Math.round(floor)} dB).`);
  // 5. hum (mains 50/60 Hz and its overtones)
  const humAt = (base) => Math.sqrt([1, 2, 3].reduce((s, m) => s + tone(quiet, base * m, sr) ** 2, 0));
  const hum = Math.max(humAt(50), humAt(60));
  if (q.rms > 0.0005 && hum > q.rms * 0.55) {
    add('bad', `Electrical hum / buzz (${humAt(60) > humAt(50) ? '60' : '50'} Hz).`,
      'Usually a “ground loop”: unplug the laptop charger and test again · plug the Scarlett straight into the computer (no USB hub) · keep the mic cable away from power cables · use an XLR cable for the mic.');
  } else add('ok', 'No electrical hum.');
  // 6. static / crackle / clicks
  const cq = clicks(quiet, true); const cl = clicks(loud, false);
  const perSec = (cq / 3) + (cl / 4);
  if (cq > 3 || cl > 8) {
    add('bad', `Static / crackle detected (${cq + cl} clicks in 7 s).`,
      'Wiggle the cable at both ends: if the crackle changes, replace the cable · Focusrite Control › Settings: raise the Buffer Size (e.g. 256) · set Windows sound to 48000 Hz for the Scarlett (Sound › Scarlett › Properties › Advanced) · close other apps using audio · no USB hub.');
  } else if (perSec > 0.3) add('warn', 'A few small clicks.', 'Could be mouth or mic-stand noise. If you hear crackle in the recording, try another cable / USB port.');
  else add('ok', 'No static or crackle.');
  // 7. dropouts
  const dq = dropouts(quiet) + dropouts(loud);
  if (dq > 1) add('bad', `Dropouts: the audio cut out ${dq} times.`, 'The computer missed audio: close heavy apps / browser tabs, plug the laptop in, use a USB port directly on the computer, raise the Scarlett buffer size in Focusrite Control.');
  // 8. DC offset (a faulty mic / interface pushes the waveform off-centre)
  if (Math.abs(q.mean) > 0.01) add('warn', 'The signal is off-centre (DC offset).', 'Often a faulty cable, mic or input. Try another cable or the other input.');
  // 9. sample rate mismatch (a common crackle cause on Windows)
  if (set.sampleRate && Math.abs(set.sampleRate - sr) > 1) {
    add('warn', `The mic runs at ${set.sampleRate / 1000} kHz but the studio at ${sr / 1000} kHz.`, 'Set both to 48000 Hz: Windows Sound settings › Scarlett (input AND output) › Advanced › 48000 Hz, then reload this page.');
  }
  // 10. voice vs background
  const snr = dB(l.rms) - floor;
  if (l.peak >= 0.004 && snr < 20) add('warn', `Your voice is only ${Math.round(snr)} dB above the background.`, 'Sing closer to the mic and lower the background noise; aim for at least 30 dB.');
  return { res, set };
}
