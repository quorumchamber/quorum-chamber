// Ling-3.0's other kind of attention (Kimi Delta Attention). A layer of GLM keeps a key and a value for every word it has
// read; a layer of this kind keeps one table a head, of the same size after ten words and after ten thousand. Every word lets
// the table fade a little, corrects what it holds under the word's key, and reads its own answer off it (delta.wat).
//
// Follows the published implementation (modeling_bailing_moe_v3.py and flash-linear-attention's kernel).
import { exp, silu } from '../model/exp.ts';
import { DELTA_WASM } from './delta.wasm.ts';
import { product, type FloorShape, type Mat, type Mats, type Source } from './floor.ts';
import type { Lies, Stretch } from './stretch.ts';

/** Every `every`th layer looks back at each word like GLM's, the ones between keep tables. `head`: rows and columns of one. `conv`: a word's key, query and value are mixed with those of this many words, itself last. `low`: a table keeps e^low of a row at least. */
export type Delta = { every: number; head: number; conv: number; low: number };
export const keepsTable = (s: FloorShape, layer: number) => !!s.delta && layer % s.delta.every !== s.delta.every - 1;

const TINY = 1e-6; // under the root where a key and a query are brought to length one

type Kernel = { mem: WebAssembly.Memory; word: (from: number, to: number, kp: number, vp: number, k: number, q: number, g: number, v: number, out: number, beta: number, K: number, V: number) => void };
let compiled: WebAssembly.Module | undefined;

/** What one word does to every head's table, the heads one after the other. `raw` is its query, key and value before they were mixed with those of the words before. */
type Step = { k: Float32Array; q: Float32Array; g: Float32Array; v: Float32Array; beta: Float32Array; raw: Float64Array };
/** One of the two sides of a layer's memory: how many words are in it, and the last few as they were before they were mixed. */
type Side = { count: number; tail: Float64Array[] };

/** Bytes a conversation takes in each layer that keeps tables, whatever its length. */
export const tableBytes = ({ heads, delta }: FloorShape) => (delta ? 2 * 4 * heads * (delta.head * delta.head + 2 * delta.head) : 0);

/**
 * One layer's tables. There are two sides: a pass reads one and writes the other, so what was there before the last pass is
 * still known, and words that turn out wrong can be taken back.
 */
export class Tables {
  private readonly k: Kernel;
  private readonly f: Float32Array;
  private readonly side: number;
  private readonly page: number;
  private sides: [Side, Side] = [{ count: 0, tail: [] }, { count: -1, tail: [] }];
  private now: 0 | 1 = 0;
  /** Does the first `n` words of the last pass again. Without it only all of them can be taken back. */
  private redo?: (n: number) => void;

  constructor(readonly heads: number, readonly head: number, private readonly conv: number) {
    if (head % 16) throw new Error('a table must have a multiple of 16 columns');
    this.side = 4 * heads * (head * head + 2 * head);
    this.page = 2 * this.side;
    this.k = new WebAssembly.Instance((compiled ??= new WebAssembly.Module(Buffer.from(DELTA_WASM, 'base64')))).exports as unknown as Kernel;
    this.k.mem.grow(Math.ceil((this.page + 4 * 5 * heads * head) / 65536));
    this.f = new Float32Array(this.k.mem.buffer);
  }

  get count() { return this.sides[this.now].count; }
  /** The last words read, before they were mixed: fewer than `conv`. */
  get tail() { return this.sides[this.now].tail; }
  private bytes(side: 0 | 1) { return new Uint8Array(this.k.mem.buffer, side * this.side, this.side); }

  /** The longest start of what it read that is still here and no longer than `most` words: 0 where there is none. */
  start(most: number) { return Math.max(0, ...this.sides.map((s) => s.count).filter((n) => n <= most)); }
  /** Forgets all of it. */
  clear() {
    new Uint8Array(this.k.mem.buffer, 0, 2 * this.side).fill(0);
    this.sides = [{ count: 0, tail: [] }, { count: -1, tail: [] }];
    this.now = 0; this.redo = undefined;
  }
  /** Whether it can be taken back to its first `count` words. */
  can(count: number) { const was = this.sides[this.now ? 0 : 1].count; return count === this.count || count === was || (!!this.redo && was >= 0 && count > was && count < this.count); }
  back(count: number) {
    if (count === this.count) return;
    if (!this.can(count)) throw new Error(`these tables hold ${this.count} words and cannot go back to ${count}`);
    const { redo, sides } = this;
    sides[this.now].count = -1;
    this.now = this.now ? 0 : 1;
    this.redo = undefined;
    if (count > this.count) redo!(count - this.count);
  }

  /** Lets `work` turn one side into the other, which has taken in `words` more afterwards, the last of them `raws`. `redo` is only kept until the next pass. */
  pass(words: number, raws: Float64Array[], work: (from: Uint8Array, to: Uint8Array) => void, redo?: (n: number) => void) {
    const from = this.now, to = from ? 0 : 1;
    work(this.bytes(from), this.bytes(to));
    this.sides[to] = { count: this.count + words, tail: [...this.tail, ...raws].slice(1 - this.conv) };
    this.now = to;
    this.redo = redo;
  }

  /** Reads words, and gives every head's answer to each. */
  read(steps: Step[]): Float32Array[] {
    const { heads, head, k, f, page, side } = this, n = heads * head, from = this.now, to = from ? 0 : 1;
    const [atK, atQ, atG, atV, atOut] = [0, 1, 2, 3, 4].map((i) => page + 4 * i * n), table = 4 * head * head, kp = heads * table, vp = kp + 4 * n;
    this.bytes(to).set(this.bytes(from).subarray(kp), kp);
    const outs = steps.map((s, i) => {
      f.set(s.k, atK / 4); f.set(s.q, atQ / 4); f.set(s.g, atG / 4); f.set(s.v, atV / 4);
      for (let h = 0; h < heads; h++) {
        const o = 4 * h * head, into = to * side;
        k.word((i ? to : from) * side + h * table, into + h * table, into + kp + o, into + vp + o, atK + o, atQ + o, atG + o, atV + o, atOut + o, s.beta[h], head, head);
      }
      return f.slice(atOut / 4, atOut / 4 + n);
    });
    this.sides[to] = { count: this.count + steps.length, tail: [...this.tail, ...steps.map((s) => s.raw)].slice(1 - this.conv) };
    this.now = to;
    this.redo = (n) => { this.read(steps.slice(0, n)); };
    return outs;
  }

  /** The first `count` words of another conversation, in place of this one's. */
  copy(from: Tables, count: number) {
    const side = from.sides[0].count === count ? 0 : 1;
    if (from.sides[side].count !== count) throw new Error(`that conversation cannot be cut at ${count} words`);
    this.bytes(this.now).set(from.bytes(side));
    this.sides[this.now] = { ...from.sides[side] };
    this.sides[this.now ? 0 : 1].count = -1;
    this.redo = undefined;
  }
}

/** Everything the C kernel reads of a layer that keeps tables, where it lies. */
export type TableLies = Record<'q' | 'k' | 'v' | 'f' | 'g' | 'o', Lies> & { beta: Float32Array; mix: Float32Array; pace: Float64Array; bias: Float32Array; norm: Float32Array };

type Parts = { q: Mat; k: Mat; v: Mat; f: Mat; g: Mat; o: Mat; beta: Float32Array; mix: Float32Array[]; pace: Float32Array; bias: Float32Array; norm: Float32Array };

/** The attention of one layer that keeps tables, without the words themselves: what it adds to each. */
export class DeltaAttention {
  private constructor(private readonly s: FloorShape & { delta: Delta }, private readonly p: Parts) {}

  static async read(from: Source, layer: number, shape: FloorShape, mats: Mats): Promise<DeltaAttention> {
    const s = shape as FloorShape & { delta: Delta }, { heads, hidden, delta: { head, conv } } = s, n = heads * head, at = (name: string) => `model.layers.${layer}.attention.${name}`;
    const [q, k, v, f, g, o, beta, pace, bias, norm, ...mix] = await Promise.all([
      ...['q', 'k', 'v', 'f', 'g'].map((m) => mats(at(`${m}_proj.weight`), n, hidden)), mats(at('o_proj.weight'), hidden, n),
      from.rows(at('b_proj.weight'), 0, heads, heads, hidden), from.vector(at('A_log'), heads), from.vector(at('dt_bias'), n), from.vector(at('o_norm.weight'), head),
      ...['q', 'k', 'v'].map((m) => from.vector(at(`${m}_conv1d.weight`), n * conv)),
    ]) as [Mat, Mat, Mat, Mat, Mat, Mat, Float32Array, Float32Array, Float32Array, Float32Array, ...Float32Array[]];
    return new DeltaAttention(s, { q, k, v, f, g, o, beta, mix, pace: pace.map((a) => Math.exp(a)), bias, norm });
  }

  /** The same for the C kernel, where every matrix lies in the threads' memory. */
  lies(): TableLies | undefined {
    const { q, k, v, f, g, o, beta, mix, pace, bias, norm } = this.p, [lq, lk, lv, lf, lg, lo] = [q, k, v, f, g, o].map((m) => m.lies), all = new Float32Array(mix.reduce((n, m) => n + m.length, 0));
    if (!lq?.on.job || !lk || !lv || !lf || !lg || !lo) return undefined;
    mix.forEach((m, i) => all.set(m, i * m.length));
    return { q: lq, k: lk, v: lv, f: lf, g: lg, o: lo, beta, mix: all, pace: Float64Array.from(pace), bias, norm };
  }

  open() { const { heads, delta: { head, conv } } = this.s; return new Tables(heads, head, conv); }

  /** `hs` are the new words, evened out. The tables have read the ones before them. */
  attend(hs: Float64Array[], tables: Tables, times: (m: Mat, xs: Float64Array[]) => Float64Array[]): Float64Array[] {
    const { heads, eps, delta: { head, conv, low } } = this.s, { p } = this, n = heads * head;
    const [qs, ks, vs, fs, gs] = [p.q, p.k, p.v, p.f, p.g].map((m) => times(m, hs)), root = 1 / Math.sqrt(head), before = [...tables.tail];
    const steps = hs.map((h, t): Step => {
      const raw = new Float64Array(3 * n), beta = new Float32Array(heads), corrects = product(p.beta, heads, h.length, h), g = new Float32Array(n), mixed = [0, 1, 2].map(() => new Float32Array(n));
      raw.set(qs[t]); raw.set(ks[t], n); raw.set(vs[t], 2 * n);
      before.push(raw);
      const seen = before.slice(-conv), first = conv - seen.length; // words before the first one count as nothing
      for (let m = 0; m < 3; m++) for (let i = 0, w = p.mix[m], at = m * n, out = mixed[m]; i < n; i++) {
        let sum = 0;
        for (let j = 0; j < seen.length; j++) sum += w[i * conv + first + j] * seen[j][at + i];
        out[i] = silu(sum);
      }
      const [q, k, v] = mixed;
      for (let a = 0; a < heads; a++) {
        const from = a * head, to = from + head;
        let qq = 0, kk = 0;
        for (let i = from; i < to; i++) { qq += q[i] * q[i]; kk += k[i] * k[i]; }
        const qs = root / Math.sqrt(qq + TINY), ks = 1 / Math.sqrt(kk + TINY);
        for (let i = from; i < to; i++) { q[i] *= qs; k[i] *= ks; g[i] = exp(low / (1 + exp(-p.pace[a] * (fs[t][i] + p.bias[i])))); }
        beta[a] = 1 / (1 + exp(-corrects[a]));
      }
      return { q, k, v, g, beta, raw };
    });
    const found = tables.read(steps).map((out, t) => {
      const y = new Float64Array(n), gate = gs[t];
      for (let a = 0; a < n; a += head) {
        let square = 0;
        for (let i = a; i < a + head; i++) square += out[i] * out[i];
        const even = 1 / Math.sqrt(square / head + eps);
        for (let i = 0; i < head; i++) y[a + i] = (out[a + i] * even * p.norm[i]) / (1 + exp(-gate[a + i]));
      }
      return y;
    });
    return times(p.o, found);
  }
}
