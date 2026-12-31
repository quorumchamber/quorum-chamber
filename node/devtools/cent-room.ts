// The paid door as the page at /settle/ sees it, without the demo: answers the live model gave earlier (or these made-up ones)
// are said again at its pace, three wallets hold some of its seats, and the till settles on a local validator.
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Keypair, type PublicKey } from '@solana/web3.js';
import { cors, json, type Out } from '../src/http.ts';
import { payDoor } from '../src/real/pay.ts';
import { Till } from '../src/real/till.ts';
import { testChain } from './testchain.ts';

const LAYERS = 16, EXPERTS = 64;
export type Said = { q: string; events: { name: string; data: any }[] };
const made = (q: string): Said => {
  const words = 'The night sky is dark because the light of most stars has not had time to reach us, and what did reach us was stretched on the way until our eyes no longer see it.'.match(/\s*\S+/g)!;
  let r = 7;
  const next = (n: number) => { r = Math.imul(r ^ (r >>> 15), 2_246_822_519) + 0x9e3779b9 | 0; return ((r ^ (r >>> 13)) >>> 0) % n; }, pick = () => Array.from({ length: LAYERS }, () => { const s = new Set<number>(); while (s.size < 8) s.add(Math.floor((next(EXPERTS) * next(EXPERTS)) / EXPERTS)); return [...s]; });
  return { q, events: [{ name: 'start', data: { promptTokens: 40 } }, { name: 'prefill', data: { heat: Array.from({ length: LAYERS * EXPERTS }, () => (next(3) ? 0 : next(9))) } }, ...words.map((text, i) => ({ name: 'token', data: { i: i + 1, text, e: pick() } })), { name: 'done', data: { stopped: true, machines: [{ label: 'seat-1', thisChat: String(words.length * 128) }] } }] };
};

/** `holders`: how many seats each of them has. `file`: a JSON list of answers taken from the live floor. */
export async function centRoom(o: { port?: number; holders?: number[]; file?: string; paceMs?: number } = {}) {
  const chain = await testChain(), { conn, usdc, holder: fund, pay } = chain, key = await fund(0.05, 0n), shop = await fund(0.01, 0n), buyer = await fund(0, 0n);
  for (const [w, n] of [[shop, 0n], [buyer, 2n]] as const) await pay(w.publicKey, n);
  let from = 0;
  const seated: { wallet: PublicKey; seats: Set<number> }[] = [];
  for (const n of o.holders ?? [128, 64, 32]) {
    const w = Keypair.generate().publicKey;
    await pay(w, 0n);
    seated.push({ wallet: w, seats: new Set(Array.from({ length: n }, (_, i) => ((from + i) * 37) % (LAYERS * EXPERTS))) });
    from += n;
  }
  const till = new Till({ conn, key, payTo: shop.publicKey, usdc, priceMicro: 10_000n, model: 3, url: 'https://quorumchamber.com/pay/v1/chat/completions' }), kept: Said[] = o.file && existsSync(o.file) ? JSON.parse(readFileSync(o.file, 'utf8')) : [];
  const say = (q: string) => (out: Out) => {
    const { events } = kept.find((k) => k.q === q) ?? made(q), looked = new Map<string, number>();
    let gone = false;
    void (async () => {
      out.event('queue', { position: 0 });
      for (const { name, data } of events) {
        if (gone) return;
        const seats = name === 'prefill' ? (data.heat as number[]).flatMap((n, s) => Array<number>(n).fill(s)) : name === 'token' ? (data.e as number[][]).flatMap((l, at) => l.map((e) => at * EXPERTS + e)) : [];
        for (const { wallet, seats: his } of seated) { const n = seats.filter((s) => his.has(s)).length; if (n) looked.set(wallet.toBase58(), (looked.get(wallet.toBase58()) ?? 0) + n); }
        if (name === 'token') await new Promise((r) => setTimeout(r, o.paceMs ?? 90));
        out.event(name, name === 'done' ? { ...data, looked } : data);
      }
      out.end();
    })();
    return () => { gone = true; };
  };
  const server = createServer((req, res) => void (async () => {
    if (cors(req, res)) return;
    const path = new URL(req.url!, 'http://x').pathname;
    if (path === '/v1/status') return json(res, 200, { phase: 'ready', till: till.view() });
    if (!(await payDoor(req, res, path, { till, id: 'olmoe', experts: EXPERTS, take: (ask) => say(ask.turns.at(-1)!.content), looked: async () => {} }))) json(res, 200, {});
  })().catch((e) => { console.error(e); res.destroy(); }));
  await new Promise<void>((r) => server.listen(o.port ?? 0, '127.0.0.1', r));
  return { ...chain, till, buyer, shop, seated, close: () => { server.close(); server.closeAllConnections(); chain.stop(); } };
}
