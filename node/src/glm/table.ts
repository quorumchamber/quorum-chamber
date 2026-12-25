// The word table on this machine's disk: the vector every word starts as. It is as large as a few hundred seats and one word
// needs one row of it, so it is neither packed nor kept in memory. Without this, every new word waits for the model's page.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { widen, type Checkpoint } from './checkpoint.ts';
import type { FloorShape, Source } from './floor.ts';

const NAME = 'model.embed_tokens.weight', HASH = 32, PIECE = 4096;

function whole(file: string, size: number): boolean {
  if (!existsSync(file)) return false;
  const fd = openSync(file, 'r'), sum = createHash('sha256'), piece = Buffer.alloc(1 << 22);
  try {
    for (let at = 0; at < size;) {
      const n = readSync(fd, piece, 0, Math.min(piece.length, size - at), at);
      if (!n) return false;
      sum.update(piece.subarray(0, n)); at += n;
    }
    const told = Buffer.alloc(HASH + 1);
    return readSync(fd, told, 0, HASH + 1, size) === HASH && told.subarray(0, HASH).equals(sum.digest());
  } finally { closeSync(fd); }
}

/** The same model, with its word table read from `file`. The first time it is copied there out of the published files. */
export async function withTable(from: Checkpoint, file: string, { vocab, hidden }: Pick<FloorShape, 'vocab' | 'hidden'>): Promise<Source & { close(): void }> {
  const row = hidden * 2, size = vocab * row;
  if (!whole(file, size)) {
    const e = await from.find(NAME), part = `${file}.part`;
    if (e.dtype !== 'BF16' || e.shape[0] !== vocab || e.shape[1] !== hidden) throw new Error(`${NAME} is ${e.dtype} ${e.shape}, expected BF16 ${vocab},${hidden}`);
    mkdirSync(dirname(file), { recursive: true });
    const fd = openSync(part, 'w'), sum = createHash('sha256');
    try {
      for (let a = 0; a < vocab; a += PIECE) {
        const b = await from.get(e.file, e.from + a * row, e.from + Math.min(vocab, a + PIECE) * row - 1);
        writeSync(fd, b); sum.update(b);
      }
      writeSync(fd, sum.digest());
    } finally { closeSync(fd); }
    renameSync(part, file);
  }
  const fd = openSync(file, 'r');
  let open = true;
  return {
    vector: (...a) => from.vector(...a),
    rows: async (name, a, b, rows, cols) => {
      if (name !== NAME) return from.rows(name, a, b, rows, cols);
      if (!open) throw new Error('the word table is closed');
      const out = new Uint8Array((b - a) * row);
      if (readSync(fd, out, 0, out.length, a * row) !== out.length) throw new Error(`${file} was cut short`);
      return widen(out);
    },
    // Once: by a second time the number may belong to somebody else's file.
    close: () => { if (open) { open = false; closeSync(fd); } },
  };
}
