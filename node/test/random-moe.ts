// A chamber of three seat machines and a floor on this machine, with seeded random weights: the numbers are noise, the
// plumbing is real, and nothing is downloaded.
import { FloorServer, type FloorOptions } from '../src/real/floor-server.ts';
import { RealSeat, bandSeats } from '../src/real/seat.ts';
import type { MoeConfig } from '../src/real/moe.ts';
import type { TensorInfo, TensorSource } from '../src/real/source.ts';

export const C: MoeConfig = {
  name: 'random-moe', repo: 'none/random', revision: '0000000', license: 'none',
  hidden: 64, inter: 32, layers: 4, experts: 16, topK: 4, heads: 4, headDim: 16, vocab: 272,
  eps: 1e-5, theta: 10000, normTopK: false, bos: 256, eos: [257], maxCtx: 1024, longest: 4096,
};

/** The same size with Qwen3's layout: shared keys and values, a norm per head, called seats' shares adding up to one, ChatML. */
export const Q: MoeConfig = { ...C, name: 'random-qwen', heads: 4, kvHeads: 2, headDim: 24, normPerHead: true, normTopK: true, eps: 1e-6, theta: 1e6, chat: 'chatml', eos: [259] };

export class Random implements TensorSource {
  readonly label = 'random';
  constructor(readonly c = C) {}
  shape(name: string): number[] {
    const c = this.c, hk = c.heads * c.headDim, kv = (c.kvHeads ?? c.heads) * c.headDim;
    if (name === 'model.embed_tokens.weight' || name === 'lm_head.weight') return [c.vocab, c.hidden];
    if (name.endsWith('layernorm.weight') || name === 'model.norm.weight') return [c.hidden];
    if (/q_norm|k_norm/.test(name)) return [c.normPerHead ? c.headDim : hk];
    if (/q_proj/.test(name)) return [hk, c.hidden];
    if (/k_proj|v_proj/.test(name)) return [kv, c.hidden];
    if (/o_proj/.test(name)) return [c.hidden, hk];
    if (/mlp\.gate\.weight/.test(name)) return [c.experts, c.hidden];
    if (/gate_proj|up_proj/.test(name)) return [c.inter, c.hidden];
    if (/down_proj/.test(name)) return [c.hidden, c.inter];
    throw new Error(name);
  }
  async info(name: string): Promise<TensorInfo> {
    const s = this.shape(name);
    return { dtype: 'BF16', shape: s, start: 0, end: s.reduce((a, b) => a * b) * 2, shard: 'mem' };
  }
  async read(name: string) {
    const s = this.shape(name), n = s.reduce((a, b) => a * b);
    let h = 2166136261;
    for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
      f[i] = name.endsWith('norm.weight') ? 1 : ((h / 4294967296) * 2 - 1) / Math.sqrt(s[s.length - 1]);
    }
    const u = new Uint32Array(f.buffer), out = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) { out[2 * i] = (u[i] >>> 16) & 255; out[2 * i + 1] = u[i] >>> 24; }
    return out;
  }
  async readJson<T>(file: string): Promise<T> {
    if (file !== 'tokenizer.json') throw new Error(file);
    const bs: number[] = [];
    for (let b = 33; b <= 126; b++) bs.push(b);
    for (let b = 161; b <= 172; b++) bs.push(b);
    for (let b = 174; b <= 255; b++) bs.push(b);
    const cs = [...bs];
    let k = 0;
    for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + k++); }
    const vocab: Record<string, number> = {};
    bs.forEach((b, i) => (vocab[String.fromCharCode(cs[i])] = b));
    return { added_tokens: [{ id: 256, content: '|||IP_ADDRESS|||', special: true }, ...(this.c.chat ? ['<|im_start|>', '<|im_end|>', '<think>', '</think>'].map((content, i) => ({ id: 258 + i, content, special: i < 2 })) : [])], normalizer: { type: 'NFC' }, model: { type: 'BPE', vocab, merges: [] } } as T;
  }
}

/** Starts it and waits until it has proved itself. */
export async function randomChamber(more: Partial<FloorOptions> = {}) {
  const c = more.c ?? C, source = new Random(c), price = { pricePerMCalls: 2_000_000n, creditMicro: 3_000n };
  const seats = [0, 1, 2].map((i) => new RealSeat({ c, seats: bandSeats(c, i, 3), source, label: `seat-${i + 1}`, native: more.native, ...price }));
  const seatUrls = await Promise.all(seats.map((s) => s.listen()));
  await Promise.all(seats.map((s) => s.load()));
  const floor = new FloorServer({ c, source, seatUrls, ...price, host: '127.0.0.1', port: 0, ...more }), url = await floor.listen();
  await floor.boot();
  if (floor.error) throw new Error(floor.error);
  return { floor, url, close: () => Promise.all([floor.close(), ...seats.map((s) => s.close())]) };
}
