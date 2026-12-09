// A small mixture-of-experts model with seeded random weights. It has the same moving parts as the real thing (dense
// layers, a sigmoid router that picks top-k experts per layer, a shared expert, SwiGLU experts, a per-layer context
// that stays on the user's machine) at a size that runs anywhere, including a browser tab. It talks nonsense by design:
// what it proves is that splitting the experts across machines gives the same bits as keeping them on one.
//
// No dependencies, no node: imports, so the website runs the same file.

export type ToyShape = { name: string; vocab: number; hidden: number; inter: number; layers: number; dense: number; experts: number; topK: number; seed: string };

export const TOY: ToyShape = { name: 'toy-moe-80', vocab: 256, hidden: 64, inter: 128, layers: 6, dense: 1, experts: 16, topK: 2, seed: 'quorum-toy-1' };

export const seatCountOf = (s: ToyShape) => (s.layers - s.dense) * s.experts;
export const seatOf = (s: ToyShape, layer: number, expert: number) => (layer - s.dense) * s.experts + expert;
export const placeOf = (s: ToyShape, seat: number) => ({ layer: s.dense + Math.floor(seat / s.experts), expert: seat % s.experts });
export const expertBytesOf = (s: ToyShape) => 3 * s.inter * s.hidden * 4;

function hash128(str: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}

/** sfc32: a 32-bit generator with integer-only steps, so every platform draws the same numbers. */
function rng(seed: string) {
  let [a, b, c, d] = hash128(seed);
  return () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/** A tensor of float32-exact values in [-scale, scale), drawn from its own stream so each one can be made alone. */
function tensor(shape: ToyShape, name: string, size: number, scale: number): Float32Array {
  const r = rng(`${shape.seed}/${name}`);
  const out = new Float32Array(size);
  for (let i = 0; i < size; i++) out[i] = (r() * 2 - 1) * scale;
  return out;
}

export type ExpertWeights = { gate: Float32Array; up: Float32Array; down: Float32Array };

/** One expert's weights, made from the seed alone. A node makes only the seats it holds. */
export function expertWeights(s: ToyShape, seat: number): ExpertWeights {
  const hi = 1 / Math.sqrt(s.hidden), ii = 1 / Math.sqrt(s.inter);
  return {
    gate: tensor(s, `expert/${seat}/gate`, s.inter * s.hidden, hi),
    up: tensor(s, `expert/${seat}/up`, s.inter * s.hidden, hi),
    down: tensor(s, `expert/${seat}/down`, s.hidden * s.inter, ii),
  };
}

/** The bytes a seat holds, in the order the weights Merkle tree hashes them. */
export function expertBlob(w: ExpertWeights): Uint8Array {
  const out = new Uint8Array((w.gate.length + w.up.length + w.down.length) * 4);
  out.set(new Uint8Array(w.gate.buffer, w.gate.byteOffset, w.gate.byteLength), 0);
  out.set(new Uint8Array(w.up.buffer, w.up.byteOffset, w.up.byteLength), w.gate.byteLength);
  out.set(new Uint8Array(w.down.buffer, w.down.byteOffset, w.down.byteLength), w.gate.byteLength + w.up.byteLength);
  return out;
}

export function expertFromBlob(s: ToyShape, blob: Uint8Array): ExpertWeights {
  const f = new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));
  const n = s.inter * s.hidden;
  return { gate: f.subarray(0, n), up: f.subarray(n, 2 * n), down: f.subarray(2 * n, 3 * n) };
}

const silu = (v: number) => v / (1 + Math.exp(-v));

/** SwiGLU: down · (silu(gate · x) ⊙ (up · x)). Fixed summation order, so the same input gives the same bits anywhere. */
export function ffn(w: ExpertWeights, x: Float64Array, hidden: number, inter: number): Float64Array {
  const h = new Float64Array(inter);
  for (let i = 0; i < inter; i++) {
    let g = 0, u = 0;
    const row = i * hidden;
    for (let j = 0; j < hidden; j++) {
      g += w.gate[row + j] * x[j];
      u += w.up[row + j] * x[j];
    }
    h[i] = silu(g) * u;
  }
  const y = new Float64Array(hidden);
  for (let j = 0; j < hidden; j++) {
    let acc = 0;
    const row = j * inter;
    for (let i = 0; i < inter; i++) acc += w.down[row + i] * h[i];
    y[j] = acc;
  }
  return y;
}

function matvec(m: Float32Array, x: Float64Array, rows: number, cols: number): Float64Array {
  const y = new Float64Array(rows);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    const row = r * cols;
    for (let c = 0; c < cols; c++) acc += m[row + c] * x[c];
    y[r] = acc;
  }
  return y;
}

function rmsnorm(x: Float64Array): Float64Array {
  let ss = 0;
  for (let i = 0; i < x.length; i++) ss += x[i] * x[i];
  const k = 1 / Math.sqrt(ss / x.length + 1e-6);
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] * k;
  return y;
}

/** Everything that is not a routed expert: the part that stays on the user's machine. */
export type Floor = {
  shape: ToyShape;
  emb: Float32Array;
  mix: Float32Array[];
  ctx: Float32Array[];
  dense: ExpertWeights[];
  router: Float32Array[];
  shared: ExpertWeights[];
  out: Float32Array;
};

export function floorWeights(s: ToyShape): Floor {
  const hi = 1 / Math.sqrt(s.hidden);
  const ffnW = (name: string): ExpertWeights => ({
    gate: tensor(s, `${name}/gate`, s.inter * s.hidden, hi),
    up: tensor(s, `${name}/up`, s.inter * s.hidden, hi),
    down: tensor(s, `${name}/down`, s.hidden * s.inter, 1 / Math.sqrt(s.inter)),
  });
  const layers = [...Array(s.layers).keys()];
  return {
    shape: s,
    emb: tensor(s, 'emb', s.vocab * s.hidden, 1),
    mix: layers.map((l) => tensor(s, `layer/${l}/mix`, s.hidden * s.hidden, hi)),
    ctx: layers.map((l) => tensor(s, `layer/${l}/ctx`, s.hidden * s.hidden, 0.5 * hi)),
    dense: layers.filter((l) => l < s.dense).map((l) => ffnW(`layer/${l}/dense`)),
    router: layers.filter((l) => l >= s.dense).map((l) => tensor(s, `layer/${l}/router`, s.experts * s.hidden, 2 * hi)),
    shared: layers.filter((l) => l >= s.dense).map((l) => ffnW(`layer/${l}/shared`)),
    out: tensor(s, 'out', s.vocab * s.hidden, hi),
  };
}

export type Route = { layer: number; seats: number[]; weights: number[] };

/** Sigmoid scores, top-k by score (lower index wins a tie), weights normalised to sum to one. */
export function route(f: Floor, layer: number, xn: Float64Array): Route {
  const s = f.shape;
  const logits = matvec(f.router[layer - s.dense], xn, s.experts, s.hidden);
  const scores = Array.from(logits, (v) => 1 / (1 + Math.exp(-v)));
  const order = scores.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, s.topK).map(([, i]) => i);
  order.sort((a, b) => a - b);
  const sum = order.reduce((acc, i) => acc + scores[i], 0);
  return { layer, seats: order.map((e) => seatOf(s, layer, e)), weights: order.map((i) => scores[i] / sum) };
}

/** Answers one layer's expert calls: outputs in the order of `seats`. Local, or across the network. */
export type Experts = (layer: number, seats: number[], xn: Float64Array) => Promise<Float64Array[]>;

export function localExperts(s: ToyShape): Experts {
  const cache = new Map<number, ExpertWeights>();
  const get = (seat: number) => {
    let w = cache.get(seat);
    if (!w) cache.set(seat, (w = expertWeights(s, seat)));
    return w;
  };
  return async (_layer, seats, xn) => seats.map((seat) => ffn(get(seat), xn, s.hidden, s.inter));
}

/** The per-layer context a conversation builds up. It never leaves the user's machine. */
export type State = { count: number; sums: Float64Array[] };
export const freshState = (s: ToyShape): State => ({ count: 0, sums: [...Array(s.layers)].map(() => new Float64Array(s.hidden)) });
export const copyState = (st: State): State => ({ count: st.count, sums: st.sums.map((x) => Float64Array.from(x)) });

export type StepTrace = { token: number; next: number; routes: Route[]; logits: Float64Array };

/** One token through the whole model. Mutates `state`. */
export async function step(f: Floor, state: State, token: number, experts: Experts): Promise<StepTrace> {
  const s = f.shape;
  const x = Float64Array.from(f.emb.subarray(token * s.hidden, (token + 1) * s.hidden));
  const routes: Route[] = [];
  for (let l = 0; l < s.layers; l++) {
    const xn = rmsnorm(x);
    const ctx = new Float64Array(s.hidden);
    if (state.count > 0) for (let i = 0; i < s.hidden; i++) ctx[i] = state.sums[l][i] / state.count;
    const a = matvec(f.mix[l], xn, s.hidden, s.hidden);
    const c = matvec(f.ctx[l], ctx, s.hidden, s.hidden);
    for (let i = 0; i < s.hidden; i++) x[i] += Math.tanh(a[i] + c[i]);
    for (let i = 0; i < s.hidden; i++) state.sums[l][i] += xn[i];
    const xn2 = rmsnorm(x);
    if (l < s.dense) {
      const y = ffn(f.dense[l], xn2, s.hidden, s.inter);
      for (let i = 0; i < s.hidden; i++) x[i] += y[i];
      continue;
    }
    const r = route(f, l, xn2);
    routes.push(r);
    const y = ffn(f.shared[l - s.dense], xn2, s.hidden, s.inter);
    const outs = await experts(l, r.seats, xn2);
    if (outs.length !== r.seats.length) throw new Error(`layer ${l}: asked for ${r.seats.length} experts, got ${outs.length}`);
    for (let k = 0; k < r.seats.length; k++) {
      const o = outs[k];
      if (o.length !== s.hidden) throw new Error(`layer ${l}: expert output has the wrong size`);
      for (let i = 0; i < s.hidden; i++) y[i] += r.weights[k] * o[i];
    }
    for (let i = 0; i < s.hidden; i++) x[i] += y[i];
  }
  state.count++;
  const logits = matvec(f.out, rmsnorm(x), s.vocab, s.hidden);
  let next = 0;
  for (let i = 1; i < s.vocab; i++) if (logits[i] > logits[next]) next = i;
  return { token, next, routes, logits };
}

export const encode = (text: string): number[] => Array.from(new TextEncoder().encode(text));
export const show = (tokens: number[]): string => tokens.map((t) => (t >= 32 && t < 127 ? String.fromCharCode(t) : '·')).join('');

/** Feed a prompt, then greedily generate `n` tokens. */
export async function generate(f: Floor, prompt: number[], n: number, experts: Experts, onStep?: (t: StepTrace, i: number) => void | Promise<void>) {
  const state = freshState(f.shape);
  const out: number[] = [];
  let tok = prompt[0] ?? 0;
  const traces: StepTrace[] = [];
  for (let i = 0; i < prompt.length + n - 1; i++) {
    const t = await step(f, state, tok, experts);
    traces.push(t);
    await onStep?.(t, i);
    tok = i + 1 < prompt.length ? prompt[i + 1] : t.next;
    if (i + 1 >= prompt.length) out.push(t.next);
  }
  return { tokens: out, traces, state };
}

/** A fingerprint of every logit of a run: two runs with the same bits have the same fingerprint. */
export function fingerprint(traces: StepTrace[]): string {
  let h = 0x811c9dc5;
  for (const t of traces) {
    const b = new Uint8Array(t.logits.buffer, t.logits.byteOffset, t.logits.byteLength);
    for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const toBytes = (v: Float64Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
export function fromBytes(b: Uint8Array, hidden: number): Float64Array[] {
  const copy = new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const out: Float64Array[] = [];
  for (let i = 0; i + hidden <= copy.length; i += hidden) out.push(copy.subarray(i, i + hidden));
  return out;
}
