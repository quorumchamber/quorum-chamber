// Seats of the live demo's size with made-up weights, for the checks that sit a whole browser down on a local chain.
import { ChainReader } from '../src/chain/reader.ts';
import { OLMOE as C } from '../src/real/moe.ts';
import type { TensorSource } from '../src/real/source.ts';
import { RELAY_URL } from '../src/relay/relay.ts';

/** Experts of the real size whose weights are noise, the same for the same name. */
export class Noise implements TensorSource {
  readonly label = 'noise';
  private readonly made = new Map<string, Uint8Array>();
  async info(name: string) {
    const shape = name.includes('down_proj') ? [C.hidden, C.inter] : [C.inter, C.hidden];
    return { dtype: 'BF16', shape, start: 0, end: shape[0] * shape[1] * 2, shard: 'mem' };
  }
  async read(name: string) {
    const had = this.made.get(name);
    if (had) return had.slice();
    let h = 2166136261;
    for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const n = C.hidden * C.inter, f = new Float32Array(n), u = new Uint32Array(f.buffer), out = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) { h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0; f[i] = ((h / 4294967296) * 2 - 1) / 40; }
    for (let i = 0; i < n; i++) { out[2 * i] = (u[i] >>> 16) & 255; out[2 * i + 1] = u[i] >>> 24; }
    this.made.set(name, out);
    return out.slice();
  }
  async readJson<T>(): Promise<T> { throw new Error('no files here'); }
}

/** The three tensors of each of these seats as a published file: the index, the header and the bytes by range. */
export async function published(source: Noise, seats: number[]) {
  const names = seats.flatMap((s) => ['gate_proj', 'up_proj', 'down_proj'].map((p) => `model.layers.${Math.floor(s / C.experts)}.mlp.experts.${s % C.experts}.${p}.weight`));
  const table: Record<string, unknown> = {}, parts: Uint8Array[] = [];
  let at = 0;
  for (const name of names) { const b = await source.read(name), i = await source.info(name); table[name] = { dtype: i.dtype, shape: i.shape, data_offsets: [at, at + b.length] }; at += b.length; parts.push(b); }
  const head = Buffer.from(JSON.stringify(table)), size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(head.length));
  return { index: JSON.stringify({ weight_map: Object.fromEntries(names.map((n) => [n, 'a.safetensors'])) }), file: Buffer.concat([size, head, ...parts]) };
}

/** Reads the chain, and finds the relay here instead of where the claim says it is. */
export class Near extends ChainReader {
  constructor(conn: ConstructorParameters<typeof ChainReader>[0], private readonly url: string) { super(conn, undefined, 0); }
  override async nodes(id: number) { return (await super.nodes(id)).map((n) => ({ ...n, node: { ...n.node, endpoint: n.node.endpoint.replace(RELAY_URL, this.url) } })); }
}
