// What a model sounds like while it reads or writes. Every word calls experts, layer by layer: an expert with a high
// number is a high note, the first layers come first, and a note is louder where a word called more of them than the other
// words did. The model decides all of that. We picked the chords, the beat and the sound of a music box.

export const RATE = 44_100;

/** `calls[layer]` are the experts that layer asked. `beats` is how long the word lasts and `chord` what is under it. */
export type Word = { text: string; calls: ArrayLike<number>[]; beats: number; chord: Chord };
export type Tune = { words: Word[]; /** experts in a layer */ per: number; /** seconds */ beat: number };
/** One key struck. `loud` is 0 to 1. */
export type Note = { at: number; midi: number; loud: number; word: number };
export type Laid = { notes: Note[]; low: { at: number; long: number; chord: Chord }[]; /** when each word begins, and the end of the last */ starts: number[]; seconds: number };

export type Chord = 'D' | 'Bm' | 'G' | 'Em' | 'A';
/** Five notes each, none of them half a step apart, so that no word can sound wrong. The first three carry the chord. */
const NOTES: Record<Chord, { root: number; own: number[]; more: number[] }> = {
  D: { root: 50, own: [2, 6, 9], more: [4, 11] },
  Bm: { root: 47, own: [11, 2, 6], more: [4, 9] },
  G: { root: 43, own: [7, 11, 2], more: [9, 4] },
  Em: { root: 52, own: [4, 7, 11], more: [9, 2] },
  A: { root: 45, own: [9, 1, 4], more: [11, 6] },
};
const FROM = 57, TO = 98, STEPS = 4, RING = 3.4;

/** The keys a chord may use, low to high. */
export const keysOf = (c: Chord): number[] => Array.from({ length: TO - FROM + 1 }, (_, i) => FROM + i).filter((m) => [...NOTES[c].own, ...NOTES[c].more].includes(m % 12));

/** Which key an expert strikes. */
export const keyOf = (expert: number, per: number, keys: number): number => Math.floor((expert * keys) / per);

/** Every call as a key, counted for each quarter of a beat. */
export function lay(t: Tune): Laid {
  const starts: number[] = [], counts: { word: number; at: number; long: number; n: number[] }[] = [];
  let at = 0.12;
  t.words.forEach((w, word) => {
    starts.push(at);
    const steps = Math.max(1, Math.round(w.beats * STEPS)), long = (w.beats * t.beat) / steps, keys = keysOf(w.chord).length, of = w.calls.length;
    for (let s = 0; s < steps; s++) {
      const n = new Array<number>(keys).fill(0);
      for (let l = Math.floor((s * of) / steps); l < Math.floor(((s + 1) * of) / steps); l++) for (let i = 0; i < w.calls[l].length; i++) n[keyOf(w.calls[l][i], t.per, keys)]++;
      counts.push({ word, at: at + s * long, long, n });
    }
    at += w.beats * t.beat;
  });
  starts.push(at);

  // How much of a step a key gets anyway. Every chord has about as many keys, so a place among them is comparable.
  const most = Math.max(...counts.map((c) => c.n.length)), usual = new Array<number>(most).fill(0);
  let steps = 0;
  for (const c of counts) { const all = c.n.reduce((a, b) => a + b, 0); if (!all) continue; steps++; c.n.forEach((v, k) => { usual[k] += v / all; }); }
  const notes: Note[] = [];
  for (const c of counts) {
    const all = c.n.reduce((a, b) => a + b, 0), chord = t.words[c.word].chord, keys = keysOf(chord);
    c.n.forEach((v, k) => {
      if (!v) return;
      const want = (usual[k] / steps) * all, over = (v - want) / Math.sqrt(want + 0.5), own = NOTES[chord].own.includes(keys[k] % 12) ? 1 : 0.62;
      const loud = Math.min(1, 0.045 + own * Math.max(0, Math.min(1, (over - 0.4) / 2.6)) ** 1.4);
      notes.push({ at: c.at + (k / keys.length) * c.long * 0.7, midi: keys[k], loud, word: c.word });
    });
  }
  const low: Laid['low'] = [];
  t.words.forEach((w, i) => { const last = low.at(-1); if (last && last.chord === w.chord) last.long = starts[i + 1] - last.at; else low.push({ at: starts[i], long: starts[i + 1] - starts[i], chord: w.chord }); });
  if (low.length) low.at(-1)!.long += RING * 0.6;
  return { notes, low, starts, seconds: at + RING };
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** One key of a music box: a steel tooth, its first overtone gone almost at once, and a little of the box under it. */
function tooth(midi: number): Float32Array {
  const f = hz(midi), ring = Math.min(2.6, 1.25 * (523 / f) ** 0.55), out = new Float32Array(Math.floor(RATE * Math.min(3.2, ring * 3.2))), w = (2 * Math.PI) / RATE;
  for (let i = 0; i < out.length; i++) {
    const s = i / RATE, on = Math.min(1, s / 0.0025);
    out[i] = on * (Math.sin(w * f * i) * Math.exp(-s / ring) + 0.2 * Math.sin(w * f * 2.003 * i) * Math.exp(-s / (ring * 0.45)) + (f * 6.27 < 15_000 ? 0.13 * Math.sin(w * f * 6.27 * i) * Math.exp(-s / 0.045) : 0));
  }
  const fade = Math.floor(RATE * 0.03);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

/** The chord under the words, soft enough to miss until it changes. */
function under(left: Float32Array, right: Float32Array, at: number, long: number, chord: Chord) {
  const { root, own } = NOTES[chord], third = own[1], a = Math.floor(at * RATE), end = Math.min(left.length, Math.floor((at + long + 0.9) * RATE)), near = (pc: number, over: number) => over + ((pc - over) % 12 + 12) % 12;
  const voices: [number, number][] = [[root, 0.5], [near(own[2], root + 5), 0.26], [near(third, root + 12), 0.2], [near(own[0], root + 12), 0.14]];
  voices.forEach(([m, g], v) => {
    for (const [side, bend] of [[left, 0.9988], [right, 1.0012]] as const) {
      const w = (2 * Math.PI * hz(m) * bend) / RATE;
      for (let i = a; i < end; i++) {
        const s = (i - a) / RATE, on = s < 0.5 ? 0.5 - 0.5 * Math.cos((Math.PI * s) / 0.5) : 1, off = s > long ? Math.max(0, 1 - (s - long) / 0.9) ** 2 : 1, p = w * (i - a);
        side[i] += 0.13 * g * on * off * (0.85 + 0.15 * Math.sin(0.9 * s + v)) * (Math.sin(p) + 0.32 * Math.sin(2 * p) + 0.12 * Math.sin(3 * p));
      }
    }
    // The hammer that starts it, so a small speaker hears the change too.
    if (v === 0) { const t = tooth(m + 12); for (let i = 0; i < t.length && a + i < left.length; i++) { left[a + i] += 0.16 * t[i]; right[a + i] += 0.16 * t[i]; } }
  });
}

/** A room around it: eight delays that feed each other, each pass a little darker. */
function room(left: Float32Array, right: Float32Array, wet: number) {
  const long = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116].map((v) => Math.floor(v * 1.9)), lines = long.map((v) => new Float32Array(v)), spot = long.map(() => 0), dark = new Float64Array(8), out = new Float64Array(8);
  for (let i = 0; i < left.length; i++) {
    let sum = 0;
    for (let k = 0; k < 8; k++) { out[k] = lines[k][spot[k]]; sum += out[k]; }
    const into = 0.35 * (left[i] + right[i]), share = sum / 4;
    for (let k = 0; k < 8; k++) {
      dark[k] += 0.55 * (0.86 * (out[k] - share) - dark[k]);
      lines[k][spot[k]] = dark[k] + into;
      if (++spot[k] === long[k]) spot[k] = 0;
    }
    left[i] += wet * (out[0] - out[2] + out[4] - out[6]);
    right[i] += wet * (out[1] - out[3] + out[5] - out[7]);
  }
}

/** The whole tune as two channels, the same every time. About a second of work for twenty seconds of sound. */
export function play(t: Tune): Laid & { left: Float32Array; right: Float32Array } {
  const laid = lay(t), size = Math.ceil(laid.seconds * RATE), left = new Float32Array(size), right = new Float32Array(size), teeth = new Map<number, Float32Array>();
  for (const x of laid.notes) {
    const tone = teeth.get(x.midi) ?? tooth(x.midi), a = Math.floor(x.at * RATE), side = (x.midi - FROM) / (TO - FROM), gl = x.loud * Math.cos((0.25 + 0.5 * side) * Math.PI * 0.5), gr = x.loud * Math.sin((0.25 + 0.5 * side) * Math.PI * 0.5);
    teeth.set(x.midi, tone);
    // A faint one is over before the end of its tail matters.
    const n = Math.min(size - a, x.loud < 0.08 ? tone.length >> 1 : tone.length);
    for (let i = 0; i < n; i++) { left[a + i] += gl * tone[i]; right[a + i] += gr * tone[i]; }
  }
  for (const x of laid.low) under(left, right, x.at, x.long, x.chord);
  room(left, right, 0.3);
  let top = 0;
  for (let i = 0; i < size; i++) top = Math.max(top, Math.abs(left[i]), Math.abs(right[i]));
  const up = top ? 1.5 / top : 0, out = Math.floor(RATE * 1.4);
  for (let i = 0; i < size; i++) { const g = i > size - out ? (size - i) / out : 1; left[i] = 0.98 * g * Math.tanh(up * left[i]); right[i] = 0.98 * g * Math.tanh(up * right[i]); }
  return { ...laid, left, right };
}

/** Two channels as a .wav file, which an <audio> plays even on an iPhone with its ringer off. */
export function wav(left: Float32Array, right: Float32Array): Uint8Array<ArrayBuffer> {
  const n = left.length, b = new Uint8Array(44 + n * 4), v = new DataView(b.buffer), say = (at: number, s: string) => { for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i); };
  say(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); say(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); say(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, Math.round(32_767 * left[i]), true); v.setInt16(46 + i * 4, Math.round(32_767 * right[i]), true); }
  return b;
}

/** Six-eight, the way the poem is said: 'Twas the NIGHT before CHRISTmas, when ALL through the HOUSE. A word lasts as long as its syllables. */
const POEM: [number, Chord][] = [
  [0.5, 'D'], [0.5, 'D'], [1, 'D'], [1, 'D'], [2, 'D'], [1.5, 'Bm'], [0.5, 'Bm'], [1, 'Bm'], [1, 'G'], [1, 'G'], [1, 'G'], [3, 'A'],
  [1, 'A'], [1, 'A'], [1, 'A'], [2, 'D'], [1, 'D'], [1.5, 'G'], [0.5, 'G'], [1, 'G'], [2, 'Em'], [1, 'A'], [3, 'D'],
];
/** `picks`: eight experts for each of 75 layers for each word, base64, as web/src/data/poem.json keeps them. */
export function poem(words: string[], picks: Uint8Array, layers: number, top: number, per: number): Tune {
  if (words.length !== POEM.length) throw new Error('the beat was written for another poem');
  return { per, beat: 0.62, words: words.map((text, w) => ({ text, beats: POEM[w][0], chord: POEM[w][1], calls: Array.from({ length: layers }, (_, l) => picks.subarray((w * layers + l) * top, (w * layers + l + 1) * top)) })) };
}

const ROUND: Chord[] = ['D', 'Bm', 'G', 'A', 'D', 'G', 'Em', 'A'];
/** What the live model wrote, a chord for every four beats, home again at the end. */
export function answer(tokens: { text: string; e: number[][] }[], per: number): Tune {
  let beats = 0;
  const words = tokens.map((t, i): Word => {
    const letters = t.text.replace(/[^\p{L}\p{N}]/gu, '').length, b = i === tokens.length - 1 ? 3 : letters > 6 ? 2 : letters || /[.!?]/.test(t.text) ? 1 : 0.5;
    const chord = i >= tokens.length - 2 ? 'D' : ROUND[Math.floor(beats / 4) % ROUND.length];
    beats += b;
    return { text: t.text, calls: t.e, beats: b, chord };
  });
  return { per, beat: 0.42, words };
}
