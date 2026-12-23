// Who could take a seat right now: every wallet holding the network token, what it could back, and whether the claim the
// site would hand it goes through. Read only: each claim is simulated on mainnet with no signature, and nothing is sent.
// Pools, locks and other program accounts are left out, and so is the wallet that runs the program.
//
//   QUORUM_RPC=<url> npx tsx devtools/holders.ts [--try 60] [--tab] [--json]
//   --tab: claims made for a browser tab, which is left less SOL
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { decodeConfig, pda, programId } from '../src/chain/program.ts';
import { maskRpc } from '../src/chain/reader.ts';

const argv = process.argv.slice(2), n = (v: number) => v.toLocaleString('en-US');
const url = process.env.QUORUM_RPC ?? 'https://api.mainnet-beta.solana.com', conn = new Connection(url, 'confirmed');
const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), GLM_SEATS = 19_200;

/** The site's own claim code, pointed at this RPC, so what is tried here is what a holder's wallet would be handed. */
const real = globalThis.fetch;
globalThis.fetch = ((to: RequestInfo | URL, init?: RequestInit) => real(typeof to === 'string' && init?.method === 'POST' ? url : to, init)) as typeof fetch;
const site = (file: string) => import(new URL(`../../web/src/lib/${file}`, import.meta.url).href);
const { ENOUGH, most, pick, places, prepare, standing } = await site('claim.ts');

/** Runs `job` over `xs`, a few at a time. */
async function each<T, R>(xs: T[], wide: number, job: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let at = 0;
  await Promise.all(Array.from({ length: wide }, async () => { while (at < xs.length) { const i = at++; out[i] = await job(xs[i]); } }));
  return out;
}

async function main() {
  const cfgInfo = await conn.getAccountInfo(pda.config(programId()));
  if (!cfgInfo) throw new Error('the program has no config account');
  const cfg = decodeConfig(cfgInfo.data), mint = cfg.seatMint, perSeat = cfg.seatUnit;
  const rows = await conn.getProgramAccounts(TOKEN, { dataSlice: { offset: 32, length: 40 }, filters: [{ dataSize: 165 }, { memcmp: { offset: 0, bytes: mint.toBase58() } }] });
  const bags = new Map<string, bigint>();
  let elsewhere = 0n;
  for (const { account: { data } } of rows) {
    const owner = data.subarray(0, 32), amount = data.readBigUInt64LE(32);
    if (amount === 0n) continue;
    const who = new PublicKey(owner);
    if (!PublicKey.isOnCurve(owner) || who.equals(cfg.admin)) { elsewhere += amount; continue; }
    bags.set(who.toBase58(), (bags.get(who.toBase58()) ?? 0n) + amount);
  }
  const able = [...bags].filter(([, v]) => v >= perSeat).sort((a, b) => (b[1] > a[1] ? 1 : -1));
  const seats = able.map(([, v]) => Number(v / perSeat)), backed = seats.reduce((a, b) => a + b, 0), whole = (v: bigint) => Number(v / 1_000_000n);

  // Spread over the list, from the largest bag to the smallest that is enough for one seat.
  const most_ = Math.min(able.length, Number(argv[argv.indexOf('--try') + 1]) || 60), sample = Array.from({ length: most_ }, (_, i) => able[Math.floor((i * able.length) / most_)][0]);
  const tried = await each(sample, 6, async (who) => {
    const wallet = new PublicKey(who).toBytes(), nodeKey = Keypair.generate().publicKey.toBytes();
    try {
      const at = await places(wallet, mint.toBase58()), s = await standing(wallet, nodeKey, at), take = Math.min(8, most(s));
      const { cost } = await prepare(at, { wallet, nodeKey, seats: pick(s, wallet, take), total: s.total, now: s.node, fee: argv.includes('--tab') && s.fee > BigInt(ENOUGH) ? BigInt(ENOUGH) : s.fee }, s.lamports);
      return { ok: true, why: '', take, sol: cost / 1e9 };
    } catch (e) { return { ok: false, why: (e as Error).message, take: 0, sol: 0 }; }
  });
  const why = new Map<string, number>();
  for (const t of tried) if (!t.ok) why.set(t.why, (why.get(t.why) ?? 0) + 1);
  const good = tried.filter((t) => t.ok), look = {
    at: new Date().toISOString(), wallets: bags.size, able: able.length, backed, held: whole([...bags.values()].reduce((a, b) => a + b, 0n)), elsewhere: whole(elsewhere),
    tenOrMore: seats.filter((v) => v >= 10).length, front: able.filter(([, v]) => v >= cfg.frontMin).length,
    tried: tried.length, wouldLand: good.length, seatsTried: good.reduce((a, t) => a + t.take, 0), sol: good.length ? Math.max(...good.map((t) => t.sol)) : 0, why: Object.fromEntries(why),
  };
  if (argv.includes('--json')) return console.log(JSON.stringify(look));
  console.log(`${n(look.wallets)} wallets hold the token; ${n(look.able)} hold enough for a seat, ${n(look.tenOrMore)} for ten or more, ${n(look.front)} for the front bench`);
  console.log(`together they back ${n(look.backed)} seats, ${(look.backed / GLM_SEATS).toFixed(1)} times GLM-5.2's ${n(GLM_SEATS)}`);
  console.log(`claims tried without sending: ${good.length} of ${tried.length} would land (${look.seatsTried} seats, at most ${look.sol.toFixed(4)} SOL each)`);
  for (const [w, c] of why) console.log(`  ${c} would not: ${w}`);
}
main().catch((e) => { console.error(maskRpc(String((e as Error).message ?? e))); process.exit(1); });
