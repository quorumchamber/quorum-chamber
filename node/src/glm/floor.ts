// The floor's half of GLM-5.2: attention, the gates, the shared expert, and the two ends that turn words into vectors and
// back. The 19,200 experts are the other half, and those are seats.
//
// Follows the published implementation (GlmMoeDsa in transformers), and test/glm-floor.test.ts holds it to that code's own
// numbers. GLM-5.2's sparse attention keeps the best 2,048 earlier tokens for each token, so up to 2,048 tokens it keeps all
// of them and is the plain attention written here. Longer conversations need the model's indexer, which this leaves out.
import type { Checkpoint } from './checkpoint.ts';

export const GLM_FLOOR = {
  hidden: 6144, heads: 64, qRank: 2048, kvRank: 512, nope: 192, rope: 64, value: 256, theta: 8e6, eps: 1e-5, wide: 12288,
  inter: 2048, experts: 256, called: 8, scale: 2.5, layers: 78, dense: 3, vocab: 154880, window: 2048,
};
export type FloorShape = typeof GLM_FLOOR;
type Source = Pick<Checkpoint, 'matrix' | 'vector' | 'rows'>;
type Mlp = { g: Float32Array; u: Float32Array; d: Float32Array; inter: number };
/** Keys and values of the tokens so far, one entry a token. */
export type Past = { k: Float64Array[]; v: Float64Array[] };
/** Which experts one token calls, and how much each answer counts. */
export type Picks = Map<number, number>;

const INNER_EPS = 1e-6; // the two norms inside attention keep the library's default, not the config's

/** One matrix times one vector, summed in float64. */
export function product(w: Float32Array, rows: number, cols: number, x: Float64Array): Float64Array {
  const out = new Float64Array(rows), four = cols - (cols % 4);
  for (let r = 0, o = 0; r < rows; r++, o += cols) {
    let a = 0, b = 0, c = 0, d = 0, i = 0;
    for (; i < four; i += 4) { a += w[o + i] * x[i]; b += w[o + i + 1] * x[i + 1]; c += w[o + i + 2] * x[i + 2]; d += w[o + i + 3] * x[i + 3]; }
    for (; i < cols; i++) a += w[o + i] * x[i];
    out[r] = a + b + c + d;
  }
  return out;
}

export function rmsNorm(x: Float64Array, w: Float32Array, eps: number): Float64Array {
  let s = 0;
  for (const v of x) s += v * v;
  const k = 1 / Math.sqrt(s / x.length + eps);
  return x.map((v, i) => v * k * w[i]);
}

function mlp({ g, u, d, inter }: Mlp, x: Float64Array): Float64Array {
  const a = product(g, inter, x.length, x), b = product(u, inter, x.length, x);
  return product(d, x.length, inter, a.map((v, i) => (v / (1 + Math.exp(-v))) * b[i]));
}

/** Turn pairs of neighbours by the token's position. The result keeps the published order: firsts, then seconds. */
function turn(v: Float64Array, at: number, n: number, position: number, theta: number, out: Float64Array, to: number) {
  for (let i = 0; i < n / 2; i++) {
    const angle = position / theta ** ((2 * i) / n), cos = Math.cos(angle), sin = Math.sin(angle), a = v[at + 2 * i], b = v[at + 2 * i + 1];
    out[to + i] = a * cos - b * sin;
    out[to + n / 2 + i] = b * cos + a * sin;
  }
}

type Attention = { qa: Float32Array; qn: Float32Array; qb: Float32Array; ka: Float32Array; kn: Float32Array; kb: Float32Array; o: Float32Array };

export class FloorLayer {
  private constructor(
    readonly layer: number, readonly s: FloorShape, private readonly before: Float32Array, private readonly after: Float32Array,
    private readonly a: Attention, private readonly own: Mlp, private readonly gate: { w: Float32Array; bias: Float32Array } | null,
  ) {}

  /** Everything of one layer except its experts: 330 MB of GLM-5.2's published weights. */
  static async read(from: Source, layer: number, s: FloorShape = GLM_FLOOR): Promise<FloorLayer> {
    const at = (n: string) => `model.layers.${layer}.${n}.weight`, q = s.nope + s.rope, sparse = layer >= s.dense;
    const own = sparse ? 'mlp.shared_experts' : 'mlp', inter = sparse ? s.inter : s.wide;
    const [before, after, qa, qn, qb, ka, kn, kb, o, g, u, d, w, bias] = await Promise.all([
      from.vector(at('input_layernorm'), s.hidden), from.vector(at('post_attention_layernorm'), s.hidden),
      from.matrix(at('self_attn.q_a_proj'), s.qRank, s.hidden), from.vector(at('self_attn.q_a_layernorm'), s.qRank), from.matrix(at('self_attn.q_b_proj'), s.heads * q, s.qRank),
      from.matrix(at('self_attn.kv_a_proj_with_mqa'), s.kvRank + s.rope, s.hidden), from.vector(at('self_attn.kv_a_layernorm'), s.kvRank), from.matrix(at('self_attn.kv_b_proj'), s.heads * (s.nope + s.value), s.kvRank),
      from.matrix(at('self_attn.o_proj'), s.hidden, s.heads * s.value),
      from.matrix(at(`${own}.gate_proj`), inter, s.hidden), from.matrix(at(`${own}.up_proj`), inter, s.hidden), from.matrix(at(`${own}.down_proj`), s.hidden, inter),
      sparse ? from.matrix(at('mlp.gate'), s.experts, s.hidden) : null, sparse ? from.vector(`model.layers.${layer}.mlp.gate.e_score_correction_bias`, s.experts) : null,
    ]);
    return new FloorLayer(layer, s, before, after, { qa, qn, qb, ka, kn, kb, o }, { g, u, d, inter }, w && bias ? { w, bias } : null);
  }

  get seated() {
    return this.gate !== null;
  }

  /** New tokens look at everything up to themselves. Adds what they find to `xs`, and their keys and values to `past`. */
  attend(xs: Float64Array[], past: Past = { k: [], v: [] }): Float64Array[] {
    const { heads, nope, rope, value, kvRank, qRank, hidden, theta, window } = this.s, q = nope + rope, { a } = this;
    if (past.k.length + xs.length > window) throw new Error(`this floor reads ${window} tokens at most`);
    return xs.map((x) => {
      const position = past.k.length, h = rmsNorm(x, this.before, this.s.eps);
      const query = product(a.qb, heads * q, qRank, rmsNorm(product(a.qa, qRank, hidden, h), a.qn, INNER_EPS)), squeezed = product(a.ka, kvRank + rope, hidden, h);
      const both = product(a.kb, heads * (nope + value), kvRank, rmsNorm(squeezed.slice(0, kvRank), a.kn, INNER_EPS)), k = new Float64Array(heads * q), v = new Float64Array(heads * value), turned = new Float64Array(rope), seen = new Float64Array(heads * value);
      turn(squeezed, kvRank, rope, position, theta, turned, 0);
      for (let i = 0; i < heads; i++) {
        const own = i * (nope + value);
        k.set(both.subarray(own, own + nope), i * q); k.set(turned, i * q + nope); v.set(both.subarray(own + nope, own + nope + value), i * value);
      }
      past.k.push(k); past.v.push(v);
      const asked = new Float64Array(q);
      for (let i = 0; i < heads; i++) {
        asked.set(query.subarray(i * q, i * q + nope)); turn(query, i * q + nope, rope, position, theta, asked, nope);
        const score = past.k.map((key) => { let s = 0; for (let j = 0, o = i * q; j < q; j++) s += asked[j] * key[o + j]; return s / Math.sqrt(q); });
        const top = Math.max(...score), weight = score.map((s) => Math.exp(s - top)), sum = weight.reduce((m, w) => m + w, 0);
        past.v.forEach((val, t) => { const w = weight[t] / sum; for (let j = 0, o = i * value; j < value; j++) seen[o + j] += w * val[o + j]; });
      }
      return product(a.o, hidden, heads * value, seen).map((y, i) => x[i] + y);
    });
  }

  /** What a token shows the layer's experts, and which of them the gate calls. Null for the first layers, which have none. */
  route(x: Float64Array): { shown: Float64Array; picks: Picks | null } {
    const shown = rmsNorm(x, this.after, this.s.eps);
    if (!this.gate) return { shown, picks: null };
    const { experts, hidden, called, scale } = this.s, { w, bias } = this.gate, score = product(w, experts, hidden, shown).map((v) => 1 / (1 + Math.exp(-v)));
    const top = [...score.keys()].sort((a, b) => score[b] + bias[b] - score[a] - bias[a] || a - b).slice(0, called), sum = top.reduce((a, i) => a + score[i], 0);
    return { shown, picks: new Map(top.map((i) => [i, (score[i] / sum) * scale])) };
  }

  /** The token leaves the layer: itself, plus the floor's own expert, plus every seat's answer by its share. */
  finish(x: Float64Array, shown: Float64Array, picks: Picks | null, answers: Map<number, ArrayLike<number>>): Float64Array {
    const out = mlp(this.own, shown).map((y, i) => x[i] + y);
    for (const [expert, share] of picks ?? []) {
      const y = answers.get(expert);
      if (!y) throw new Error(`layer ${this.layer}: no answer from expert ${expert}`);
      for (let i = 0; i < out.length; i++) out[i] += share * y[i];
    }
    return out;
  }
}

/** The vectors a conversation starts as, one a token. */
export const embed = (from: Source, tokens: number[], s: FloorShape = GLM_FLOOR): Promise<Float64Array[]> =>
  Promise.all(tokens.map(async (t) => Float64Array.from(await from.rows('model.embed_tokens.weight', t, t + 1, s.vocab, s.hidden))));

/** How strongly the model wants each token of its vocabulary next, read off the last token's vector. */
export async function nextToken(from: Source, xs: Float64Array[], s: FloorShape = GLM_FLOOR, step = 8192): Promise<Float64Array[]> {
  const norm = await from.vector('model.norm.weight', s.hidden), hs = xs.map((x) => rmsNorm(x, norm, s.eps)), out = xs.map(() => new Float64Array(s.vocab));
  for (let r = 0; r < s.vocab; r += step) {
    const to = Math.min(s.vocab, r + step), w = await from.rows('lm_head.weight', r, to, s.vocab, s.hidden);
    hs.forEach((h, i) => out[i].set(product(w, to - r, s.hidden, h), r));
  }
  return out;
}

export function chances(logits: Float64Array, count = 10): { token: number; chance: number }[] {
  const top = logits.reduce((a, b) => Math.max(a, b), -Infinity), sum = logits.reduce((a, v) => a + Math.exp(v - top), 0);
  return [...logits.keys()].sort((a, b) => logits[b] - logits[a]).slice(0, count).map((token) => ({ token, chance: Math.exp(logits[token] - top) / sum }));
}
