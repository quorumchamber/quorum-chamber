// `quorum join`: this machine makes its key and waits; the wallet claims seats for that key from a browser. The two never
// meet, so the wallet's own key is never on the machine that serves.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { PublicKey } from '@solana/web3.js';
import type { NodeAccount } from '../chain/program.ts';

export const CLAIM_PAGE = 'https://quorumchamber.com/seat/';
/** The live demo's model, which pays holders for a second look, and the small one that runs the whole path for practice. */
export const DEMO_MODEL = 3;
export const PRACTICE_MODEL = 2;
/** GLM-5.2 and the small GLM from the same maker: open to claim on Solana, and held ahead of the floor that will call them. */
export const GLM_MODEL = 1;
export const FLASH_MODEL = 4;
/** The page picks the model this link names, and offers the demo's only to a node that says it can serve it. A link with no model is the practice one's. */
export const claimLink = (nodeKey: PublicKey, model = DEMO_MODEL) => `${CLAIM_PAGE}?node=${nodeKey.toBase58()}${model === PRACTICE_MODEL ? '' : `&model=${model}`}#claim`;

type Named = { node: NodeAccount };
export type NodesOf<T> = { model: number; nodes: T[] };

/**
 * The wallet this machine serves for: the one whose node names this key and holds seats. Anybody can write this key into
 * a node of their own once it is public, so the wallet that joined first is kept and wins, and two strangers are never
 * chosen between. A wallet named with --authority is the only one looked for.
 * With several models, best first, a wallet kept for any of them beats a stranger in all of them.
 */
export function holderAmong<T extends Named>(sets: NodesOf<T>[], nodeKey: PublicKey, want: { only?: string; kept?: (string | null)[] }): { model: number; node: T } | null {
  const mine = sets.flatMap(({ model, nodes }) => nodes.filter((n) => n.node.nodeKey.equals(nodeKey) && n.node.seatCount > 0).map((node) => ({ model, node })));
  const by = (w: string | null) => mine.find((m) => m.node.node.authority.toBase58() === w) ?? null;
  if (want.only) return by(want.only);
  for (const w of want.kept ?? []) {
    const known = by(w);
    if (known) return known;
  }
  const wallets = new Set(mine.map((m) => m.node.node.authority.toBase58())).size;
  if (wallets > 1) throw new Error(`${wallets} wallets name this machine's key: say which is yours with --authority <wallet address>`);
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
