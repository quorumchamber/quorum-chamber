// The floor's part of a layer as a few long stretches of work instead of many short ones. Each stretch is one job of
// native.c that all threads share: a product and the one next to it, or everything a head has to do. What lies between two
// products, evening out, rounding, turning, happens in C too. The numbers are those of floor.ts, bit for bit, and floor.ts
// is what runs wherever there is no kernel compiled for the chip.
import type { Share } from '../real/past.ts';
import type { TableLies, Tables } from './delta.ts';
import { Notes } from './notes.ts';
import { BLOCK, TOGETHER, matrixBytes, type ExpertShape } from './q4.ts';
import { best, lately, opened, type Index, type Picked } from './seek.ts';

/** The threads that do it (src/glm/floor-threads.ts): how many, how they are given a job, and where a view lies for one. */
export type Crew = { readonly size: number; readonly job?: Share; at(view: ArrayBufferView): number };
/** A packed matrix in the memory all threads read: where each packing lies, and its size. */
export type Lies = { on: Crew; at: number[]; rows: number; cols: number };
/** Weights to even a vector out with, as C reads them. */
export type Even = Float64Array;

/** Words taken through a layer at once. More are taken in turns: they only look back, so nothing changes. */
export const MOST = 64;
/** After a pass of no more words than this, tables can be taken back to any of them: a guess is this long at most. */
const AGAIN = 12;
/** Multiplications a piece of a product is worth going back to the counter for. */
const PIECE = 2 ** 17;
const NUMBERS = 11, PRODUCTS = 512;
/** Blocks of eight words of an index gone over in one piece: 128 KB of them. */
const PASSED = 32;
/** New words that look back side by side: the notes are fetched once for all of them. */
const SIDE = 16;

/** For a conversation longer than `keep`: this layer's index if it has one, and where each word looks, filled in by a layer that has. */
export type Far = { keep: number; own?: Index; picked: Picked };

/** Vectors laid out for a product: their integers, what is taken off again, their scales. */
type Laid = { q: number; fix: number; scales: number; n: number; t: number; by: () => Float64Array };
type Numbers = { v: Float64Array; at: number };

/** Memory for one stretch after another. Nothing in it outlives the call that filled it. */
export class Stretch {
  private readonly places = new Map<string, { bytes: number; view: Uint8Array; at: number }>();
  private readonly table: { v: Float64Array; at: number };
  private readonly asks: { v: Float64Array; at: number };
  private angles: Float64Array = new Float64Array(0);
  private readonly desks = new Map<string, Notes>();
  private static readonly of = new WeakMap<Crew, Stretch>();

  private constructor(private readonly on: Crew) {
    this.table = this.numbers('table', NUMBERS * PRODUCTS);
    this.asks = this.numbers('asks', 20);
  }
  static on(threads: Crew) {
    let s = this.of.get(threads);
    if (!s) this.of.set(threads, (s = new Stretch(threads)));
    return s;
  }

  /** `bytes` under this name, the same ones as last time where they are enough. */
  private room(name: string, bytes: number) {
    let p = this.places.get(name);
    if (!p || p.bytes < bytes) { const view = new Uint8Array(new SharedArrayBuffer(Math.ceil(bytes / 64) * 64)); this.places.set(name, (p = { bytes: view.length, view, at: this.on.at(view) })); }
    return p;
  }
  private numbers(name: string, n: number) { const { view, at } = this.room(name, n * 8); return { v: new Float64Array(view.buffer, 0, n), at }; }

  /** Vectors one after the other in C's reach. */
  private flat(name: string, xs: Float64Array[]) {
    const n = xs[0].length, f = this.numbers(name, xs.length * n);
    xs.forEach((x, i) => f.v.set(x, i * n));
    return f;
  }
  private lane(name: string, n: number, t: number): Laid {
    if (n % BLOCK) throw new Error(`a product in C takes whole blocks of ${BLOCK}, not ${n} values`);
    const ints = Math.ceil((t * n * 2) / 64) * 64, fixes = Math.ceil(t / TOGETHER) * TOGETHER * (n / BLOCK) * 8, { at, view } = this.room(`laid ${name}`, ints + fixes + t * 8);
    return { q: at, fix: at + ints, scales: at + ints + fixes, n, t, by: () => new Float64Array(view.buffer, ints + fixes, t) };
  }
  /** `t` vectors of `n` values, `apart` from each other, evened out when there are weights, and laid out. `stay` is where the evened ones are kept. */
  private lay(name: string, x: number, apart: number, n: number, t: number, w?: Even, eps = 0, stay = 0): Laid {
    const l = this.lane(name, n, t);
    this.on.job!(11, [x, apart, n, w ? this.on.at(w) : 0, eps, stay, l.q, l.fix, l.scales, t], t, t * n * 8);
    return l;
  }

  /** Several products at once, their answers [vector][row] under their names. */
  private times(all: { m: Omit<Lies, 'on'>; x: Laid; out: string | Numbers }[]): Numbers[] {
    const outs = all.map(({ m, x, out }) => (typeof out === 'string' ? this.numbers(out, m.rows * x.t) : out)), work = all.reduce((a, { m, x }) => a + m.rows * m.cols * m.at.length * x.t, 0), each = Math.max(PIECE, work / (this.on.size * 6)), { v, at } = this.table;
    let k = 0, first = 0;
    all.forEach(({ m, x }, i) => {
      if (m.cols !== x.n) throw new Error(`this matrix takes ${m.cols} values, got ${x.n}`);
      for (let a = 0; a < x.t; a += TOGETHER, k++) {
        const t = Math.min(TOGETHER, x.t - a), step = Math.ceil(m.rows / Math.min(m.rows, Math.ceil((m.rows * m.cols * m.at.length * t) / each)));
        v.set([first, m.rows, m.cols, x.q + a * x.n * 2, x.fix + a * (x.n / BLOCK) * 8, t, x.scales + a * 8, outs[i].at + a * m.rows * 8, m.at[0], m.at[1] ?? 0, step], k * NUMBERS);
        first += Math.ceil(m.rows / step);
      }
    });
    this.on.job!(10, [at, k], first, work);
    return outs;
  }

  /** Rows of published weights times `t` words of `n` values. */
  private rowsOf(w: Float32Array, rows: number, x: number, n: number, t: number, out: number) {
    const step = t >= this.on.size * 2 ? rows : Math.max(8, Math.ceil(rows / (this.on.size * 2) / 4) * 4);
    this.on.job!(13, [x, n, this.on.at(w), rows, out, step], t * Math.ceil(rows / step), t * n * rows);
  }

  /** The cosines and sines of the words' places, `rope` numbers a word. The same in every layer, so they are worked out once. */
  private turns(upTo: number, rope: number, theta: number) {
    const have = this.angles.length / rope;
    if (upTo > have) {
      const more = new Float64Array(new SharedArrayBuffer(Math.max(256, upTo, have * 2) * rope * 8));
      more.set(this.angles);
      for (let p = have; p < more.length / rope; p++) for (let i = 0; i < rope / 2; i++) { const angle = p / theta ** ((2 * i) / rope); more[p * rope + i] = Math.cos(angle); more[p * rope + rope / 2 + i] = Math.sin(angle); }
      this.angles = more;
    }
    return this.angles;
  }

  /** What the words find looking back, added to them; `at` is the first one's place. On a second lap they also look at what the `first` one kept, and at their own last `window` words only. */
  attend(a: { qa: Lies; qn: Even; qb: Lies; ka: Lies; kn: Even; keys: Lies[]; values: Lies[]; o: Lies; open?: Float32Array; index?: { q: Lies; k: Lies; norm: Float32Array; bias: Float32Array; open: Float32Array } }, s: { hidden: number; heads: number; nope: number; rope: number; value: number; kvRank: number; qRank: number; theta: number; eps: number }, before: Even, inner: number, xs: Float64Array[], notes: Notes, at: number, first?: Notes, window = 0, far?: Far): Float64Array[] {
    const { hidden, heads, nope, rope, value, kvRank, qRank } = s, t = xs.length, n = nope + rope;
    if (at + t > notes.c.maxCtx) throw new Error(`there is room for ${notes.c.maxCtx} words`);
    const index = far?.own && a.index, stay = a.open || index ? this.numbers('evened', t * hidden) : undefined, seen = this.lay('seen', this.flat('x', xs).at, hidden, hidden, t, before, s.eps, stay?.at);
    const [short, tails, marks] = this.times([{ m: a.qa, x: seen, out: 'q short' }, { m: a.ka, x: seen, out: 'kv short' }, ...(index ? [{ m: index.k, x: seen, out: 'marks' }] : [])]);
    const q = this.lay('q', short.at, qRank, qRank, t, a.qn, inner), [queries, seeks] = this.times([{ m: a.qb, x: q, out: 'queries' }, ...(index ? [{ m: index.q, x: q, out: 'seeks' }] : [])]);
    const found = this.numbers('found', t * heads * value), angles = this.turns(at + t, rope, s.theta), lies = this.numbers('heads', heads * 4);
    a.keys.forEach((m, h) => lies.v.set([m.at[0], m.at[1] ?? 0, a.values[h].at[0], a.values[h].at[1] ?? 0], h * 4));
    const turns = this.on.at(angles) + at * rope * 8;
    /** `words` of them from number `w` on look back over `where`, in which the first of them has place `place`. */
    const look = (w: number, words: number, where: Notes, place: number, first?: Notes) => {
      // Four heads share what comes out of memory, unless that leaves too few pieces and everybody waits for the last one.
      const step = Math.min(words, SIDE), parts = Math.ceil(words / step), few = [4, 2].find((v) => (heads / v) * parts >= this.on.size * 3) ?? 1;
      this.asks.v.set([queries.at + w * heads * n * 8, tails.at, turns + w * rope * 8, this.on.at(a.kn), inner, this.on.at(where.f32), first ? this.on.at(first.f32) : 0, first ? window : 0, lies.at, nope, rope, value, kvRank, heads, words, place, 1 / Math.sqrt(n), found.at + w * heads * value * 8, few, step]);
      return () => this.on.job!(12, [this.asks.at, 0], Math.ceil(heads / few) * parts, heads * words * (2 * kvRank * (place + words + 8) + kvRank * (nope + value)));
    };
    const back = look(0, t, notes, at, first), near = far ? Math.min(t, Math.max(0, far.keep - at)) : t;
    this.on.job!(12, [this.asks.at, 1], 1, 0);
    if (index) this.seek(index, far!.own!, far!.picked, marks.v, seeks.v, stay!.at, hidden, t, at, (w) => angles.subarray((at + w) * rope, (at + w + 1) * rope));
    if (near === t) back(); else if (near) look(0, near, notes, at, first)();
    for (let w = near; w < t; w++) {
      const picks = far!.picked[w];
      if (!picks) throw new Error('this layer looks where the index of one before it says');
      if (!first) look(w, 1, this.gather(0, notes, picks), picks.length - 1)();
      else look(w, 1, this.gather(1, notes, lately(at + w + 1, picks.length)), picks.length - 1, this.gather(0, first, picks))();
    }
    if (a.open) {
      const open = this.numbers('open', t * heads);
      this.rowsOf(a.open, heads, stay!.at, hidden, t, open.at);
      for (let i = 0; i < t * heads; i++) for (let j = i * value, by = 1 / (1 + Math.exp(-open.v[i])); j < (i + 1) * value; j++) found.v[j] *= by;
    }
    const [y] = this.times([{ m: a.o, x: this.lay('told', found.at, heads * value, heads * value, t), out: 'y' }]);
    return xs.map((x, i) => { const out = new Float64Array(hidden), o = i * hidden; for (let d = 0; d < hidden; d++) out[d] = x[d] + y.v[o + d]; return out; });
  }

  /** New words go into a layer's index, and it says for each that is too far on to look at everything where to look. */
  private seek(a: { norm: Float32Array; bias: Float32Array; open: Float32Array }, own: Index, picked: Picked, marks: Float64Array, seeks: Float64Array, evened: number, hidden: number, t: number, at: number, by: (w: number) => Float64Array) {
    const { heads, head, keep } = own.c, all = heads * head;
    for (let w = 0; w < t; w++) own.put(at + w, marks.subarray(w * head, (w + 1) * head), a.norm, a.bias, by(w));
    if (at + t <= keep) return;
    const open = this.numbers('says', t * heads), { view, at: asked } = this.room('asked index', all * 4), out = new Float32Array(view.buffer, 0, all);
    this.rowsOf(a.open, heads, evened, hidden, t, open.at);
    for (let w = Math.max(0, keep - at); w < t; w++) {
      const count = at + w + 1, blocks = Math.ceil(count / 8), says = this.numbers('say', heads), worth = this.numbers('worth', blocks * 8);
      own.asks(seeks.subarray(w * all, (w + 1) * all), by(w), out);
      says.v.set(opened(open.v.slice(w * heads, (w + 1) * heads), heads));
      this.on.job!(19, [asked, says.at, this.on.at(own.keys.f32), head, heads, blocks, 1 / Math.sqrt(head), worth.at, PASSED], Math.ceil(blocks / PASSED), blocks * 8 * all);
      picked[w] = best(worth.v, count, keep);
    }
  }

  /** The words an index picked, side by side. Two laps of a layer are gathered on desks of their own. */
  private gather(lap: number, notes: Notes, picks: Int32Array): Notes {
    const { c } = notes, name = `desk ${lap} ${c.latent} ${c.rope}`, many = picks.length, places = this.room('picks', many * 4);
    let desk = this.desks.get(name);
    if (!desk || desk.c.maxCtx < many) this.desks.set(name, (desk = new Notes({ ...c, maxCtx: many })));
    new Int32Array(places.view.buffer, 0, many).set(picks);
    this.on.job!(20, [this.on.at(notes.f32), this.on.at(desk.f32), c.latent + c.rope, places.at, many], Math.ceil(many / 8), many * (c.latent + c.rope) * 4);
    return desk;
  }

  /** What the words find in the tables of a layer that keeps them, added to them. Bit for bit `DeltaAttention.attend`. */
  remember(a: TableLies, s: { hidden: number; heads: number; eps: number; delta?: { head: number; conv: number; low: number } }, before: Even, xs: Float64Array[], tables: Tables): Float64Array[] {
    const { hidden, heads } = s, { head, conv, low } = s.delta!, n = heads * head, t = xs.length, stay = this.numbers('evened', t * hidden), bs = this.numbers('corrects', t * heads);
    const seen = this.lay('seen', this.flat('x', xs).at, hidden, hidden, t, before, s.eps, stay.at);
    const [q, k, v, f, g] = this.times((['q', 'k', 'v', 'f', 'g'] as const).map((m) => ({ m: a[m], x: seen, out: `raw ${m}` })));
    this.rowsOf(a.beta, heads, stay.at, hidden, t, bs.at);
    // The words as they were before they were mixed: the next ones are mixed with them. After a guess all of them may have to be read again.
    const all = t > 1 && t <= AGAIN, first = all ? 0 : Math.max(0, t - conv + 1), part = (m: { v: Float64Array }, w: number, n: number) => m.v.subarray(w * n, (w + 1) * n);
    const raws = xs.slice(first).map((_, i) => { const raw = new Float64Array(3 * n); [q, k, v].forEach((m, j) => raw.set(part(m, first + i, n), j * n)); return raw; });
    const fades = all && f.v.slice(0, t * n), more = all && bs.v.slice(0, t * heads), told = this.numbers('tables', 20), found = this.numbers('found', t * n), tails = this.numbers('tails', (conv - 1) * 3 * n);
    const work = (words: number) => (from: Uint8Array, to: Uint8Array) => {
      tails.v.fill(0);
      tables.tail.forEach((raw, i, last) => tails.v.set(raw, (conv - 1 - last.length + i) * 3 * n));
      told.v.set([q.at, k.at, v.at, f.at, g.at, bs.at, tails.at, this.on.at(a.mix), this.on.at(a.pace), this.on.at(a.bias), this.on.at(a.norm), low, s.eps, this.on.at(from), this.on.at(to), found.at, heads, head, conv, words]);
      this.on.job!(16, [told.at], heads, words * heads * head * head * 4);
    };
    tables.pass(t, raws, work(t), all ? (words) => {
      raws.slice(0, words).forEach((raw, w) => [q, k, v].forEach((m, j) => m.v.set(raw.subarray(j * n, (j + 1) * n), w * n)));
      f.v.set((fades as Float64Array).subarray(0, words * n)); bs.v.set((more as Float64Array).subarray(0, words * heads));
      tables.pass(words, raws.slice(0, words), work(words));
    } : undefined);
    const [y] = this.times([{ m: a.o, x: this.lay('told', found.at, n, n, t), out: 'y' }]);
    return xs.map((x, i) => { const out = new Float64Array(hidden), o = i * hidden; for (let d = 0; d < hidden; d++) out[d] = x[d] + y.v[o + d]; return out; });
  }

  /** The words evened out as the experts see them, and how much the gate wants each expert before the squeeze. */
  gate(xs: Float64Array[], after: Even, eps: number, w: Float32Array, rows: number): { shown: Float64Array; score: Float64Array }[] {
    const t = xs.length, n = xs[0].length, stay = this.numbers('shown', t * n), score = this.numbers('score', t * rows);
    this.lay('x', this.flat('x', xs).at, n, n, t, after, eps, stay.at);
    this.rowsOf(w, rows, stay.at, n, t, score.at);
    return xs.map((_, i) => ({ shown: stay.v.slice(i * n, (i + 1) * n), score: score.v.slice(i * rows, (i + 1) * rows) }));
  }

  /** An expert of the floor's own. */
  expert({ g, u, d }: { g: Lies; u: Lies; d: Lies }, shown: Float64Array[]): Float64Array[] {
    const t = shown.length, x = this.lay('sent', this.flat('x', shown).at, g.cols, g.cols, t);
    const [gate, up] = this.times([{ m: g, x, out: 'gate' }, { m: u, x, out: 'up' }]), mid = this.lane('mid', g.rows, t);
    this.on.job!(14, [gate.at, up.at, g.rows, mid.q, mid.fix, mid.scales, t], t, t * g.rows * 32);
    const [y] = this.times([{ m: d, x: mid, out: 'y' }]);
    return shown.map((_, i) => y.v.slice(i * d.rows, (i + 1) * d.rows));
  }

  /**
   * What seats answer, as it is once it has travelled. `asked` has where each one's bytes lie and which of `xs` it is asked, up
   * to `TOGETHER` of them; the answers come one after the other in that order. The bytes are those of `GlmRuntime`.
   */
  seats({ hidden, inter }: ExpertShape, asked: { at: number; of: number[] }[], xs: Float64Array[]): Float64Array {
    const one = matrixBytes(inter, hidden), count = asked.reduce((n, a) => n + a.of.length, 0), answers = this.numbers('answers', count * hidden), laid = new Map<string, Laid>();
    const mids = this.numbers('middles', 7 * asked.length), gates = this.numbers('gates', count * inter), ups = this.numbers('ups', count * inter), sub = (p: Numbers, from: number, n: number): Numbers => ({ v: p.v.subarray(from, from + n), at: p.at + from * 8 });
    let first = 0;
    const all = asked.map(({ at, of }, i) => {
      const key = of.join(), t = of.length;
      let x = laid.get(key);
      if (!x) {
        x = this.lay(`asked ${laid.size}`, this.flat('x', of.map((k) => xs[k])).at, hidden, hidden, t);
        const by = x.by(); for (let k = 0; k < t; k++) by[k] = Math.fround(by[k]); // a vector's scale travels as a float32
        laid.set(key, x);
      }
      const mid = this.lane(`middle ${i}`, inter, t), part = { x, mid, gate: sub(gates, first * inter, t * inter), up: sub(ups, first * inter, t * inter), out: sub(answers, first * hidden, t * hidden), at };
      mids.v.set([part.gate.at, part.up.at, inter, mid.q, mid.fix, mid.scales, t], i * 7);
      first += t;
      return part;
    });
    this.times(all.flatMap(({ x, gate, up, at }) => [{ m: { at: [at], rows: inter, cols: hidden }, x, out: gate }, { m: { at: [at + one], rows: inter, cols: hidden }, x, out: up }]));
    this.on.job!(18, [mids.at], asked.length, count * inter * 32);
    this.times(all.map(({ mid, out, at }) => ({ m: { at: [at + 2 * one], rows: hidden, cols: inter }, x: mid, out })));
    this.on.job!(17, [answers.at, hidden], count, count * hidden * 16);
    return answers.v;
  }

  /** Several parts of one matrix, each for the same vectors: the output head. */
  rows(parts: Lies[], xs: Float64Array[]): Float64Array[] {
    const x = this.lay('seen', this.flat('x', xs).at, parts[0].cols, parts[0].cols, xs.length), outs = this.times(parts.map((m, i) => ({ m, x, out: `part ${i}` }))), all = parts.reduce((a, m) => a + m.rows, 0);
    return xs.map((_, k) => { const y = new Float64Array(all); let at = 0; parts.forEach((m, i) => { y.set(outs[i].v.subarray(k * m.rows, (k + 1) * m.rows), at); at += m.rows; }); return y; });
  }
}
