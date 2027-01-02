// `quorum check [seat]`: all 19,200 of GLM-5.2's seat prints, folded on this computer and held against the number on Solana.
// No weights are read and nothing is signed. The 0.6 MB list can come from anywhere, because a wrong one doesn't fold to the root.
import { readFile } from 'node:fs/promises';
import { FIRST, PER } from './glm/checkpoint.ts';
import { merkleLevels, merkleProof, verifyProof } from './model/merkle.ts';

const PRINT = 32;
export type Folded = { rows: Buffer[][]; root: Buffer; hashes: number; ms: number };

export function printsOf(list: Uint8Array): Buffer[] {
  if (!list.length || list.length % PRINT) throw new Error(`a list of seat prints is 32 bytes a seat, and this one is ${list.length} bytes`);
  const all = Buffer.from(list);
  return Array.from({ length: all.length / PRINT }, (_, i) => all.subarray(i * PRINT, (i + 1) * PRINT));
}

/** Two prints into one, row after row, until one is left: the same tree the program on Solana keeps the root of. */
export function foldAll(list: Uint8Array): Folded {
  const prints = printsOf(list), t0 = performance.now(), rows = merkleLevels(prints), ms = performance.now() - t0;
  return { rows, root: rows.at(-1)![0], hashes: rows.slice(1).reduce((sum, row) => sum + row.length, 0), ms };
}

/** Where a seat sits in the model, and whether its print climbs the tree to the root in 15 hashes. */
export function seatPath(list: Uint8Array, seat: number, root: Uint8Array) {
  const prints = printsOf(list);
  if (!Number.isInteger(seat) || seat < 0 || seat >= prints.length) throw new Error(`seats are 0-${prints.length - 1}`);
  const proof = merkleProof(prints, seat);
  return { seat, expert: seat % PER, layer: FIRST + Math.floor(seat / PER), print: prints[seat], steps: proof.length, right: verifyProof(root, prints[seat], seat, proof) };
}

export async function readList(from: string): Promise<Uint8Array> {
  if (!/^https?:\/\//.test(from)) return new Uint8Array(await readFile(from));
  const r = await fetch(from, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`could not read the list of seat prints: the server said ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

const n = (x: number) => x.toLocaleString('en-US'), eights = (b: Uint8Array) => Buffer.from(b).toString('hex').match(/.{8}/g)!.join(' ');
const paint = (on: boolean) => (code: number, s: string) => (on ? `\x1b[38;5;${code}m${s}\x1b[0m` : s);
/** From the seats' orange at the top to Solana's green at the bottom. */
const SHADES = [208, 209, 179, 143, 107, 71, 36, 37];
const WIDE = 56;

/** The tree as a funnel: one line a row, as wide as the row's count on a log scale, its count beside it. */
export function funnel(counts: number[], color = false): string[] {
  const c = paint(color), top = Math.log2(counts[0] + 1), label = n(counts[0]).length;
  return counts.map((count, i) => {
    const w = Math.max(1, Math.round((WIDE * Math.log2(count + 1)) / top)), pad = ' '.repeat(Math.floor((WIDE - w) / 2));
    const shade = SHADES[Math.min(SHADES.length - 1, Math.floor((i * SHADES.length) / counts.length))];
    return `  ${pad}${c(shade, '⣿'.repeat(w))}${' '.repeat(WIDE - w - pad.length)}  ${c(245, n(count).padStart(label))}`;
  });
}

export type Chain = { root: Uint8Array; slot: number } | { error: string };

export function checkSays(f: Folded, chain: Chain, o: { color?: boolean; seat?: ReturnType<typeof seatPath>; face?: string[]; cli: string }): string {
  const c = paint(!!o.color), strong = (s: string) => (o.color ? `\x1b[1m${s}\x1b[0m` : s), seats = f.rows[0].length;
  const out = [...funnel(f.rows.map((r) => r.length), o.color), '', `  this computer  ${eights(f.root)}`];
  if ('error' in chain) {
    out.push(`  Solana has     ${c(245, 'not read')}`, '', `  Solana didn't answer: ${chain.error}`, `  The number above is still the one you worked out. Try again, or look it up on GLM-5.2's account.`);
  } else {
    const same = Buffer.from(chain.root).equals(f.root);
    out.push(`  Solana has     ${eights(chain.root)}  ${c(245, `slot ${n(chain.slot)}`)}`, '');
    out.push(same ? strong(`  The same number. ${n(f.hashes)} hashes in ${n(Math.max(1, Math.round(f.ms)))} ms, folded from all ${n(seats)} seats of GLM-5.2.`)
      : strong(`  These don't match. Please tell us on X, @quorumchamber.`));
    if (same) out.push(`  Change one bit in any seat and it comes out different.`);
  }
  if (o.seat) {
    const s = o.seat;
    if (o.face) out.push('', ...o.face, '', `  Seat ${n(s.seat)}'s face: a light for every 1 in its print, as quorumchamber.com/atlas draws it.`);
    out.push('', `  Seat ${n(s.seat)} is expert ${s.expert} of layer ${s.layer}. Its print ${Buffer.from(s.print).toString('hex').slice(0, 16)}… climbs to the root in ${s.steps} hashes: ${s.right ? 'right' : 'wrong'}.`);
  }
  out.push('', `  GLM-5.2's seats can be claimed now, and nothing answers for it yet.`);
  out.push(o.seat ? `  A seat in the model that answers today: ${o.cli} sit` : `  One seat's way up: ${o.cli} check 7231. A seat in the model that answers today: ${o.cli} sit`);
  return out.join('\n');
}
