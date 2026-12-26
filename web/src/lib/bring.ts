// Brings one seat of the live demo's model into this tab: 12.6 MB from the model authors' files, checked against the root on
// Solana. What it takes is only loaded when somebody asks for a seat, or is about to.
import type { MoeSeats } from './moe.ts';
import type { Step } from './moeLoad.ts';
import { ROOT } from './sit.ts';

const code = () => Promise.all([import('./moeLoad.ts'), import('./moe.ts'), import('./checkpoint.ts')]);
const list = async () => { const r = await fetch('/olmoe.prints'); if (!r.ok) throw new Error('The list of fingerprints did not load.'); return new Uint8Array(await r.arrayBuffer()); };
let near: { code: ReturnType<typeof code>; list: Promise<Uint8Array<ArrayBuffer>> } | null = null;

/** The pointer is on the button. Everything but the seat itself comes now: our code, the list of fingerprints, and a line to the place the seat is read from. */
export function getReady() {
  if (near) return;
  near = { code: code(), list: list() };
  Promise.all([near.code, near.list]).catch(() => { near = null; });
  const l = document.createElement('link');
  l.rel = 'preconnect'; l.crossOrigin = 'anonymous'; l.href = 'https://huggingface.co';
  document.head.append(l);
}

/** `heard`: bytes read so far, of how many. */
export async function bring(seat: number, heard?: (s: Step) => void): Promise<MoeSeats> {
  getReady();
  const [[{ loadMoe, browserShelf }, { OLMOE }, { Checkpoint }], prints] = await Promise.all([near!.code, near!.list]);
  // A holder's own seat is found where it is kept. A guest's is not kept.
  return loadMoe(OLMOE, { seats: [seat], prints, root: ROOT, from: new Checkpoint(OLMOE.files), shelf: { get: browserShelf('olmoe').get, put: async () => {} }, heard });
}
