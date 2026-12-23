// What changed in the chamber since the last look: nodes that joined, seats they hold, and USDC redeemed.
// Read only. Every number comes from the program's own accounts, so a post that cites one can be checked by anyone.
//
//   pnpm ledger                      print the chamber and what is new
//   pnpm ledger --json               the same as one JSON object
//   pnpm ledger --state <file>       where the last look is kept (default ../.local/ledger.json)
//   pnpm ledger --keep               do not move the last look forward
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { ACCOUNT, decodeConfig, decodeModel, decodeNode, decodeTab, pda, programId, seatCount } from '../src/chain/program.ts';
import { maskRpc } from '../src/chain/reader.ts';
import { diff, summarize, type Look } from './ledger-core.ts';

/** Who pays for the second look at the live demo: ours, though not the admin. */
const HOUSE = '2YgpMk93wHXpBtfB1dudq1iQ8DcUkfqMCTkQ88vqfWGc';

const argv = process.argv.slice(2);
const flag = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const here = dirname(fileURLToPath(import.meta.url));
const statePath = resolve(flag('state') ?? resolve(here, '../../.local/ledger.json'));
const conn = new Connection(flag('rpc') ?? process.env.QUORUM_RPC ?? 'https://api.mainnet-beta.solana.com', 'confirmed');
const PID = programId();

/** The transactions that moved a node's `redeems` forward, newest first. */
async function redeemsOf(node: string, limit: number) {
  const sigs = await conn.getSignaturesForAddress(new PublicKey(node), { limit });
  return sigs.filter((s) => !s.err).map((s) => ({ signature: s.signature, at: (s.blockTime ?? 0) * 1000 }));
}

async function look(): Promise<Look> {
  const filter = (d: Buffer) => ({ filters: [{ memcmp: { offset: 0, bytes: bs58.encode(d) } }] });
  const [cfgInfo, models, nodes, tabs] = await Promise.all([
    conn.getAccountInfo(pda.config(PID)),
    conn.getProgramAccounts(PID, filter(ACCOUNT.Model)),
    conn.getProgramAccounts(PID, filter(ACCOUNT.Node)),
    conn.getProgramAccounts(PID, filter(ACCOUNT.Tab)),
  ]);
  if (!cfgInfo) throw new Error('the program has no config account');
  const cfg = decodeConfig(cfgInfo.data);
  const modelName = new Map(models.map((m) => [m.pubkey.toBase58(), decodeModel(m.account.data)]));
  return {
    at: Date.now(),
    settled: cfg.settled.toString(),
    models: [...modelName].map(([address, m]) => ({ address, id: m.id, name: m.name, seats: seatCount(m) })),
    nodes: nodes.map((n) => {
      const d = decodeNode(n.account.data);
      return {
        address: n.pubkey.toBase58(), wallet: d.authority.toBase58(), model: d.model.toBase58(), map: d.seats.toString('hex'), seats: d.seatCount,
        active: d.active, ours: d.authority.equals(cfg.admin), settled: d.settled.toString(), redeems: d.redeems.toString(), joined: Number(d.registeredAt) * 1000,
      };
    }),
    tabs: tabs.map((t) => { const d = decodeTab(t.account.data); return { address: t.pubkey.toBase58(), payer: d.payer.toBase58(), ours: d.payer.equals(cfg.admin) || d.payer.toBase58() === HOUSE, deposit: d.deposit.toString(), paid: d.paid.toString() }; }),
  };
}

try {
  const before = existsSync(statePath) ? (JSON.parse(readFileSync(statePath, 'utf8')) as Look) : null;
  const now = await look();
  const events = diff(before, now);
  for (const e of events) if (e.kind === 'paid') e.transactions = await redeemsOf(e.node, Math.min(20, Number(e.redeems)));
  if (!argv.includes('--keep')) {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(`${statePath}.tmp`, JSON.stringify(now, null, 1));
    renameSync(`${statePath}.tmp`, statePath);
  }
  const sum = summarize(now);
  if (argv.includes('--json')) console.log(JSON.stringify({ ...sum, events }, null, 1));
  else {
    for (const m of sum.models) console.log(`${m.name}: ${m.held}/${m.seats} seats held, ${m.nodes} node(s), ${m.outsideNodes} not ours, ${m.outsideSeats} seat(s) held by others`);
    console.log(`paid to seats: ${sum.paid}, of that to others: ${sum.paidOutside}; open tabs ${sum.tabs} (${sum.outsideTabs} not ours)`);
    if (!events.length) console.log(before ? `nothing new since ${new Date(before.at).toISOString()}` : 'first look');
    for (const e of events) console.log(e.kind === 'paid' ? `PAID ${e.usd} to ${e.node}${e.ours ? ' (ours)' : ''} ${e.transactions?.[0]?.signature ?? ''}` : `${e.kind.toUpperCase()} ${e.node}${e.ours ? ' (ours)' : ''} ${e.seats} seats, was ${e.was}`);
  }
} catch (err) {
  console.error(maskRpc((err as Error).message));
  process.exitCode = 1;
}
