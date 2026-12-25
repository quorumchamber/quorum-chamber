// Brings one seat of the live demo's model into this tab: 12.6 MB from the model authors' files, checked against the root on
// Solana. What it takes is only loaded when somebody asks for a seat.
import type { MoeSeats } from './moe.ts';
import type { Step } from './moeLoad.ts';
import { ROOT } from './sit.ts';

/** `heard`: bytes read so far, of how many. */
export async function bring(seat: number, heard?: (s: Step) => void): Promise<MoeSeats> {
  const [{ loadMoe, browserShelf }, { OLMOE }, { Checkpoint }] = await Promise.all([import('./moeLoad.ts'), import('./moe.ts'), import('./checkpoint.ts')]);
  const r = await fetch('/olmoe.prints');
  if (!r.ok) throw new Error('The list of fingerprints did not load.');
  // A holder's own seat is found where it is kept. A guest's is not kept.
  return loadMoe(OLMOE, { seats: [seat], prints: new Uint8Array(await r.arrayBuffer()), root: ROOT, from: new Checkpoint(OLMOE.files), shelf: { get: browserShelf('olmoe').get, put: async () => {} }, heard });
}
