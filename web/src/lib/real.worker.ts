// One of the three matrices of a real GLM-5.2 expert: read from the model's published files, packed to four bits here.
import { Checkpoint, widen } from './checkpoint.ts';
import { packMatrix } from './pack4.ts';

export type Piece = { base: string; file: string; from: number; to: number; rows: number; cols: number };
export type Heard = { at: 'read'; bytes: number } | { at: 'packing' } | { at: 'packed'; blob: Uint8Array<ArrayBuffer>; ms: number } | { at: 'failed'; why: string };

const page = self as unknown as { postMessage(m: Heard, move?: Transferable[]): void; onmessage: ((e: MessageEvent<Piece>) => void) | null };

page.onmessage = async ({ data: p }) => {
  try {
    const from = new Checkpoint(p.base);
    let some = 0;
    from.heard = (b) => { some += b; if (some > 400_000) { page.postMessage({ at: 'read', bytes: some }); some = 0; } };
    const raw = await from.get(p.file, p.from, p.to);
    page.postMessage({ at: 'read', bytes: some });
    page.postMessage({ at: 'packing' });
    const t0 = performance.now(), blob = packMatrix(widen(raw), p.rows, p.cols) as Uint8Array<ArrayBuffer>;
    page.postMessage({ at: 'packed', blob, ms: performance.now() - t0 }, [blob.buffer]);
  } catch (e) {
    page.postMessage({ at: 'failed', why: (e as Error).message });
  }
};
