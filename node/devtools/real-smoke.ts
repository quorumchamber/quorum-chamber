// The whole real-chamber path on this machine with seeded random weights: three seat servers, the floor server,
// one chat over HTTP. No model is downloaded; the numbers are noise, the plumbing is real.
import { FloorServer } from '../src/real/floor-server.ts';
import { RealSeat, bandSeats } from '../src/real/seat.ts';
import type { MoeConfig } from '../src/real/moe.ts';
import type { TensorInfo, TensorSource } from '../src/real/source.ts';

const C: MoeConfig = {
  name: 'random-moe', repo: 'none/random', revision: '0000000', license: 'none',
  hidden: 64, inter: 32, layers: 4, experts: 16, topK: 4, heads: 4, headDim: 16, vocab: 272,
  eps: 1e-5, theta: 10000, normTopK: false, bos: 256, eos: [257], maxCtx: 1024,
};

class Random implements TensorSource {
  readonly label = 'random';
  shape(name: string): number[] {
    const c = C, hk = c.heads * c.headDim;
    if (name === 'model.embed_tokens.weight' || name === 'lm_head.weight') return [c.vocab, c.hidden];
    if (name.endsWith('layernorm.weight') || name === 'model.norm.weight') return [c.hidden];
    if (/q_norm|k_norm/.test(name)) return [hk];
    if (/q_proj|k_proj|v_proj/.test(name)) return [hk, c.hidden];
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
    return { added_tokens: [{ id: 256, content: '|||IP_ADDRESS|||', special: true }], normalizer: { type: 'NFC' }, model: { type: 'BPE', vocab, merges: [] } } as T;
  }
}

const src = new Random();
const seats = [0, 1, 2].map((i) => new RealSeat({ c: C, seats: bandSeats(C, i, 3), source: src, label: `seat-${i + 1}`, pricePerMCalls: 2_000_000n, creditMicro: 300n }));
const urls = await Promise.all(seats.map((s) => s.listen()));
await Promise.all(seats.map((s) => s.load()));
const floor = new FloorServer({ c: C, source: src, seatUrls: urls, pricePerMCalls: 2_000_000n, creditMicro: 300n, host: '127.0.0.1', port: 18977 });
await floor.listen();
await floor.boot();
const st = await (await fetch('http://127.0.0.1:18977/v1/status')).json();
console.log('status', st.phase, st.machines.length, 'machines', 'proof', st.proof.map((p: { fingerprint: string }) => p.fingerprint.slice(0, 10)));
const res = await fetch('http://127.0.0.1:18977/v1/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'hello chamber', maxTokens: 12, seed: 'smoke' }) });
const text = await res.text();
const events = text.split('\n\n').filter(Boolean).map((b) => b.split('\n')[0].slice(7));
console.log('events', events.join(' '));
const done = text.split('\n\n').find((b) => b.startsWith('event: done'));
console.log('done', done?.slice(0, 400));
const rp = await (await fetch('http://127.0.0.1:18977/v1/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proof: 'quorum-proof-2' }) })).text();
const blocks = rp.split('\n\n').filter(Boolean);
console.log('replay vouchers', blocks.filter((b) => b.startsWith('event: voucher')).length, 'tokens', blocks.filter((b) => b.startsWith('event: token')).length);
console.log('replay proof', JSON.stringify(JSON.parse(blocks.find((b) => b.startsWith('event: done'))!.split('data: ')[1]).proof));
const v1 = blocks.find((b) => b.startsWith('event: voucher'));
console.log('voucher', v1?.slice(0, 260));
const st2 = await (await fetch('http://127.0.0.1:18977/v1/status')).json();
console.log('audit', st2.audit.checked, st2.audit.identical, 'machines', st2.machines.map((m: { label: string; calls: string; paidMicro: string }) => `${m.label}:${m.calls}/${m.paidMicro}`).join(' '));
process.exit(0);
