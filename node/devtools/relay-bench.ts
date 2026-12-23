// What a call through the relay costs beyond the seat's own arithmetic: a floor's line, the relay and one attached seat, all
// on this machine, with a seat that answers at once. Calls have GLM-5.2's shape, 12,292 bytes each way, 8 waiting at a time.
//   npx tsx devtools/relay-bench.ts [calls]
import { Keypair, PublicKey } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { Line } from '../src/line.ts';
import { attach, Relay } from '../src/relay/relay.ts';
import { packAsk } from '../src/seat/ask.ts';
import { Seat, type Runtime } from '../src/seat/server.ts';

const calls = Number(process.argv[2] ?? 6000), size = 12_292, tab = Keypair.generate().publicKey;
const out = Buffer.alloc(size, 7), x = Buffer.alloc(size, 3);
const runtime = { name: 'bench', seats: [1], has: () => true, vector: size, expects: 'a vector', answer: () => out } as unknown as Runtime;
const chain = { tab: async () => ({ payer: tab, sessionKey: tab, mint: PublicKey.default, id: 1n, deposit: 1n << 60n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
const seat = new Seat({ runtime, node: tab, chain, pricePerMCalls: 1n, creditMicro: 1n << 60n, store: '/dev/null' });
const relay = new Relay(), url = await relay.listen(), key = Keypair.generate();
const link = attach({ relay: url, hear: (...call) => seat.hear(...call), key: key.publicKey, sign: signer(key.secretKey) });
const line = new Line(await link.ready, tab.toBase58(), 5000, async () => { throw new Error('no line'); });
const ask = packAsk({ seats: '1', body: x });
for (const pass of ['warm-up', 'measured']) {
  const n = pass === 'warm-up' ? calls / 4 : calls, t = performance.now(), cpu = process.cpuUsage();
  let left = n;
  await Promise.all([...Array(8)].map(async () => { while (left-- > 0) { const r = await line.send(undefined, ask); if (r.status !== 200) throw new Error(r.body.toString()); } }));
  const ms = performance.now() - t, c = process.cpuUsage(cpu);
  if (pass === 'measured') console.log(`${n} calls: ${((ms * 1000) / n).toFixed(0)} us a call, ${((c.user + c.system) / n).toFixed(0)} us of CPU (floor, relay and seat in one process)`);
}
process.exit(0);
