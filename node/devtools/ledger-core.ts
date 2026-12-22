// The arithmetic behind `pnpm ledger`, kept apart from the RPC so it can be tested.
import { seatsOf } from '../src/chain/program.ts';

export type LookNode = { address: string; wallet: string; model: string; map: string; seats: number; active: boolean; ours: boolean; settled: string; redeems: string; joined: number };
export type Look = {
  at: number; settled: string;
  models: { address: string; id: number; name: string; seats: number }[];
  nodes: LookNode[];
  tabs: { address: string; payer: string; ours: boolean; deposit: string; paid: string }[];
};
export type LedgerEvent =
  | { kind: 'joined' | 'seats' | 'left'; node: string; wallet: string; ours: boolean; seats: number; was: number }
  | { kind: 'paid'; node: string; wallet: string; ours: boolean; micro: string; usd: string; redeems: string; transactions?: { signature: string; at: number }[] };

/** USDC has six decimals, and a toy seat earns fractions of a cent, so nothing is rounded away. */
export const usdc = (micro: bigint) => {
  const whole = micro / 1_000_000n, rest = (micro % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `$${whole.toLocaleString('en-US')}${rest ? `.${rest.padEnd(2, '0')}` : ''}`;
};

export function diff(before: Look | null, now: Look): LedgerEvent[] {
  if (!before) return [];
  const old = new Map(before.nodes.map((n) => [n.address, n]));
  const out: LedgerEvent[] = [];
  for (const n of now.nodes) {
    const was = old.get(n.address), who = { node: n.address, wallet: n.wallet, ours: n.ours };
    const held = n.active ? n.seats : 0, had = was?.active ? was.seats : 0;
    if (held !== had) out.push({ kind: !had ? 'joined' : !held ? 'left' : 'seats', ...who, seats: held, was: had });
    const micro = BigInt(n.settled) - BigInt(was?.settled ?? 0);
    if (micro > 0n) out.push({ kind: 'paid', ...who, micro: micro.toString(), usd: usdc(micro), redeems: (BigInt(n.redeems) - BigInt(was?.redeems ?? 0)).toString() });
  }
  const here = new Set(now.nodes.map((n) => n.address));
  for (const n of before.nodes) if (!here.has(n.address) && n.active && n.seats) out.push({ kind: 'left', node: n.address, wallet: n.wallet, ours: n.ours, seats: 0, was: n.seats });
  return out;
}

export function summarize(l: Look) {
  const outside = l.nodes.filter((n) => !n.ours);
  const add = (xs: string[]) => xs.reduce((s, x) => s + BigInt(x), 0n);
  return {
    at: new Date(l.at).toISOString(),
    paid: usdc(BigInt(l.settled)), paidOutside: usdc(add(outside.map((n) => n.settled))),
    tabs: l.tabs.length, outsideTabs: l.tabs.filter((t) => !t.ours).length,
    models: l.models.map((m) => {
      const on = l.nodes.filter((n) => n.model === m.address && n.active);
      const held = (ns: LookNode[]) => new Set(ns.flatMap((n) => seatsOf(Buffer.from(n.map, 'hex')))).size;
      const others = on.filter((n) => !n.ours);
      return { id: m.id, name: m.name, seats: m.seats, held: held(on), nodes: on.length, outsideNodes: others.length, outsideSeats: held(others) };
    }),
  };
}
