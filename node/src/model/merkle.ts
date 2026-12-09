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

export const merkleRoot = (leaves: Buffer[]): Buffer => levels(leaves).at(-1)![0];

export function merkleProof(leaves: Buffer[], index: number): Buffer[] {
  const proof: Buffer[] = [];
  let i = index;
  for (const level of levels(leaves).slice(0, -1)) {
    proof.push(level[i ^ 1] ?? level[i]);
    i >>= 1;
  }
  return proof;
}

export function verifyProof(root: Uint8Array, leaf: Buffer, index: number, proof: Buffer[]): boolean {
  let h = leaf;
  let i = index;
  for (const p of proof) {
    h = i & 1 ? pair(p, h) : pair(h, p);
    i >>= 1;
  }
  return h.equals(Buffer.from(root));
}
