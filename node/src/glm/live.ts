// GLM-5.2 answering live: the floor's half on this machine, every expert on whoever holds its seat. The model itself is
// read once and kept; a conversation is each layer's keys and values, one entry a token, so a new token costs one pass and
// going back after a bad answer is only forgetting the last few.
//
// The floor's half is 17B weights: 70 GB of memory as they were published, 9.7 or 18.9 packed (src/glm/packed.ts).
import { setImmediate as sent } from 'node:timers/promises';
import type { Wire } from '../floor/pool.ts';
import { SeatPool, type PoolOptions } from '../floor/pool.ts';
import { WORTH, type Ahead } from '../ahead.ts';
import { FloorLayer, GLM_FLOOR, HEAD_STEP, LapGate, asPublished, chances, embed, goOn, keeps, nextToken, reading, thoughts, wanted, way, type FloorShape, type Mats, type Reading, type Source, type Stop } from './floor.ts';
import { keepsTable, tableBytes } from './delta.ts';
import type { Filling } from './filling.ts';
import type { Home } from './guess.ts';
import { indexBytes, keepsIndex, type Picked } from './seek.ts';
import { GlmRuntime, decodeOutput, encodeInput, vectorBytes } from './runtime.ts';

/** Answers in one request: 197 KB of them, which the relay carries. */
const ANSWERS = 16;
/** How much of a prompt goes through the model at once. A layer waits for its seats once, not once a token. */
export const READ = 64;

/** A vector goes out as 12-bit integers and each answer comes back as 16-bit ones, both with their own scale. */
export const glmWire = (hidden: number): Wire<GlmRuntime> => {
  const one = vectorBytes(hidden);
  const join = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.length * one); parts.forEach((p, i) => out.set(p, i * one)); return out; };
  const split = (b: Uint8Array) => {
    if (!b.length || b.length % one) throw new Error(`sent ${b.length} bytes, not a whole number of answers`);
    return Array.from({ length: b.length / one }, (_, i) => decodeOutput(b.subarray(i * one, (i + 1) * one), hidden));
  };
  return {
    most: ANSWERS,
    ask: (asks) => ({ seats: asks.map((a) => a.seats.join(',')).join(';'), body: join(asks.map((a) => encodeInput(a.x))) }),
    read: split,
    copy: (runtime, seat, x) => split(runtime.answer([seat], encodeInput(x))!)[0],
  };
};

export type SeatPick = { layer: number; seats: number[] };
/**
 * One pass through the model: the tokens it read, the seats each layer called for them, and the word it wants next. When
 * a pass gave several words, the first has every call and the others have none. `given`: a form put it there, not the model.
 * `then`: the rest of a form that has nothing left to ask, and the end of the answer.
 */
export type Said = { read: number[]; next: number; chance: number; calls: SeatPick[]; given?: true; then?: Said[] };

/** Whether a prompt goes on after these tokens. */
export const startsWith = (prompt: number[], tokens: number[]) => prompt.length > tokens.length && tokens.every((t, i) => prompt[i] === t);

/** Asks for each thing once and keeps it: the word table and the output head are read again for every token. */
function once<A extends unknown[], T>(read: (...a: A) => Promise<T>) {
  const have = new Map<string, Promise<T>>();
  return (...a: A): Promise<T> => {
    const key = a.join();
    if (!have.has(key)) have.set(key, read(...a).catch((e) => { have.delete(key); throw e; }));
    return have.get(key)!;
  };
}

/** Memory a conversation takes for every token it may hold, in bytes: 180 KB for GLM-5.2, and 190 KB on a floor that reads far. */
export const tokenBytes = (s: FloorShape = GLM_FLOOR) => way(s).reduce((n, stop) => n + (keepsTable(s, stop.layer) ? 0 : (s.kvRank + s.rope) * 4) + (keepsIndex(s, keeps(stop)) ? indexBytes(s) : 0), 0);
/** And what it takes however short it is: nothing in GLM, 38 MB in Ling-3.0-tiny. */
export const talkBytes = (s: FloorShape = GLM_FLOOR) => way(s).filter(({ layer }) => keepsTable(s, layer)).length * tableBytes(s);

/** Tokens a conversation starts with, already read: an intro, or an earlier question and its answer (src/glm/kept.ts). */
export type Begun = { tokens: number[]; pasts: Reading[] };

export type LiveOptions = { shape?: FloorShape; mats?: Mats; onLayer?: (layer: number) => void; home?: Home };

export class LiveGlm {
  private readonly way: Stop[];

  private constructor(
    private readonly from: Source, private readonly head: Mats, private readonly layers: FloorLayer[], private readonly gates: LapGate[],
    readonly s: FloorShape, private readonly home?: Home,
  ) { this.way = way(s); }

  static async open(from: Source, { shape: s = GLM_FLOOR, mats = asPublished(from), onLayer, home }: LiveOptions = {}): Promise<LiveGlm> {
    const layers: FloorLayer[] = [];
    for (let l = 0; l < s.layers; l++) { layers.push(await FloorLayer.read(from, l, s, mats)); onLayer?.(l); }
    const gates = await Promise.all(Array.from({ length: s.loop?.laps ?? 0 }, (_, lap) => LapGate.read(from, lap, s)));
    return new LiveGlm({ vector: once((...a) => from.vector(...a)), rows: once((...a) => from.rows(...a)) }, once(mats), layers, gates, s, home);
  }

  pool(o: Omit<PoolOptions<GlmRuntime>, 'wire'>): SeatPool<GlmRuntime> {
    return new SeatPool({ ...o, wire: glmWire(this.s.hidden) });
  }

  /** Reads tokens every conversation starts with, once. What was read here can't be taken back later, so `pool` should ask only this machine's own seats. */
  async begin(tokens: number[], pool: SeatPool<GlmRuntime>): Promise<Begun> {
    const pasts = this.way.map((stop) => reading(this.s, tokens.length, keeps(stop)));
    for (let i = 0; i < tokens.length; i += READ) await this.pass(tokens.slice(i, i + READ), pasts, pool);
    return { tokens, pasts };
  }

  /**
   * Reads the prompt, many tokens at a time, then writes `n` tokens, calling the pool's seats for every expert the gates pick.
   * A prompt that starts with `begun`, or with its first `count` tokens, goes on from there; with `last` nobody else will. With
   * `ahead`, words the conversation has said before are tried early, or what the model's own guesser thinks comes next when it is at home here. `keep` gets what was read, and closes it when it is done with it.
   * With `form` the answer is written into one, from the first word or after the model's thinking.
   */
  say(
    prompt: number[], n: number, pool: SeatPool<GlmRuntime>, onToken?: (t: Said, i: number, ms: number) => void, stops: number[] = [],
    begun?: Begun, ahead?: Ahead, { count = begun?.tokens.length ?? 0, last = false, keep, form }: { count?: number; last?: boolean; keep?: (read: Begun) => void; form?: Filling } = {},
  ) {
    if (!prompt.length || n < 1) throw new Error('nothing to say');
    if (prompt.length + n - 1 > this.s.window) throw new Error(`this floor reads ${this.s.window} tokens at most`);
    if (begun && !startsWith(prompt, begun.tokens.slice(0, count))) throw new Error('this prompt does not start with what was read before it');
    const pasts = this.way.map((stop, l) => goOn(this.s, begun?.pasts[l], prompt.length + n, count, last, keeps(stop)));
    // The guesser goes on from the big model's thought at every token read here, and its own memory of them.
    const home = ahead && this.home, trail: Float64Array[] = [], mine = home?.guesser.room(prompt.length - count + n);
    const has = prompt.slice(0, count), tables = pasts.flatMap((p) => p.tables ?? []);
    // Tables know what they held before the last pass and nothing older. Taken back further, they are read again from the first token.
    let again: number[] = [];
    const back = (to: number) => {
      has.length = to;
      const lost = tables.some((t) => !t.can(to));
      if (lost) tables.forEach((t) => t.clear());
      again = lost ? [...has] : [];
      pasts.forEach((p) => { p.count = lost ? 0 : to; });
      trail.length = Math.min(trail.length, to - count);
      if (mine) mine.count = Math.min(mine.count, Math.max(0, to - count - 1));
    };
    const guess = async (said: number[], left: number): Promise<number[]> => {
      const { guesser, ask } = home!, tokens = [...prompt.slice(count), ...said], out: number[] = [], most = Math.min(left, ahead!.most), read = mine!.count;
      if (most < 1) return out;
      const words = await embed(this.from, tokens.slice(read + 1), this.s);
      let thought = (await guesser.think(words.map((word, i) => ({ thought: trail[read + i], word, kept: mine! })), ask)).at(-1)!;
      const known = mine!.count;
      for (let sure = 1; ;) {
        const best = chances((await wanted(this.from, [thought], this.s, HEAD_STEP, this.head))[0], 1)[0];
        if ((sure *= best.chance) < WORTH) break;
        if (out.push(best.token) === most) break;
        [thought] = await guesser.think([{ thought, word: (await embed(this.from, [best.token], this.s))[0], kept: mine! }], ask);
      }
      mine!.count = known;
      return out;
    };
    const pass = async (read: number[]) => {
      while (again.length) { await this.pass(again.slice(0, READ), pasts, pool); again = again.slice(READ); }
      const got = await this.pass(read, pasts, pool);
      has.push(...read);
      return got;
    };
    const follow = async (xs: Float64Array[]) => { if (home) trail.push(...await thoughts(this.from, xs, this.s)); };
    const wants = async (xs: Float64Array[]) => (await nextToken(this.from, xs, this.s, HEAD_STEP, this.head)).map((l) => chances(l, 1)[0]);
    /** What a form makes of a pass: what comes after each word, up to the first that isn't the one that went along. */
    const fill = async (f: Filling, read: number[], xs: Float64Array[], calls: SeatPick[]): Promise<Said[]> => {
      const said = has.length - prompt.length - read.length + 1, asked = read.flatMap((_, k) => (f.asked(k) ? [k] : []));
      const got = asked.length ? await nextToken(this.from, asked.map((k) => xs[k]), this.s, HEAD_STEP, this.head) : [], out: Said[] = [];
      for (let k = 0, right = true; k < read.length; k++) {
        out.push({ read: [read[k]], calls: k ? [] : calls, ...(right ? f.draw(said + k, got[asked.indexOf(k)]) : { next: -1, chance: 0 }) });
        if (right && out[k].next !== read[k + 1]) { right = false; out[k].then = f.rest(said + k + 1, out[k].next).map((d) => ({ read: [], calls: [], ...d })); }
      }
      return out;
    };
    return pool.drive(prompt.slice(count), n, {
      most: READ,
      stop: (next) => stops.includes(next),
      mark: () => has.length,
      back,
      step: async (read, answers): Promise<Said> => {
        const { xs, calls } = await pass(read);
        await follow(xs);
        if (!answers) return { read, next: -1, chance: 0, calls };
        form?.alone();
        if (form) return { ...(await fill(form, [read.at(-1)!], [xs.at(-1)!], calls))[0], read };
        const [best] = await wants([xs.at(-1)!]);
        return { read, next: best.token, chance: best.chance, calls };
      },
      ahead: (ahead || form) && {
        guess: (said, left) => (form ? form.guess(said, left, ahead, prompt) : home ? guess(said, left) : ahead!.guess([...prompt, ...said], left)),
        step: async (read) => {
          const { xs, calls } = await pass(read);
          await follow(xs);
          if (form) return fill(form, read, xs, calls);
          return (await wants(xs)).map((best, i) => ({ read: [read[i]], next: best.token, chance: best.chance, calls: i ? [] : calls }));
        },
        keep: (from, tokens) => back(from + tokens),
        learn: (tried, right) => ahead?.learn(...(form ? form.tally(right) : [tried, right] as const)),
      },
    }, onToken).then((said) => {
      // The last word was said and not read.
      keep?.({ tokens: [...prompt, ...said.tokens].slice(0, pasts[0].count), pasts });
      return said;
    });
  }

  /** These tokens through every layer, after the ones in `pasts`. */
  private async pass(read: number[], pasts: Reading[], pool: SeatPool<GlmRuntime>) {
    const { dense, experts } = this.s, calls: SeatPick[] = [];
    const picked: Picked = read.map(() => null), looked: Picked[] = []; // where the first lap looked, stop by stop
    let xs = await embed(this.from, read, this.s), came = xs;
    for (const [stop, { layer: i, first, opens, closes }] of this.way.entries()) {
      const layer = this.layers[i];
      if (opens) came = xs;
      const again = first !== undefined, at = layer.attend(xs, pasts[stop], again ? pasts[first] : undefined, again ? [...looked[first]] : picked), told = layer.routes(at), seen = at.map((x, t) => ({ x, ...told[t] }));
      if (!again) looked[stop] = [...picked];
      const asks = seen.map(({ shown, picks }) => ({ x: shown, seats: [...(picks?.keys() ?? [])].map((e) => (i - dense) * experts + e) }));
      // The floor has an expert of its own in every layer, and works it out while the seats' answers are on their way.
      const ours = () => layer.share(seen.map((a) => a.shown)), [back, own] = layer.seated ? await Promise.all([pool.many(i, asks), sent().then(ours)]) : [asks.map(() => []), ours()];
      if (layer.seated) calls.push({ layer: i, seats: asks.flatMap((a) => a.seats) });
      xs = seen.map(({ x, shown, picks }, t) => layer.finish(x, shown, picks, new Map([...(picks?.keys() ?? [])].map((e, k) => [e, back[t][k]])), own[t]));
      if (closes !== undefined) xs = xs.map((x, t) => this.gates[closes].close(came[t], x));
    }
    return { xs, calls };
  }
}
