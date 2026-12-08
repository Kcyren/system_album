// Music Studio: make songs in the browser. Song (multitrack), Beat maker,
// Keys, Tuner and a beginner guide share one key/tempo and one microphone.
import { h, icon } from '../ui.js';
import { audio, NOTE_NAMES, openMic, load, store, loadLiveTune, loadKit, canPickOutput, setOutput } from './engine.js';
import { songView } from './song.js';
import { beatsView } from './beats.js';
import { keysView } from './keys.js';
import { tunerView } from './tuner.js';
import { launchpad } from './launchpad.js';
import { voiceBeatView } from './voicebeat.js';
import { djView } from './dj.js';
import { cloudBar } from './cloud.js';
import { collab } from './collab.js';
import { L, ic, setL } from './icons.js';
import { sliderValues } from './sliders.js';
import { knob } from './knob.js';
import { info } from './fader.js';

const SETTINGS_KEY = 'sa_music_settings';

export function musicStudio({ toast, useFile, api, upload, features, tracks = [] }) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch { saved = {}; }
  const app = {
    h, icon, toast, useFile,
    settings: { key: 9, scale: 'minor', bpm: 90, metronome: false, countIn: true, snap: true, micGain: 1, monitor: false, monitorFx: true, monitorTune: true, cleanUp: true, latencyMs: 0, micId: '', kit: 'acoustic', studioMode: false, ...saved },
    listeners: new Set(),
    onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
    set(patch) {
      Object.assign(this.settings, patch);
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* private mode */ }
      for (const fn of this.listeners) fn(patch);
      if ('key' in patch || 'scale' in patch || 'bpm' in patch) this.changed?.();
    },
    keyLabel() { return `${NOTE_NAMES[this.settings.key]} ${this.settings.scale}`; },
    customPads: new Map(),
    tracks, // the artist's site tracks (for lyrics)
    song: null,
    go: null,
    mic: null,
  };
  app.mic = micManager(app);
  if (app.settings.outId) setOutput(app.settings.outId).catch(() => {}); // the speakers / headphones you picked last time
  loadKit(app.settings.kit).catch(() => {}); // real drums (built-in ones play until they arrive)

  // ---- song settings bar (shared by every view)
  const keySel = h('select', { 'aria-label': 'Song key' }, ...NOTE_NAMES.map((n, i) => h('option', { value: String(i) }, n)));
  const scaleSel = h('select', { 'aria-label': 'Major or minor' }, h('option', { value: 'minor' }, 'minor (sad / dark)'), h('option', { value: 'major' }, 'major (happy / bright)'));
  const bpmIn = h('input', { type: 'number', min: '50', max: '220', step: '1', 'aria-label': 'Tempo (BPM)' });
  const fill = () => { keySel.value = String(app.settings.key); scaleSel.value = app.settings.scale; bpmIn.value = String(app.settings.bpm); };
  fill();
  app.onChange(fill);
  keySel.addEventListener('change', () => app.set({ key: Number(keySel.value) }));
  scaleSel.addEventListener('change', () => app.set({ scale: scaleSel.value }));
  bpmIn.addEventListener('change', () => app.set({ bpm: Math.min(220, Math.max(50, Math.round(Number(bpmIn.value) || 90))) }));
  let taps = [];
  const tapBtn = h('button', {
    class: 'btn small', type: 'button', title: 'Tap along with the beat 4+ times to set the tempo',
    onclick: () => {
      const now = performance.now();
      taps = [...taps.filter((t) => now - t < 2500), now];
      if (taps.length >= 3) {
        const gaps = taps.slice(1).map((t, i) => t - taps[i]);
        app.set({ bpm: Math.round(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)) });
      }
      tapBtn.classList.add('tapped');
      setTimeout(() => tapBtn.classList.remove('tapped'), 90);
    },
  }, 'Tap tempo');
  // Studio mode: the Song opens as a full-window, dark DAW workspace (big timeline,
  // numbered tracks with level meters, a hardware-style counter). Esc or the button leaves it.
  const studioBtn = h('button', { class: 'btn small ms-studio-btn', type: 'button', title: 'Open the Song as a full-window studio, like a desktop recording program (Esc to leave)' });
  const showStudio = () => {
    const on = Boolean(app.settings.studioMode);
    settingsBar.closest('.ms')?.classList.toggle('studio-mode', on);
    document.documentElement.classList.toggle('ms-studio-open', on);
    setL(studioBtn, on ? 'x' : 'knob', on ? 'Exit studio' : 'Studio mode');
    studioBtn.classList.toggle('primary', !on);
  };
  studioBtn.addEventListener('click', () => {
    app.set({ studioMode: !app.settings.studioMode });
    if (app.settings.studioMode) { go('song'); window.scrollTo(0, 0); }
    showStudio();
  });
  // ---- MIDI keyboard / pads: connect from any tab, see that notes arrive, choose what the keys play
  const midiLed = h('i', { class: 'ms-midi-led', 'aria-hidden': 'true' });
  const midiText = h('span', {}, 'MIDI keyboard');
  const midiBtn = h('button', { class: 'btn small ms-midi', type: 'button', title: 'Connect a USB MIDI keyboard, Launchkey or Launchpad (Chrome / Edge)' }, midiLed, ic('keyboard'), midiText);
  const midiTarget = h('select', { class: 'ms-midi-target', 'aria-label': 'What the MIDI keys play', title: 'What the keys of your MIDI keyboard play' },
    h('option', { value: 'keys' }, 'Keys play: instrument'), h('option', { value: 'pads' }, 'Keys play: drum pads'));
  midiTarget.addEventListener('change', () => app.lp.setTarget(midiTarget.value));
  midiBtn.addEventListener('click', () => app.lp.connect());
  let ledTimer = 0;
  const showMidiState = () => {
    const on = app.lp.connected;
    midiBtn.classList.toggle('connected', on);
    midiText.textContent = on ? (app.lp.devices.length > 1 ? `${app.lp.devices.length} MIDI devices` : app.lp.name.replace(/s*MIDIs*d*$/i, '') || 'MIDI connected') : 'MIDI keyboard';
    midiBtn.title = on ? `Connected: ${app.lp.devices.join(', ') || app.lp.name}. Press to check again.` : 'Connect a USB MIDI keyboard, Launchkey or Launchpad (Chrome / Edge)';
    midiTarget.hidden = !on;
    midiTarget.value = app.lp.target;
  };
  const settingsBar = h('div', { class: 'ms-settings' },
    studioBtn,
    h('label', {}, 'Key', keySel, scaleSel, info('Key', 'The musical key of your song: the set of notes that sound right together. Major sounds happy / bright, minor sounds sad / dark. Auto-tune, chords, the keyboard and the beat all use it. Not sure? Import your instrumental: the studio finds the key for you.')),
    h('label', {}, 'Tempo', bpmIn, h('span', { class: 'muted small' }, 'BPM'), tapBtn, info('Tempo (BPM)', 'How fast the song is, in beats per minute. 70–90 = slow (R&B, lo-fi), 90–110 = medium (hip-hop, afrobeats), 120–145 = fast (dance, trap, drill). Tap tempo: tap the button along with the music 4 times or more and it finds the BPM.')),
    h('span', { class: 'ms-settings-hint' }, 'Auto-tune, chords, the keyboard and the beat all follow this.'),
    h('button', {
      class: 'btn small ms-fs', type: 'button', title: 'Full screen with bigger controls — best while making music',
      onclick: () => {
        const root = settingsBar.closest('.ms');
        if (document.fullscreenElement) { document.exitFullscreen(); return; }
        root.classList.add('big');
        root.requestFullscreen?.().catch(() => {});
      },
    }, L('fit', 'Full screen')),
    h('button', { class: 'btn small', type: 'button', title: 'Bigger buttons and timeline', onclick: () => settingsBar.closest('.ms').classList.toggle('big') }, L('zoomin', 'Bigger')),
    h('span', { class: 'ms-midi-wrap' }, midiBtn, midiTarget));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) settingsBar.closest('.ms')?.classList.remove('big'); });

  // ---- views
  const tabs = [
    ['song', 'sliders', 'Song', 'Import instrumentals, record your voice, edit, mix, export', 'Create'],
    ['beats', 'drum', 'Beat maker', 'Drum pads and a beat sequencer with ready-made beats', 'Create'],
    ['keys', 'piano', 'Keys', 'Piano keyboard, one-finger chords, record melodies', 'Create'],
    ['voice', 'mic', 'Voice → beat', 'Beatbox or hum and it becomes a beat or a melody', 'Create'],
    ['dj', 'headphones', 'DJ', 'Two decks and a crossfader: mix songs like a DJ', 'Perform'],
    ['tuner', 'tuner', 'Tuner', 'See which note you are singing', 'Tools'],
    ['guide', 'help', 'How to', 'Step-by-step guide for beginners', 'Tools'],
  ];
  const made = {};
  const body = h('div', { class: 'ms-body' });
  const tabBar = h('div', { class: 'ms-tabs', role: 'tablist' });
  let current = null;
  function go(id) {
    if (current === id) return;
    made[current]?.hide?.();
    current = id;
    make(id);
    body.replaceChildren(made[id].el);
    made[id].show?.();
    tabBar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === id)));
    try { localStorage.setItem('sa_music_tab', id); } catch { /* ignore */ }
    app.onTab?.(id); // live jam: tell the others which tab you are on
  }
  // views are built once and kept (so the Launchpad can play drums/keys from any tab)
  function make(id) {
    if (!made[id]) made[id] = ({ song: songView, beats: beatsView, keys: keysView, voice: voiceBeatView, dj: djView, tuner: tunerView, guide: guideView })[id](app);
    return made[id];
  }
  app.go = go;
  tabBar.append(h('button', { type: 'button', class: 'ms-tab-start', title: 'Show “What do you want to make today?”', onclick: () => app.showStart?.() }, L('target', 'Start')),
    h('button', { type: 'button', class: 'ms-tab-keys', title: 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts', onclick: () => app.showShortcuts() }, ic('keyboard')));
  app.view = make;
  app.peek = (id) => made[id] || null; // a view only if it already exists
  app.lp = launchpad(app);
  app.lp.listeners.add(showMidiState);
  app.lp.onActivity = () => { midiLed.classList.add('on'); clearTimeout(ledTimer); ledTimer = setTimeout(() => midiLed.classList.remove('on'), 120); };
  showMidiState();
  // reconnect pads / keyboard automatically once MIDI has been allowed before
  navigator.permissions?.query({ name: 'midi', sysex: true }).then((r) => { if (r.state === 'granted') app.lp.connect(true); }).catch(() => {});
  // like the mode buttons on a controller: grouped, with a light on the one in use
  const tabGroups = new Map();
  for (const [id, iconName, label, title, group] of tabs) {
    if (!tabGroups.has(group)) tabGroups.set(group, h('div', { class: 'ms-tabgrp', role: 'group', 'aria-label': group }, h('small', { class: 'ms-tabgrp-name' }, group)));
    tabGroups.get(group).append(h('button', { type: 'button', role: 'tab', 'data-id': id, title, onclick: () => go(id) }, h('i', { class: 'ms-tab-led', 'aria-hidden': 'true' }), L(iconName, label)));
  }
  tabBar.append(...tabGroups.values());

  // the song view owns the project; make it first so other views can add to it
  made.song = songView(app);
  const cloud = cloudBar(app, { api, upload, features });
  Object.assign(app, { api, upload, features: features || {}, saveOnline: () => cloud.saveNow({ checkpoint: true }) });
  const jam = collab(app, { cloud });
  cloud.el.querySelector('.ms-cloud-actions')?.prepend(jam.el);
  let start = 'song';
  try { start = localStorage.getItem('sa_music_tab') || 'song'; } catch { /* ignore */ }
  go(tabs.some(([id]) => id === start) ? start : 'song');

  // every shortcut on one sheet ('?' anywhere in the studio)
  const SHORTCUTS = [
    ['Song', [['Space', 'Play / pause from where you are'], ['Space Space', 'Double-tap: play from the start'], ['R', 'Record (again: stop)'], ['S', 'Split the clip at the playhead'], ['Delete', 'Remove the selected clip'],
      ['← →', 'Move the playhead a beat (Shift: a bar)'], ['Home', 'Back to the start'], ['M', 'Add a marker'], ['[  ]', 'Jump to the previous / next marker or section'],
      ['H', 'History (every change, go back to any point)'], ['Ctrl + Z', 'Undo'], ['Ctrl + Y / Ctrl + Shift + Z', 'Redo'], ['Ctrl + scroll / pinch', 'Zoom the timeline']]],
    ['Lyrics (teleprompter open)', [['Enter', 'Stamp the time of the next line'], ['↑ ↓', 'Move to the line before / after']]],
    ['Beat maker & pads', [['1 2 3 4 · Q W E R · A S D F · Z X C V', 'Play the 16 pads'], ['Space', 'Play / stop the beat']]],
    ['Keys', [['A W S E D F T G Y H U J K…', 'Play notes like a piano'], ['1 – 7', 'Play the chords that fit your key'], ['Z / X', 'Octave down / up']]],
    ['Voice → beat', [['R', 'Start / stop recording']]],
    ['DJ', [['A', 'Play / pause the left deck'], ['L', 'Play / pause the right deck']]],
    ['Anywhere', [['?', 'This list'], ['Esc', 'Close this list · leave full-screen studio mode']]],
  ];
  const keysDlg = h('dialog', { class: 'ms-keys-dlg', 'aria-label': 'Keyboard shortcuts' },
    h('div', { class: 'ms-keys-head' }, h('b', {}, L('keyboard', 'Keyboard shortcuts')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => keysDlg.close() }, ic('x'))),
    h('div', { class: 'ms-keys-grid' }, ...SHORTCUTS.map(([title, rows]) => h('section', {}, h('h4', {}, title),
      h('dl', {}, ...rows.flatMap(([k, what]) => [h('dt', {}, ...k.split(' · ').map((x) => h('kbd', {}, x))), h('dd', {}, what)]))))),
    h('p', { class: 'hint' }, 'Shortcuts don’t fire while you type in a box. While Pads or Keys is open in the Song, your computer keys play the instrument.'));
  keysDlg.addEventListener('click', (e) => { if (e.target === keysDlg) keysDlg.close(); }); // click outside closes
  app.showShortcuts = () => { if (!keysDlg.isConnected) document.body.append(keysDlg); if (!keysDlg.open) keysDlg.showModal(); };

  // keyboard shortcuts go to the visible view
  const onKey = (e) => {
    if (e.key === '?' && !e.target.closest?.('input, select, textarea, [contenteditable]')) { e.preventDefault(); if (keysDlg.open) keysDlg.close(); else app.showShortcuts(); return; }
    if (keysDlg.open) return;
    if (e.key === 'Escape' && app.settings.studioMode && !document.fullscreenElement && !e.target.closest?.('input, select, textarea, dialog')) { studioBtn.click(); return; }
    if (e.target.closest?.('input, select, textarea, [contenteditable]') || e.ctrlKey && !['z', 'y'].includes(e.key.toLowerCase()) || e.altKey) return;
    made[current]?.key?.(e);
  };
  const onKeyUp = (e) => made[current]?.keyUp?.(e);
  addEventListener('keydown', onKey);
  addEventListener('keyup', onKeyUp);

  // ---- 'What do you want to make?' — goes straight to the right tool with one clear next step
  const tipBar = h('div', { class: 'ms-tip', role: 'status', hidden: true });
  const showTip = (text) => { tipBar.replaceChildren(ic('help'), h('span', {}, text), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Hide tip', onclick: () => { tipBar.hidden = true; } }, ic('x'))); tipBar.hidden = false; };
  const goals = [
    ['import', 'Record over a beat', 'I downloaded an instrumental', 'song', 'Press “Import instrumental”, pick the beat, then “Use these”. Turn the mic on below and press Record.'],
    ['drum', 'Make a beat', 'Drums, 808 and chords', 'beats', 'Pick a ready beat from the list and press Play. Tap squares to change it, then “Add to song”.'],
    ['piano', 'Play keys or guitar', 'Piano, guitar, strings…', 'keys', 'Choose a sound (try Grand piano or Acoustic guitar). Keep “Only notes in key” on so every note fits.'],
    ['grid', 'Use my Launchpad / Launchkey', 'Plug in with USB', 'beats', 'Scroll to the Launchpad panel and press Connect. Allow MIDI when the browser asks.'],
    ['mic', 'Beatbox a beat', 'Or hum a melody', 'voice', 'Choose Beatbox or Hum, press Record, wait for the 4 count-in clicks, then make the sounds. Press Stop — your beat appears with real drums.'],
    ['headphones', 'DJ a mix', 'Two decks + crossfader', 'dj', 'Load a song on each deck, play A, play B, press SYNC on B, then slide the crossfader. Record mix keeps your set.'],
    ['tuner', 'Warm up my voice', 'See if I sing in tune', 'tuner', 'Turn the mic on and sing a long note — aim for the green middle.'],
  ];
  let hideStart = false;
  try { hideStart = localStorage.getItem('sa_music_start') === 'hide'; } catch { /* ignore */ }
  const startBox = h('div', { class: 'ms-start', hidden: hideStart },
    h('div', { class: 'ms-start-head' }, h('b', {}, 'What do you want to make today?'),
      h('button', { type: 'button', class: 'btn small', onclick: () => { startBox.hidden = true; try { localStorage.setItem('sa_music_start', 'hide'); } catch { /* ignore */ } } }, 'Hide')),
    h('div', { class: 'ms-goals' }, ...goals.map(([iconName, title, sub, tab, tip]) => h('button', {
      type: 'button', class: 'ms-goal', onclick: () => { go(tab); showTip(tip); startBox.hidden = true; }, // tidy: the chooser steps aside once you've picked
    }, ic(iconName), h('b', {}, title), h('small', {}, sub)))));
  app.showStart = () => { startBox.hidden = false; window.scrollTo({ top: 0, behavior: 'smooth' }); try { localStorage.removeItem('sa_music_start'); } catch { /* ignore */ } };
  const el = h('div', { class: 'ms' }, cloud.el, startBox, settingsBar, tabBar, tipBar, body);
  const sliders = sliderValues(el); // every slider shows its number
  showStudio();
  if (app.settings.studioMode && current !== 'song') go('song');
  return {
    el,
    leave() {
      removeEventListener('keydown', onKey);
      keysDlg.remove();
      sliders.destroy();
      removeEventListener('keyup', onKeyUp);
      made.dj?.stopAll?.();
      for (const v of Object.values(made)) v?.hide?.();
      document.documentElement.classList.remove('ms-studio-open');
      app.mic.close();
      app.lp.close();
      jam.destroy();
      cloud.leave();
    },
  };
}

// ------------------------------------------------------------ microphone
// One shared microphone with input gain, a level meter and optional monitoring.
const IFACE = /focusrite|scarlett|analogue|analog 1|audio interface|usb audio codec|clarett|vocaster/i; // audio interfaces
function micManager(app) {
  const m = {
    stream: null,
    source: null,
    input: null, // gain node after the mic — record from here
    analyser: null,
    monitorNodes: null,
    split: null, chanGain: null, chanMeters: null, chanTimer: 0, using: 0, chans: 1,
    async ensure() {
      if (this.stream?.active) return true;
      if (!navigator.mediaDevices?.getUserMedia) { app.toast('This browser cannot use a microphone.'); return false; }
      const ctx = audio();
      // no mic chosen yet and a Focusrite / Scarlett is plugged in: use it (names are known once allowed)
      if (!app.settings.micId && !app.settings.micPicked) { const fr = (await this.devices()).find((d) => IFACE.test(d.label)); if (fr) app.set({ micId: fr.deviceId, micAuto: true }); }
      const want = (id) => ({
        audio: {
          deviceId: id ? { exact: id } : undefined, // exactly the mic you picked, never a different one
          // raw, clear voice: the browser's phone-call filters (echo / noise / auto-volume) are all off
          echoCancellation: false, noiseSuppression: false, autoGainControl: false,
          channelCount: { ideal: 2 }, // an interface like a Scarlett sends Input 1 and Input 2 separately
          sampleSize: { ideal: 24 },
          latency: 0,
        },
      });
      try {
        this.stream = await navigator.mediaDevices.getUserMedia(want(app.settings.micId)).catch((e) => {
          if (e?.name === 'NotAllowedError' || !app.settings.micId) throw e;
          app.toast('The microphone you picked isn’t plugged in — using the default one for now.');
          return navigator.mediaDevices.getUserMedia(want(''));
        }).catch((e) => { if (e?.name === 'NotAllowedError') throw e; return openMic(); });
        // first time allowed: the names are known now, so a plugged-in Scarlett can be picked
        if (!app.settings.micId && !app.settings.micPicked) {
          const fr = (await this.devices()).find((d) => IFACE.test(d.label));
          if (fr && this.stream.getAudioTracks()[0]?.getSettings?.().deviceId !== fr.deviceId) {
            this.stream.getTracks().forEach((t) => t.stop());
            app.set({ micId: fr.deviceId, micAuto: true });
            this.stream = await navigator.mediaDevices.getUserMedia(want(fr.deviceId));
          }
        }
      } catch {
        app.toast('Microphone blocked. Allow it in the address bar (lock / microphone icon) and try again.');
        return false;
      }
      this.source = ctx.createMediaStreamSource(this.stream);
      this.input = ctx.createGain();
      this.input.gain.value = app.settings.micGain;
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      // pick ONE input of the interface (a mic on Input 1 only would otherwise be mixed with an
      // empty Input 2: 6 dB quieter plus that input's noise)
      this.chans = this.stream.getAudioTracks()[0]?.getSettings?.().channelCount || this.source.channelCount || 1;
      this.split = ctx.createChannelSplitter(2);
      this.source.connect(this.split);
      this.chanGain = [ctx.createGain(), ctx.createGain()];
      this.chanMeters = [ctx.createAnalyser(), ctx.createAnalyser()];
      this.chanGain.forEach((g, i) => { this.chanMeters[i].fftSize = 1024; this.split.connect(this.chanMeters[i], i); this.split.connect(g, i); g.connect(this.input); });
      this.useChannel(app.settings.micInput || 'auto');
      this.input.connect(this.analyser);
      // Scarlett / Focusrite found: keep recordings raw (no clean-up) unless you chose otherwise
      const label = this.stream.getAudioTracks()[0]?.label || '';
      if (app.settings.micAuto && IFACE.test(label)) { app.set({ micAuto: false }); app.toast(`Using your audio interface: “${label}”.`); }
      // and play through it too (headphones / monitors on the Scarlett), unless you picked an output
      if (IFACE.test(label) && !app.settings.outId && canPickOutput()) {
        try {
          const out = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications' && IFACE.test(d.label));
          if (out) { await setOutput(out.deviceId); app.set({ outId: out.deviceId }); }
        } catch { /* keep the default output */ }
      }
      if (/scarlett|focusrite/i.test(label) && !app.settings.cleanUpChosen && app.settings.cleanUp) {
        app.set({ cleanUp: false });
        app.toast('Scarlett found: your recordings stay raw and clear (no automatic clean-up), ready for your DAW.');
      }
      await loadLiveTune(ctx); // so "Hear myself" can include live auto-tune
      this.monitor(app.settings.monitor);
      return true;
    },
    // 'auto' | '1' | '2' | 'both'
    useChannel(mode) {
      if (!this.chanGain) return;
      const stereo = this.chans > 1;
      clearInterval(this.chanTimer);
      const set = (a, b) => { this.chanGain[0].gain.value = a; this.chanGain[1].gain.value = b; };
      if (!stereo || mode === '1') { set(1, 0); this.using = 0; return; }
      if (mode === '2') { set(0, 1); this.using = 1; return; }
      if (mode === 'both') { set(0.5, 0.5); this.using = -1; return; }
      // auto: use the input your voice is on (checked a few times a second, very cheap)
      set(1, 0); this.using = 0;
      const buf = new Float32Array(1024);
      const lvl = (an) => { an.getFloatTimeDomainData(buf); let p = 0; for (let i = 0; i < buf.length; i += 4) p = Math.max(p, Math.abs(buf[i])); return p; };
      let lead = 0;
      this.chanTimer = setInterval(() => {
        if (!this.stream?.active) { clearInterval(this.chanTimer); return; }
        const a = lvl(this.chanMeters[this.using]); const b = lvl(this.chanMeters[1 - this.using]);
        // the other input is clearly louder (x6 = 15 dB) for about a second: switch to it
        lead = b > 0.02 && b > a * 6 ? lead + 1 : 0;
        if (lead >= 4) { lead = 0; this.using = 1 - this.using; set(this.using ? 0 : 1, this.using ? 1 : 0); }
      }, 250);
    },
    // what is being recorded, in plain words
    describe() {
      const s = this.stream?.getAudioTracks()[0]?.getSettings?.() || {};
      const rate = Math.round((audio().sampleRate || 48000) / 100) / 10;
      const inp = this.chans > 1 ? (this.using === -1 ? 'Inputs 1+2' : `Input ${this.using + 1}`) : 'mono';
      const raw = s.echoCancellation || s.noiseSuppression || s.autoGainControl ? 'browser filters ON' : 'raw (no phone filters)';
      return `${rate} kHz · 32-bit float · ${inp} · ${raw}`;
    },
    inputLatency() {
      const s = this.stream?.getAudioTracks()[0]?.getSettings?.();
      return Number.isFinite(s?.latency) ? s.latency : 0.01;
    },
    setGain(v) { app.set({ micGain: v }); if (this.input) this.input.gain.value = v; },
    // returns { rms, peak } of the latest input (0..1)
    level() {
      if (!this.analyser) return { rms: 0, peak: 0 };
      const d = new Float32Array(this.analyser.fftSize);
      this.analyser.getFloatTimeDomainData(d);
      let s = 0; let p = 0;
      for (const v of d) { s += v * v; p = Math.max(p, Math.abs(v)); }
      return { rms: Math.sqrt(s / d.length), peak: p };
    },
    samples() {
      if (!this.analyser) return null;
      const d = new Float32Array(this.analyser.fftSize);
      this.analyser.getFloatTimeDomainData(d);
      return d;
    },
    // hear yourself in the headphones (optionally with the voice effect)
    monitor(on, chainNode) {
      if (this.monitorNodes) { try { this.input.disconnect(this.monitorNodes); } catch { /* not connected */ } this.monitorNodes = null; }
      if (!on || !this.input) return;
      const target = chainNode || app.song?.monitorInput?.() || null;
      if (!target) return;
      this.input.connect(target);
      this.monitorNodes = target;
    },
    // real microphones only (Windows also lists "Default" and "Communications" copies of the same one)
    async devices() {
      try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'); } catch { return []; }
    },
    // how late you hear yourself when monitoring through the computer (input + processing + output)
    monitorDelayMs() {
      const ctx = audio();
      return Math.round(((ctx.baseLatency || 0.01) + (ctx.outputLatency || 0.02) + this.inputLatency()) * 1000);
    },
    async switchTo(id) {
      app.set({ micId: id, micPicked: true, micAuto: false }); // your choice wins over the automatic Scarlett pick
      this.close();
      return this.ensure();
    },
    close() {
      this.monitor(false);
      clearInterval(this.chanTimer);
      try { this.source?.disconnect(); } catch { /* ignore */ }
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.source = null;
      this.input = null;
      this.analyser = null;
    },
  };
  return m;
}

// A friendly mic setup box, used by the Song and Tuner views.
export function micPanel(app, { compact = false } = {}) {
  const { h } = app;
  // peak meter in dBFS, like a DAW: green = good, yellow = loud, red = too loud (−48 … 0 dB)
  const meter = h('div', { class: 'ms-meter ms-dbmeter', title: 'Input level in dB. Aim for your loudest part to peak between −12 and −6 dB (end of the green). Click to reset the CLIP light.' },
    h('i'), h('b'), h('span', { class: 'ms-dbscale', 'aria-hidden': 'true' }, ...[-48, -36, -24, -18, -12, -6, 0].map((d) => h('em', { style: `left:${((d + 48) / 48) * 100}%` }, String(d)))));
  const note = h('span', { class: 'ms-meter-note', role: 'status' }, 'Mic off');
  const desc = h('small', { class: 'ms-mic-desc muted' });
  const devSel = h('select', { 'aria-label': 'Microphone' }, h('option', { value: '' }, 'Default microphone'));
  const inSel = h('select', { 'aria-label': 'Which input of your audio interface', title: 'Audio interface (e.g. Scarlett): the input your mic is plugged into' },
    h('option', { value: 'auto' }, 'Input: automatic'), h('option', { value: '1' }, 'Input 1'), h('option', { value: '2' }, 'Input 2'), h('option', { value: 'both' }, 'Inputs 1 + 2 (mixed)'));
  inSel.value = app.settings.micInput || 'auto';
  inSel.addEventListener('change', () => { app.set({ micInput: inSel.value }); app.mic.useChannel(inSel.value); });
  const outSel = canPickOutput() ? h('select', { 'aria-label': 'Speakers or headphones', title: 'Where you hear the studio (e.g. the Scarlett’s headphone / monitor outputs)' }, h('option', { value: '' }, 'Output: computer default')) : null;
  outSel?.addEventListener('change', async () => {
    try { await setOutput(outSel.value); app.set({ outId: outSel.value }); app.toast(outSel.value ? `Sound now plays through “${outSel.selectedOptions[0].textContent}”.` : 'Sound plays through the computer’s default output.'); } catch { app.toast('Couldn’t switch the output. Pick it in your computer’s sound settings instead.'); outSel.value = app.settings.outId || ''; }
  });
  const gain = h('input', { type: 'range', min: '0.05', max: '4', step: '0.05', value: String(app.settings.micGain), 'aria-label': 'Mic volume (input gain)' });
  gain.fmtValue = (v) => `${Math.round(v * 100)}%${Math.abs(v - 1) < 0.03 ? ' (normal)' : v > 1 ? ' louder' : ' quieter'}`; // 100% = the mic as it is
  const startBtn = h('button', { class: 'btn small primary', type: 'button' }, L('mic', 'Turn mic on'));
  const check = (key, label, title) => {
    const c = h('input', { type: 'checkbox', 'data-key': key });
    c.checked = Boolean(app.settings[key]);
    c.addEventListener('change', () => {
      app.set({ [key]: c.checked, ...(key === 'cleanUp' ? { cleanUpChosen: true } : {}) });
      if (key === 'monitor' || key === 'monitorFx' || key === 'monitorTune') app.mic.monitor(app.settings.monitor);
    });
    return h('label', { class: 'check', title }, c, label);
  };
  const latency = h('input', { type: 'range', 'data-no-readout': '', min: '-150', max: '250', step: '5', value: String(app.settings.latencyMs), 'aria-label': 'Timing fix in milliseconds' });
  const latencyOut = h('span', { class: 'muted small' });
  const showLatency = () => { latencyOut.textContent = `${app.settings.latencyMs > 0 ? '+' : ''}${app.settings.latencyMs} ms`; };
  showLatency();
  latency.addEventListener('input', () => { app.set({ latencyMs: Number(latency.value) }); showLatency(); });
  gain.addEventListener('input', () => app.mic.setGain(Number(gain.value)));

  async function fillDevices() {
    const list = await app.mic.devices();
    const named = list.some((d) => d.label);
    devSel.replaceChildren(h('option', { value: '' }, named ? 'Default microphone (Windows setting)' : 'Default microphone — click to see all'),
      ...list.map((d, i) => h('option', { value: d.deviceId }, d.label ? `${IFACE.test(d.label) ? '★ ' : ''}${d.label}${IFACE.test(d.label) ? ' — audio interface' : ''}` : `Microphone ${i + 1}`)));
    devSel.value = list.some((d) => d.deviceId === app.settings.micId) ? app.settings.micId : '';
    if (outSel) {
      let outs = [];
      try { outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications'); } catch { /* none */ }
      outSel.replaceChildren(h('option', { value: '' }, 'Output: computer default'), ...outs.map((d, i) => h('option', { value: d.deviceId }, d.label || `Output ${i + 1}`)));
      outSel.value = app.settings.outId || '';
    }
  }
  devSel.addEventListener('change', async () => { await app.mic.switchTo(devSel.value); fillDevices(); loop(); });
  // the names only show once the mic is allowed: opening the list asks once, then shows every mic
  let asking = false;
  devSel.addEventListener('pointerdown', async (e) => {
    if (asking || [...devSel.options].some((o) => o.value && !/^Microphone d+$/.test(o.textContent))) return;
    e.preventDefault();
    asking = true;
    try { if (await app.mic.ensure()) { await fillDevices(); loop(); devSel.focus(); try { devSel.showPicker?.(); } catch { /* not supported */ } } } finally { asking = false; }
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (el.isConnected) fillDevices(); });
  fillDevices();
  startBtn.addEventListener('click', async () => {
    if (await app.mic.ensure()) { fillDevices(); loop(); }
  });

  let raf = 0;
  let clipped = false; // stays lit until you click the meter, so you never miss it
  let held = -96; let heldAt = 0; let lastNote = ''; let wasOn = false;
  meter.addEventListener('click', () => { clipped = false; held = -96; });
  const pctOf = (db) => Math.max(0, Math.min(100, ((db + 48) / 48) * 100));
  function loop() {
    cancelAnimationFrame(raf);
    const on = Boolean(app.mic.stream?.active);
    startBtn.hidden = on;
    if (on) {
      const { peak } = app.mic.level();
      const db = 20 * Math.log10(peak || 1e-6);
      const t = performance.now();
      // the number holds the loudest moment for 1.5 s, then falls slowly (easy to read while singing)
      if (db >= held || t - heldAt > 1500) { held = db >= held ? db : Math.max(db, held - 0.6); if (db >= held) heldAt = t; }
      meter.style.setProperty('--lvl', `${pctOf(db)}%`);
      meter.style.setProperty('--hold', `${pctOf(held)}%`);
      if (!wasOn) { wasOn = true; for (const c of el.querySelectorAll('input[data-key]')) c.checked = Boolean(app.settings[c.dataset.key]); }
      if (peak > 0.985) clipped = true;
      meter.classList.toggle('clip', clipped);
      const n = held < -90 ? '—' : `${Math.round(held)} dB`;
      const [txt, cls] = clipped ? ['CLIPPED — turn the gain down (Scarlett: the Gain knob, keep its ring green). Click the meter to reset.', 'bad']
        : held > -6 ? [`Peak ${n} · loud: a little lower (aim −12 to −6)`, 'warn']
          : held > -18 ? [`Peak ${n} · good level ✓`, 'ok']
            : held > -32 ? [`Peak ${n} · a bit quiet: more gain or closer`, '']
              : [`Peak ${n} · very quiet: raise the gain`, 'warn'];
      if (txt !== lastNote) {
        lastNote = txt; note.textContent = txt; note.className = `ms-meter-note ${cls}`;
        const ms = app.mic.monitorDelayMs();
        desc.textContent = `${app.mic.stream.getAudioTracks()[0]?.label || 'Mic'} · ${app.mic.describe()} · hear-myself delay ≈ ${ms} ms${ms > 30 ? ' (for zero delay use the Scarlett’s Direct Monitor)' : ''}`;
      }
    } else { note.textContent = 'Mic off'; lastNote = ''; desc.textContent = ''; wasOn = false; meter.style.setProperty('--lvl', '0%'); meter.style.setProperty('--hold', '0%'); }
    if (el.isConnected) raf = requestAnimationFrame(loop);
  }
  // "Check my mic": static / crackle / hum / hiss / no signal / dropouts, with fixes
  const checkOut = h('div', { class: 'ms-miccheck', hidden: true, role: 'status' });
  const checkBtn = h('button', { class: 'btn small', type: 'button', title: 'A 7-second test: finds static, crackle, hum, hiss, a dead input, dropouts or clipping, and tells you how to fix it' }, L('mic', 'Check my mic'));
  checkBtn.addEventListener('click', async () => {
    checkBtn.disabled = true;
    checkOut.hidden = false;
    const say = (txt) => checkOut.replaceChildren(h('p', { class: 'ms-miccheck-step' }, txt));
    try {
      const { micCheck } = await import('./miccheck.js');
      const out = await micCheck(app, say);
      if (!out) { say('Turn the mic on first.'); return; }
      const bad = out.res.filter((r) => r.level === 'bad').length; const warn = out.res.filter((r) => r.level === 'warn').length;
      checkOut.replaceChildren(
        h('p', { class: `ms-miccheck-sum ${bad ? 'bad' : warn ? 'warn' : 'ok'}` }, bad ? `${bad} problem${bad > 1 ? 's' : ''} found — fixes below` : warn ? 'Mostly good — a few tips below' : 'Your mic sounds clean and healthy ✓'),
        h('ul', {}, ...out.res.map((r) => h('li', { class: r.level }, h('span', { class: 'ms-lamp', 'aria-hidden': 'true' }), h('div', {}, h('b', {}, r.title), r.fix ? h('small', {}, r.fix) : null)))),
        h('button', { class: 'btn small', type: 'button', onclick: () => { checkOut.hidden = true; } }, 'Close'));
    } catch (e) { say(`The check couldn’t run: ${e.message}`); } finally { checkBtn.disabled = false; }
  });
  const el = h('div', { class: `ms-mic${compact ? ' compact' : ''}` },
    h('div', { class: 'ms-mic-row' }, startBtn, devSel, compact ? null : inSel, compact ? null : outSel, h('span', { class: 'ms-mic-meter' }, meter, note)),
    compact ? null : desc,
    compact ? null : h('div', { class: 'ms-mic-row' }, checkBtn, h('small', { class: 'muted' }, 'Finds static, crackle, hum, hiss or a dead input in 7 seconds.')),
    compact ? null : checkOut,
    h('div', { class: 'ms-mic-row' },
      knob(gain, { label: 'Mic volume', format: (v) => `${Math.round(v * 100)}%`, reset: 1, size: 40, color: '#ff5d73', help: 'How loud your mic records. 100% = normal. Sing your loudest part and watch the meter: it should peak around −12 to −6 dB (end of the green), never red. With an audio interface like a Scarlett, set the level with the interface’s own Gain knob (its ring should stay green, never red) and leave this at 100% — that gives the cleanest sound. This knob only helps if you can’t change the gain on the interface.' }),
      compact ? null : check('monitor', 'Hear myself (use headphones!)', 'Plays your voice back in your headphones while recording. With a Scarlett, leave this OFF and press the Scarlett’s Direct Monitor button instead: you hear yourself with zero delay and no echo.'),
      compact ? null : check('monitorFx', 'with the voice effect', 'You hear the effect/reverb of the track while singing'),
      compact ? null : check('monitorTune', 'with live auto-tune', 'Hear the track’s auto-tune in your headphones while you sing. Your recording stays natural; the final auto-tune is added after.'),
    ),
    compact ? null : h('div', { class: 'ms-mic-row' },
      check('cleanUp', 'Clean up noise after recording', 'For phone / laptop mics: removes rumble, lowers hiss between lines, evens the volume. Turn OFF with a good mic or a Scarlett to keep the recording raw for your DAW.'),
      check('countIn', 'Count-in (1 bar of clicks before recording)', ''),
      check('metronome', 'Metronome', 'Click on every beat while playing/recording')),
    compact ? null : h('details', { class: 'ms-more' }, h('summary', {}, 'Timing fix (if your voice lands late or early)'),
      h('div', { class: 'ms-mic-row' }, knob(latency, { label: 'Timing fix', format: (v) => `${v > 0 ? '+' : ''}${v} ms`, reset: 0, size: 40, help: 'Moves every new recording a little in time. If your voice comes out late (after the beat), turn it right (+). If it is early, turn it left (−). 0 = no change. Bluetooth headphones usually need about +150 ms.' })),
      h('p', { class: 'hint' }, 'Bluetooth headphones add delay — wired ones are best. If your voice sounds late after recording, move this to the right (+); if early, to the left. You can also drag any clip on the timeline.')),
  );
  // call when the panel is shown again (the meter stops while it's hidden)
  el.refresh = () => { if (app.mic.stream?.active) fillDevices(); setTimeout(loop, 0); };
  el.refresh();
  return el;
}

// --------------------------------------------------------------- guide
function guideView(app) {
  const { h } = app;
  const step = (n, title, ...body) => h('li', { class: 'ms-step' }, h('span', { class: 'ms-step-n' }, n), h('div', {}, h('b', {}, title), ...body.map((b) => h('p', {}, b))));
  const goBtn = (id, label) => h('button', { class: 'btn small', type: 'button', onclick: () => app.go(id) }, label);
  const el = h('div', { class: 'panel ms-guide' },
    h('h2', {}, 'Make a song — no music knowledge needed'),
    h('div', { class: 'form-actions' }, h('button', { class: 'btn small', type: 'button', onclick: () => app.showStart() }, L('target', 'Show the “What do you want to make?” buttons'))),
    h('p', { class: 'muted' }, 'Everything here plays in your browser. Use headphones when you record so the beat doesn’t get into the mic.'),
    h('h3', {}, 'A. You already have an instrumental (downloaded beat)'),
    h('ol', { class: 'ms-steps' },
      step(1, 'Import it', 'Song → “Import instrumental”. Pick the MP3/WAV. The studio guesses its key and tempo — press “Use these”, so auto-tune matches the beat.'),
      step(2, 'Set up the mic', 'Press “Turn mic on”. Sing your loudest part: the meter should be green (“Good level”). If it says “Too loud”, lower Mic volume.'),
      step(3, 'Record', 'Tap the timeline where you want to start, press Record. You hear 1 bar of clicks, then the beat plays and you rap/sing. Press Stop. Every take goes on its own track — keep the best one.'),
      step(4, 'Make your voice sound good', 'Tap the voice track’s name → pick a Voice sound (start with “Studio vocal”) and Auto-tune (“Natural” for singing, “Hard / robotic” for that trap sound).'),
      step(5, 'Fix parts', 'Tap a clip to select it. Move the playhead and press Split to cut it, Delete to remove a bad part, or drag a clip left/right. Drag a clip’s edge to shorten it.'),
      step(6, 'Mix & export', 'Use each track’s volume slider so the voice sits nicely on the beat. Then “Publish as a new track” to put it on your site, or “Download”.')),
    h('div', { class: 'form-actions' }, goBtn('song', 'Open Song')),
    h('h3', {}, 'B. Make your own beat'),
    h('ol', { class: 'ms-steps' },
      step(1, 'Pick a ready beat', 'Beat maker → choose a style (Trap, Boom bap, Afrobeats, Lo-fi…) and press Play. Change the tempo with the BPM box.'),
      step(2, 'Change it', 'Each row is one drum. Tap squares to add/remove hits. “Surprise me” makes a new variation. Pick a chord loop to add music under the drums.'),
      step(3, 'Play the pads', 'Tap the coloured pads (or keys 1-4, Q-R, A-F, Z-V). Turn on “Tap into the beat” and the hits are saved into the pattern, perfectly on time.'),
      step(4, 'Your own sounds', 'Press “Change sounds”, tap a pad, then load a sound file or record one from the mic (a shout, a clap, “yeah!”).'),
      step(5, 'Use your Launchpad X / Launchkey', 'Plug it in with USB, scroll to the Launchpad panel and press Connect. Launchpad: bottom-left 16 pads = drums, bottom-right = chords + play + mutes, top = notes. Launchkey: play the keys, the pads are drums, knobs = volume/mix.'),
      step(6, 'Send it to the song', '“Add to song” puts 8 bars (or more) of your beat on the Song timeline. Then record over it like in A.')),
    h('div', { class: 'form-actions' }, goBtn('beats', 'Open Beat maker')),
    h('h3', {}, 'C. Add a melody'),
    h('ol', { class: 'ms-steps' },
      step(1, 'Chord buttons are a cheat code', 'Keys → the big chord buttons always fit your key. Press them in any order — it will sound right.'),
      step(2, 'Only right notes', 'Keep “Only notes in key” on: the wrong keys are switched off so every note fits.'),
      step(3, 'Record it', 'Press “Record into song”: the song plays and what you play is added as a new track.')),
    h('div', { class: 'form-actions' }, goBtn('keys', 'Open Keys')),
    h('h3', {}, 'Words you will see'),
    h('ul', { class: 'ms-glossary' },
      h('li', {}, h('b', {}, 'BPM / tempo'), ' — how fast the beat is. 70–90 slow / chill, 90–110 hip-hop, 130–150 trap (feels half-time), 100–120 afro/pop.'),
      h('li', {}, h('b', {}, 'Key'), ' — the “home” notes of a song. Auto-tune pulls your voice to these notes, so it must match the beat.'),
      h('li', {}, h('b', {}, 'Bar'), ' — 4 beats (count 1-2-3-4). Most verses are 16 bars.'),
      h('li', {}, h('b', {}, 'Track / clip'), ' — a track is a row (beat, voice, keys). A clip is a piece of sound on that row.'),
      h('li', {}, h('b', {}, 'Mute / Solo'), ' — M silences a track, S plays only that track.')),
  );
  return { el };
}

export { store, load };
