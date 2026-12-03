// Sound library: loops made on the fly in the song's key and tempo
// (drums, chords, bass, melodies). Every loop is a notes clip, so it can be
// edited in the piano roll / drum editor after it is added.
import { chordOn, PROGRESSIONS, SCALES } from './engine.js';
import { PRESETS, ROW_PADS } from './beats.js';
import { L, ic } from './icons.js';

const PROG_IDS = ['classic', 'emotional', 'dark', 'dreamy'];

export function loops(app) {
  const beat = 60 / app.settings.bpm;
  const six = beat / 4;
  const bar = beat * 4;
  const { key, scale } = app.settings;
  const chord = (prog, b) => chordOn(PROGRESSIONS[prog].degrees[b % 4], key, scale, 48);
  const list = [];
  // drums (from the Beat maker's ready beats), 4 bars
  for (const [id, p] of Object.entries(PRESETS)) {
    if (id === 'empty') continue;
    list.push({
      id: `drum-${id}`, cat: 'Drum loops', name: p.name, inst: 'pads', kind: 'beat', bars: 4,
      notes: () => {
        const out = [];
        for (let b = 0; b < 4; b += 1) {
          p.rows.forEach((row, r) => [...row].forEach((ch, s) => {
            if (ch === 'x' || ch === 'o') out.push({ m: ROW_PADS[r], t: (b * 16 + s) * six, d: six, v: ch === 'x' ? 1 : 0.55, o: { note: Math.max(28, Math.min(40, chord('classic', b)[0] - 12)) } });
          }));
        }
        return out;
      },
    });
  }
  // chords: every progression × a few playing styles
  const styles = [
    ['Piano chords', 'sf_grand', (ch, b) => ch.map((m) => ({ m, t: b * bar, d: bar * 0.95, v: 0.7 })).concat([{ m: ch[0] - 12, t: b * bar, d: bar * 0.95, v: 0.6 }])],
    ['Rhodes stabs', 'sf_rhodes', (ch, b) => [0, 1.5, 2.5].flatMap((q) => ch.map((m) => ({ m, t: b * bar + q * beat, d: beat * 0.8, v: 0.65 })))],
    ['String pad', 'sf_strings', (ch, b) => ch.map((m) => ({ m: m + 12, t: b * bar, d: bar, v: 0.55 }))],
    ['Guitar strums', 'kguitar', (ch, b) => [0, 1, 1.5, 2.5, 3].flatMap((q, i) => [ch[0] - 12, ...ch, ch[0] + 12].map((m, j) => ({ m, t: b * bar + q * beat + j * 0.014 * (i % 2 ? -1 : 1) + (i % 2 ? 0.07 : 0), d: beat * 0.9, v: i % 2 ? 0.55 : 0.8 })))],
    ['Pluck arpeggio', 'pluck', (ch, b) => Array.from({ length: 8 }, (_, i) => ({ m: [ch[0], ch[1], ch[2], ch[0] + 12][i % 4] + 12, t: b * bar + i * beat / 2, d: beat / 2, v: 0.7 }))],
  ];
  for (const prog of PROG_IDS) {
    for (const [sname, inst, gen] of styles) {
      list.push({
        id: `chords-${prog}-${inst}`, cat: 'Chords & instruments', name: `${sname} · ${PROGRESSIONS[prog].name.split(' (')[0]}`, inst, kind: 'keys', bars: 4,
        notes: () => Array.from({ length: 4 }, (_, b) => gen(chord(prog, b), b)).flat(),
      });
    }
  }
  // bass lines
  const bassStyles = [
    ['Bass · long notes', 'sf_fbass', (r, b) => [{ m: r, t: b * bar, d: bar * 0.95, v: 0.85 }]],
    ['Bass · bouncy 8ths', 'sf_fbass', (r, b) => [0, 1.5, 2, 3, 3.5].map((q, i) => ({ m: i === 4 ? r + 12 : r, t: b * bar + q * beat, d: beat * 0.45, v: 0.85 }))],
    ['Synth bass · pulse', 'bass', (r, b) => Array.from({ length: 8 }, (_, i) => ({ m: r, t: b * bar + i * beat / 2, d: beat * 0.35, v: i % 2 ? 0.6 : 0.85 }))],
  ];
  for (const prog of PROG_IDS) {
    for (const [sname, inst, gen] of bassStyles) {
      list.push({
        id: `bass-${prog}-${sname}`, cat: 'Bass lines', name: `${sname} · ${PROGRESSIONS[prog].name.split(' (')[0]}`, inst, kind: 'keys', bars: 4,
        notes: () => Array.from({ length: 4 }, (_, b) => gen(chord(prog, b)[0] - 12, b)).flat(),
      });
    }
  }
  // melodies in the key
  const steps = SCALES[scale];
  const note = (deg, oct = 5) => 12 * oct + key + steps[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);
  const motifs = [
    ['Bell melody', 'sf_vibes', [[0, 0, 1], [2, 1, 1], [4, 2, 1], [2, 3, 1], [1, 4, 2], [0, 6, 2], [4, 8, 1], [5, 9, 1], [4, 10, 2], [2, 12, 4]]],
    ['Piano hook', 'sf_grand', [[4, 0, 0.5], [4, 0.5, 0.5], [2, 1, 1], [0, 2, 1.5], [1, 4, 0.5], [2, 4.5, 0.5], [1, 5, 1], [-1, 6, 2], [4, 8, 0.5], [4, 8.5, 0.5], [5, 9, 1], [4, 10, 1], [2, 11, 1], [0, 12, 4]]],
    ['Flute line', 'sf_flute', [[0, 0, 2], [2, 2, 1], [4, 3, 1], [5, 4, 3], [4, 7, 1], [2, 8, 2], [1, 10, 2], [0, 12, 4]]],
    ['Lead synth riff', 'lead', [[0, 0, 0.5], [0, 0.5, 0.5], [2, 1, 0.5], [0, 1.5, 0.5], [4, 2, 1], [3, 3, 1], [0, 4, 0.5], [0, 4.5, 0.5], [2, 5, 0.5], [0, 5.5, 0.5], [5, 6, 1], [4, 7, 1]]],
  ];
  for (const [name, inst, m] of motifs) {
    list.push({
      id: `mel-${name}`, cat: 'Melodies', name, inst, kind: 'keys', bars: 4,
      notes: () => m.map(([deg, at, len]) => ({ m: note(deg), t: at * beat, d: len * beat * 0.95, v: 0.75 })),
    });
  }
  return list;
}

// The library panel inside the Song view.
export function libraryPanel(app, { addLoop, preview }) {
  const { h } = app;
  const body = h('div', { class: 'ms-lib-body' });
  const search = h('input', { type: 'search', placeholder: 'Search sounds…', 'aria-label': 'Search sounds', class: 'ms-lib-search' });
  let cat = 'Drum loops';
  const catBar = h('div', { class: 'ms-chips' });
  function draw() {
    const all = loops(app);
    const cats = [...new Set(all.map((l) => l.cat))];
    catBar.replaceChildren(...cats.map((c) => h('button', { type: 'button', class: `ms-chip${c === cat ? ' on' : ''}`, onclick: () => { cat = c; draw(); } }, c)));
    const q = search.value.trim().toLowerCase();
    const items = all.filter((l) => (q ? l.name.toLowerCase().includes(q) : l.cat === cat));
    body.replaceChildren(...items.map((l) => {
      const row = h('div', { class: 'ms-lib-item', draggable: 'true', title: 'Drag onto the timeline, or press Add' },
        ic(l.cat === 'Drum loops' ? 'drum' : l.cat === 'Melodies' ? 'music' : 'piano'),
        h('span', {}, h('b', {}, l.name), h('small', {}, `${l.bars} bars · ${app.keyLabel()} · ${app.settings.bpm} BPM`)),
        h('button', { class: 'btn small', type: 'button', 'aria-label': `Preview ${l.name}`, onclick: () => preview(l) }, L('play', 'Preview')),
        h('button', { class: 'btn small primary', type: 'button', onclick: () => addLoop(l) }, L('plus', 'Add')));
      row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-sa-loop', l.id); e.dataTransfer.effectAllowed = 'copy'; app.dragging = 'beat'; });
      row.addEventListener('dragend', () => { app.dragging = null; });
      return row;
    }));
  }
  search.addEventListener('input', draw);
  app.onChange((p) => { if ('key' in p || 'scale' in p || 'bpm' in p) draw(); });
  draw();
  const el = h('details', { class: 'panel ms-lib' },
    h('summary', {}, L('layers', 'Sound library (loops in your key & tempo)')),
    h('div', { class: 'ms-lib-tools' }, search, catBar),
    body,
    h('p', { class: 'hint' }, 'Every loop is made to fit your song’s key and tempo. Drag one onto a track, or press Add (it goes at the playhead). Added loops can be changed note by note with “Edit notes”.'));
  return { el, refresh: draw, byId: (id) => loops(app).find((l) => l.id === id) };
}
