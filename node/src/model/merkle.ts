// The weights root: a Merkle tree over every seat's expert bytes, in seat order, written on chain with the model.
// A seat holder proves it serves the right expert, and a user checks any expert it downloads, against that root.
import { createHash } from 'node:crypto';

const sha = (...parts: Uint8Array[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

export function leafHash(seat: number, blob: Uint8Array): Buffer {
  const i = Buffer.alloc(4);
  i.writeUInt32LE(seat);
  return sha(Buffer.from('quorum/expert/1'), i, blob);
}

const pair = (a: Buffer, b: Buffer) => sha(Buffer.from([1]), a, b);

function levels(leaves: Buffer[]): Buffer[][] {
  if (leaves.length === 0) throw new Error('no leaves');
  const out = [leaves];
  while (out[out.length - 1].length > 1) {
    const cur = out[out.length - 1];
    const next: Buffer[] = [];
    for (let i = 0; i < cur.length; i += 2) next.push(pair(cur[i], cur[i + 1] ?? cur[i]));
    out.push(next);
  }
  return out;
}

/** The tree once, for a root and as many proofs as are asked for. */
export function merkleTree(leaves: Buffer[]): { root: Buffer; proof: (index: number) => Buffer[] } {
  const all = levels(leaves);
  return { root: all.at(-1)![0], proof: (index) => all.slice(0, -1).map((level, d) => level[(index >> d) ^ 1] ?? level[index >> d]) };
}
export const merkleRoot = (leaves: Buffer[]): Buffer => merkleTree(leaves).root;
/** Every row of the tree, the leaves first and the root alone last: what `quorum check` draws. */
export const merkleLevels = (leaves: Buffer[]): Buffer[][] => levels(leaves);
export const merkleProof = (leaves: Buffer[], index: number): Buffer[] => merkleTree(leaves).proof(index);

export function verifyProof(root: Uint8Array, leaf: Buffer, index: number, proof: Buffer[]): boolean {
  let h = leaf;
  let i = index;
  for (const p of proof) {
    h = i & 1 ? pair(p, h) : pair(h, p);
    i >>= 1;
  }
  return h.equals(Buffer.from(root));
}
