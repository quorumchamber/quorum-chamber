// How GLM-5.2 reads far (DeepSeek Sparse Attention, arXiv 2512.02556). A word doesn't look at all that came before it: a small
// index first says which 2,048 earlier words are worth a look, and the full attention only goes there. So looking back from
// word 100,000 costs about what it costs from word 2,000, and only the index still has to pass over everything.
//
// 21 of the 78 layers have an index of their own, 128 numbers a word, and the layers between them look where the last one said.
// Up to 2,048 words nothing is left out, which is the plain attention of floor.ts.
import { Notes } from './notes.ts';

/** `keep` words are looked at. Every layer up to `first` has an index, and after it one in `every`. */
export type IndexShape = { heads: number; head: number; keep: number; first: number; every: number };
/** Where each word of a pass looks, in order; null for one that looks at everything. A layer with an index fills it, the next ones read it. */
export type Picked = (Int32Array | null)[];

export const keepsIndex = (s: { index?: IndexShape }, layer: number) => !!s.index && layer >= 0 && (layer <= s.index.first || (layer - s.index.first) % s.index.every === 0);
/** What an index remembers of a word, in bytes. */
export const indexBytes = (s: { index?: IndexShape }) => (s.index?.head ?? 0) * 4;

const EPS = 1e-6;

/** Pairs of neighbours turned by the word's place, the first `by.length` numbers from `at` on; the others stay. As in floor.ts, firsts and then seconds. */
function turned(v: ArrayLike<number>, at: number, n: number, by: Float64Array, out: Float64Array | Float32Array, to: number) {
  const rope = by.length, half = rope / 2;
  for (let i = 0; i < half; i++) {
    const cos = by[i], sin = by[half + i], a = v[at + 2 * i], b = v[at + 2 * i + 1];
    out[to + i] = a * cos - b * sin;
    out[to + half + i] = b * cos + a * sin;
  }
  for (let i = rope; i < n; i++) out[to + i] = v[at + i];
}

/** What one layer's index keeps of a conversation. */
export class Index {
  readonly keys: Notes;

  constructor(readonly c: IndexShape, longest: number) { this.keys = new Notes({ heads: c.heads, latent: c.head, rope: 0, maxCtx: longest }); }

  /** Writes a word down: evened out around its mean, stretched and moved by the model's weights, turned by its place. */
  put(pos: number, k: ArrayLike<number>, norm: Float32Array, bias: Float32Array, by: Float64Array) {
    const { head } = this.c, v = new Float64Array(head), out = new Float64Array(head);
    let mean = 0, off = 0;
    for (let i = 0; i < head; i++) mean += k[i];
    mean /= head;
    for (let i = 0; i < head; i++) off += (k[i] - mean) ** 2;
    const even = 1 / Math.sqrt(off / head + EPS);
    for (let i = 0; i < head; i++) v[i] = (k[i] - mean) * even * norm[i] + bias[i];
    turned(v, 0, head, by, out, 0);
    this.keys.put(pos, out, new Float64Array(0));
  }

  /** A word's questions, one a head, side by side, turned by its place. */
  asks(q: ArrayLike<number>, by: Float64Array, out: Float32Array = new Float32Array(this.c.heads * this.c.head)): Float32Array {
    const { heads, head } = this.c;
    for (let h = 0; h < heads; h++) turned(q, h * head, head, by, out, h * head);
    return out;
  }

  /** How much each of the first `count` words is worth to one with these questions, `open` being how much each head has to say. */
  worth(asked: Float32Array, open: Float64Array, count: number): Float64Array { return this.keys.worth(asked, open, count); }
}

/** How much a head's say counts: it is shared out so that many heads don't shout louder than few. */
export const opened = (w: Float64Array, heads: number) => w.map((v) => v / Math.sqrt(heads));

/** The places of the last `n` of `count` words. */
export const lately = (count: number, n: number) => Int32Array.from({ length: n }, (_, i) => count - n + i);

let desk = new Float64Array(0);
/** The places of the `keep` highest numbers among the first `count`, in order. Of two alike the earlier one goes first. */
export function best(worth: Float64Array, count: number, keep: number): Int32Array {
  if (count <= keep) return Int32Array.from({ length: count }, (_, i) => i);
  if (desk.length < count) desk = new Float64Array(count * 2);
  const a = desk;
  a.set(worth.subarray(0, count));
  // Hoare's select: the keep-th highest ends at place keep - 1, with nothing lower before it.
  for (let lo = 0, hi = count - 1, k = keep - 1; lo < hi;) {
    const mid = (lo + hi) >> 1, x = a[lo] < a[mid] ? (a[mid] < a[hi] ? a[mid] : Math.max(a[lo], a[hi])) : (a[lo] < a[hi] ? a[lo] : Math.max(a[mid], a[hi]));
    let i = lo, j = hi;
    while (i <= j) {
      while (a[i] > x) i++;
      while (a[j] < x) j--;
      if (i <= j) { const v = a[i]; a[i++] = a[j]; a[j--] = v; }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  const edge = a[keep - 1], out = new Int32Array(keep);
  let above = 0;
  for (let i = 0; i < count; i++) if (worth[i] > edge) above++;
  for (let i = 0, n = 0, left = keep - above; n < keep; i++) if (worth[i] > edge || (worth[i] === edge && left-- > 0)) out[n++] = i;
  return out;
}
