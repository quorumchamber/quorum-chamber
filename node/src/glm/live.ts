// GLM-5.2 answering live: the floor's half on this machine, every expert on whoever holds its seat. The model itself is
// read once and kept; a conversation is each layer's keys and values, one entry a token, so a new token costs one pass and
// going back after a bad answer is only forgetting the last few.
//
// The floor's half is 17B weights: 70 GB of memory as they were published, 9.7 or 18.9 packed (src/glm/packed.ts).
import type { Wire } from '../floor/pool.ts';
import { SeatPool, type PoolOptions } from '../floor/pool.ts';
import { FloorLayer, GLM_FLOOR, HEAD_STEP, asPublished, chances, embed, nextToken, type FloorShape, type Mats, type Past, type Source } from './floor.ts';
import { GlmRuntime, decodeOutput, encodeInput, vectorBytes } from './runtime.ts';

/** A vector goes out as 12-bit integers and each answer comes back as 16-bit ones, both with their own scale. */
export const glmWire = (hidden: number): Wire<GlmRuntime> => {
  const one = vectorBytes(hidden);
  const split = (b: Uint8Array) => {
    if (!b.length || b.length % one) throw new Error(`sent ${b.length} bytes, not a whole number of answers`);
    return Array.from({ length: b.length / one }, (_, i) => decodeOutput(b.slice(i * one, (i + 1) * one), hidden));
  };
  return {
    ask: (seats, x) => ({ headers: { 'content-type': 'application/octet-stream', 'x-quorum-seats': seats.join(',') }, body: new Uint8Array(encodeInput(x)) }),
    read: async (res) => split(new Uint8Array(await res.arrayBuffer())),
    copy: (runtime, seat, x) => split(runtime.answer([seat], encodeInput(x))!)[0],
  };
};

export type SeatPick = { layer: number; seats: number[] };
export type Said = { token: number; next: number; chance: number; calls: SeatPick[] };

/** Asks for each thing once and keeps it: the word table and the output head are read again for every token. */
function once<A extends unknown[], T>(read: (...a: A) => Promise<T>) {
  const have = new Map<string, Promise<T>>();
  return (...a: A): Promise<T> => {
    const key = a.join();
    if (!have.has(key)) have.set(key, read(...a).catch((e) => { have.delete(key); throw e; }));
    return have.get(key)!;
  };
}

export type LiveOptions = { shape?: FloorShape; mats?: Mats; onLayer?: (layer: number) => void };

export class LiveGlm {
  private constructor(private readonly from: Source, private readonly head: Mats, private readonly layers: FloorLayer[], readonly s: FloorShape) {}

  static async open(from: Source, { shape: s = GLM_FLOOR, mats = asPublished(from), onLayer }: LiveOptions = {}): Promise<LiveGlm> {
    const layers: FloorLayer[] = [];
    for (let l = 0; l < s.layers; l++) { layers.push(await FloorLayer.read(from, l, s, mats)); onLayer?.(l); }
    return new LiveGlm({ vector: once((...a) => from.vector(...a)), rows: once((...a) => from.rows(...a)) }, once(mats), layers, s);
  }

  pool(o: Omit<PoolOptions<GlmRuntime>, 'wire'>): SeatPool<GlmRuntime> {
    return new SeatPool({ ...o, wire: glmWire(this.s.hidden) });
  }

  /** Reads the prompt, then writes `n` tokens, calling the pool's seats for every expert the gates pick. */
  say(prompt: number[], n: number, pool: SeatPool<GlmRuntime>, onToken?: (t: Said, i: number, ms: number) => void) {
    if (!prompt.length || n < 1) throw new Error('nothing to say');
    if (prompt.length + n - 1 > this.s.window) throw new Error(`this floor reads ${this.s.window} tokens at most`);
    const pasts: Past[] = this.layers.map(() => ({ k: [], v: [] })), { dense, experts } = this.s;
    return pool.drive(prompt, n, {
      mark: () => pasts[0].k.length,
      back: (to: number) => pasts.forEach((p) => { p.k.length = to; p.v.length = to; }),
      step: async (token, answers): Promise<Said> => {
        let [x] = await embed(this.from, [token], this.s);
        const calls: SeatPick[] = [];
        for (const [i, layer] of this.layers.entries()) {
          [x] = layer.attend([x], pasts[i]);
          const { shown, picks } = layer.route(x), called = [...(picks?.keys() ?? [])], seats = called.map((e) => (i - dense) * experts + e);
          const back = seats.length ? await pool.experts(i, seats, shown) : [];
          if (seats.length) calls.push({ layer: i, seats });
          x = layer.finish(x, shown, picks, new Map(called.map((e, k) => [e, back[k]])));
        }
        if (!answers) return { token, next: -1, chance: 0, calls };
        const [best] = chances((await nextToken(this.from, [x], this.s, HEAD_STEP, this.head))[0], 1);
        return { token, next: best.token, chance: best.chance, calls };
      },
    }, onToken);
  }
}
