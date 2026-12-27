import { calledSeats, run } from './firstWord';
import { GLM } from './glm';

const TOP = GLM.topK, LAYERS = GLM.sparse, PER = GLM.experts;
export { run };

/** The whole word each piece belongs to: GLM-5.2 reads “quorum” as two pieces. */
export const wholeWords: string[] = run.words.map((_, i) => {
  let a = i, b = i + 1;
  while (a > 0 && !run.words[a].startsWith(' ')) a--;
  while (b < run.words.length && !run.words[b].startsWith(' ')) b++;
  return run.words.slice(a, b).join('').trim();
});

/** Seats called for each word of the sentence, inner layer to outer: `calls[word][layer * 8 + k]`. */
export function callsByWord(): Uint16Array[] {
  const all = calledSeats();
  return run.words.map((_, w) => Uint16Array.from({ length: LAYERS * TOP }, (_, i) => Math.floor(i / TOP) * PER + all[w * LAYERS * TOP + i]));
}

/** For every seat, one bit for each word that called it. */
export function wordsOf(calls: Uint16Array[]): Uint32Array {
  const out = new Uint32Array(GLM.seats);
  calls.forEach((seats, w) => seats.forEach((id) => { out[id] |= 1 << w; }));
  return out;
}

const got = new Map<string, Promise<ArrayBuffer>>();
const file = (name: string) => {
  let p = got.get(name);
  if (!p) {
    p = fetch(`/glm/${name}.bin`).then((r) => { if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.arrayBuffer(); });
    p.catch(() => got.delete(name));
    got.set(name, p);
  }
  return p;
};

export type SeatFacts = { fingerprint: string; agreement: number };

/** The hash of a packed seat's bytes, and how close its answers came to the original expert's. */
export async function seatFacts(seat: number): Promise<SeatFacts> {
  const [fingerprint, close] = await Promise.all([fingerprintOf(seat), file('agreement')]);
  return { fingerprint, agreement: new DataView(close).getUint16(seat * 2, true) / 10_000 };
}
/** Only the hash, out of its layer's 8 KB. */
export const fingerprintOf = async (seat: number): Promise<string> =>
  Array.from(new Uint8Array(await file(String(GLM.dense + Math.floor(seat / PER))), (seat % PER) * 32, 32), (b) => b.toString(16).padStart(2, '0')).join('');

export type Kin = { own: Uint8Array; other: Uint8Array };
/** A byte of kin.bin as the cosine it stands for: finer the closer two experts are. */
export const likeness = (byte: number) => 1 - 2 ** (-byte / 24);
/** How close each seat's expert in GLM-5.4 is to the one GLM-5.2 has there, and how close the next closest in its layer is (devtools/glm-kin.ts). */
export const kin = (): Promise<Kin> => file('kin').then((b) => ({ own: new Uint8Array(b, 0, GLM.seats), other: new Uint8Array(b, GLM.seats, GLM.seats) }));
