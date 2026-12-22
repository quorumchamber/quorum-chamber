// `quorum join`: this machine makes its key and waits; the wallet claims seats for that key from a browser. The two never
// meet, so the wallet's own key is never on the machine that serves.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { PublicKey } from '@solana/web3.js';
import type { NodeAccount } from '../chain/program.ts';

export const CLAIM_PAGE = 'https://quorumchamber.com/seat/';
export const claimLink = (nodeKey: PublicKey) => `${CLAIM_PAGE}?node=${nodeKey.toBase58()}#claim`;

type Named = { node: NodeAccount };

/**
 * The wallet this machine serves for: the one whose node names this key and holds seats. Anybody can write this key into
 * a node of their own once it is public, so the wallet that joined first is kept and wins, and two strangers are never
 * chosen between. A wallet named with --authority is the only one looked for.
 */
export function holderFor<T extends Named>(nodes: T[], nodeKey: PublicKey, want: { only?: string; kept?: string | null }): T | null {
  const mine = nodes.filter((n) => n.node.nodeKey.equals(nodeKey) && n.node.seatCount > 0), by = (w?: string | null) => mine.find((n) => n.node.authority.toBase58() === w) ?? null;
  if (want.only) return by(want.only);
  const known = by(want.kept);
  if (known) return known;
  if (mine.length > 1) throw new Error(`${mine.length} wallets name this machine's key: say which is yours with --authority <wallet address>`);
  return mine[0] ?? null;
}

type Kept = Record<string, string>;
const read = (path: string): Kept => {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Kept) : {};
  } catch {
    return {};
  }
};
const slot = (nodeKey: PublicKey, model: number) => `${nodeKey.toBase58()}:${model}`;

export const keptHolder = (path: string, nodeKey: PublicKey, model: number): string | null => read(path)[slot(nodeKey, model)] ?? null;
export const keepHolder = (path: string, nodeKey: PublicKey, model: number, wallet: PublicKey) =>
  writeFileSync(path, JSON.stringify({ ...read(path), [slot(nodeKey, model)]: wallet.toBase58() }), { mode: 0o600 });
