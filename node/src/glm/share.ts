// GLM-5.2 dealt out over machines of our own, before its seats are on chain: program k of n holds every n-th seat in memory
// and serves it the way a holder's machine does, on credit and for signed vouchers. Nobody is paid here: the tab only exists
// between these machines. With 32 programs each holds 600 seats, 12 GB, which is what one 16 GB laptop could.
//   K=3 OF=32 DIR=/data/glm TAB=<address> SESSION_KEY=<public key> PORT=9003 npx tsx src/glm/share.ts
// With RELAY=<url> it dials out to a relay instead of being dialled, for a machine nobody can reach.
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import type { TabAccount } from '../chain/program.ts';
import type { Replica } from '../floor/pool.ts';
import { signer } from '../keys.ts';
import { attach, relayEndpoint } from '../relay/relay.ts';
import { Seat } from '../seat/server.ts';
import { Checkpoint, LAYERS, PER } from './checkpoint.ts';
import { GLM_ROOT } from './machine.ts';
import type { ExpertShape } from './q4.ts';
import { GlmRuntime } from './runtime.ts';
import { SeatShelf, glmSeats } from './shelf.ts';

/** What a call costs between our own machines, so the vouchers and the credit are the real ones. */
export const SHARE_PRICE = 2_000_000n, SHARE_CREDIT = 10_000n;

/** The seats of program k of n: every n-th one, so a layer's work is spread over all of them. */
export const shareOf = (k: number, of: number, total: number) => {
  if (!Number.isInteger(k) || !Number.isInteger(of) || k < 0 || k >= of) throw new Error(`program ${k} of ${of} is not one`);
  return Array.from({ length: Math.ceil((total - k) / of) }, (_, i) => k + i * of);
};

/** A tab that exists between our own machines only. */
const between = (tab: PublicKey, sessionKey: PublicKey): TabAccount => ({ payer: tab, sessionKey, mint: PublicKey.default, id: 0n, deposit: 1n << 62n, paid: 0n, openedAt: 0n, closingAt: 0n });

export type ShareOptions = {
  k: number; of: number; dir: string; prints: Uint8Array; root: Uint8Array; tab: PublicKey; sessionKey: PublicKey;
  total?: number; shape?: ExpertShape; source?: Checkpoint; host?: string; port?: number; relay?: string; onSeat?: (n: number, of: number) => void;
};

export async function openShare(o: ShareOptions) {
  const seats = shareOf(o.k, o.of, o.total ?? LAYERS * PER), key = Keypair.generate(), tab = between(o.tab, o.sessionKey);
  let n = 0;
  const shelf = new SeatShelf({ dir: join(o.dir, 'seats'), make: glmSeats(o.source ?? new Checkpoint(), o.shape), prints: o.prints, root: o.root, seats, onSeat: () => o.onSeat?.(++n, seats.length) });
  const runtime = await GlmRuntime.load({ name: 'GLM-5.2', root: o.root, seats, fetch: shelf.seat, shape: o.shape });
  const seat = new Seat({
    runtime, node: key.publicKey, pricePerMCalls: SHARE_PRICE, creditMicro: SHARE_CREDIT, store: join(tmpdir(), `share-${key.publicKey.toBase58()}.json`), host: o.host, port: o.port,
    chain: { tab: async (t) => (t.equals(o.tab) ? tab : null), rateBp: async () => 0, redeemed: async () => 0n },
  });
  if (!o.relay) return { seat, endpoint: await seat.listen(), close: () => seat.close() };
  const line = attach({ relay: o.relay, hear: (...call) => seat.hear(...call), key: key.publicKey, sign: signer(key.secretKey) });
  await line.ready;
  return { seat, endpoint: relayEndpoint(o.relay, key.publicKey), close: async () => { line.stop(); await seat.close(); } };
}

/** Meets our own machines at these addresses. All of them have to be there, and together they must hold every seat once. */
export async function meetShares(urls: string[], total = LAYERS * PER): Promise<Replica[]> {
  const met = await Promise.allSettled(urls.map(async (url, i): Promise<Replica> => {
    const endpoint = url.replace(/\/$/, ''), r = await fetch(`${endpoint}/v1/seat`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`${endpoint} said ${r.status}`);
    const { node, seats } = (await r.json()) as { node: string; seats: number[] }, address = new PublicKey(node);
    return { address, authority: address, endpoint, seats: new Set(seats), frontCount: 0, holdings: null, label: `machine ${i + 1}`, calls: 0n, paid: 0n };
  }));
  const away = met.flatMap((m, i) => (m.status === 'rejected' ? [`machine ${i + 1} (${(m.reason as Error).message})`] : []));
  if (away.length) throw new Error(`not there: ${away.join(', ')}`);
  const found = met.flatMap((m) => (m.status === 'fulfilled' ? [m.value] : []));
  const times = new Uint8Array(total);
  for (const r of found) for (const s of r.seats) times[s]++;
  const missing = times.reduce((n, t) => n + Number(t === 0), 0), twice = times.reduce((n, t) => n + Number(t > 1), 0);
  if (missing || twice) throw new Error(`these machines leave ${missing} of ${total} seats empty and hold ${twice} twice`);
  return found;
}

if (process.argv[1]?.endsWith('share.ts')) {
  const env = (name: string, or?: string) => { const v = process.env[name] ?? or; if (v === undefined) throw new Error(`set ${name}`); return v; };
  const dir = env('DIR'), k = Number(env('K')), began = Date.now();
  let last = 0;
  const { seat, endpoint } = await openShare({
    k, of: Number(env('OF')), dir, prints: readFileSync(join(dir, 'prints')), root: Buffer.from(env('ROOT', GLM_ROOT), 'hex'), tab: new PublicKey(env('TAB')), sessionKey: new PublicKey(env('SESSION_KEY')),
    host: env('HOST', '0.0.0.0'), port: Number(env('PORT', String(9000 + k))), relay: process.env.RELAY,
    onSeat: (n, of) => { if (n === of || Date.now() - last > 15_000) { last = Date.now(); console.log(`machine ${k + 1}: ${n} of ${of} seats in memory`); } },
  });
  console.log(`machine ${k + 1}: ${seat.o.runtime.seats.length} seats at ${endpoint}, ${Math.round((Date.now() - began) / 1000)} s`);
}
