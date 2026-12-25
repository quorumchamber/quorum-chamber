// The whole book as words, and the seat that first worked on each one. A guest whose answer matched ours to the byte leaves
// the word in color, and it stays that way for whoever comes later.
import { deflateRawSync, inflateRawSync } from 'node:zlib';

/** What is kept across a restart: the seats, packed, and the token the reading goes on from. */
export type Kept = { words: number; by: string; at: number };

export class Mural {
  /** The word a token is in, or -1 for one that is only space. */
  readonly wordOf: Int32Array;
  readonly words: number;
  /** The seat of each word plus one. 0 while nobody has worked on it. */
  readonly by: Uint16Array;
  done = 0;

  /** `say` gives the text of token after token. Words are what spaces and line breaks leave, as in `text.split(/\s+/)`. */
  constructor(tokens: readonly number[], say: (token: number) => string, before?: Kept) {
    let word = -1, gap = true;
    this.wordOf = Int32Array.from(tokens, (t) => {
      let own = -1;
      for (const [part] of say(t).matchAll(/\s+|\S+/g)) {
        if (!/\S/.test(part)) { gap = true; continue; }
        if (gap) word++;
        gap = false;
        if (own < 0) own = word;
      }
      return own;
    });
    this.words = word + 1;
    this.by = new Uint16Array(this.words);
    if (before?.words === this.words) try { this.by.set(unpack(before.by)); this.done = this.by.reduce((n, s) => n + (s ? 1 : 0), 0); } catch { this.by.fill(0); }
  }

  /** Colors the word of a token and says which word that is. -1 when it had a color, or is no word. */
  paint(token: number, seat: number): number {
    const w = this.wordOf[token] ?? -1;
    if (w < 0 || this.by[w]) return -1;
    this.by[w] = seat + 1;
    this.done++;
    return w;
  }

  /** The words of tokens `from` to `to` that still have none. */
  bare(from: number, to: number): number {
    const open = new Set<number>();
    for (let t = from; t < Math.min(to, this.wordOf.length); t++) { const w = this.wordOf[t]; if (w >= 0 && !this.by[w]) open.add(w); }
    return open.size;
  }

  /** Two bytes for each word, the low one first. */
  bytes(): Buffer { const b = Buffer.alloc(this.words * 2); this.by.forEach((s, i) => b.writeUInt16LE(s, i * 2)); return b; }
}

/** What two savings of the book have between them. A word with a color in both keeps the older one. */
export function joined(older: Kept | undefined, newer: Kept): Kept {
  if (older?.words !== newer.words) return newer;
  const by = unpack(older.by), more = unpack(newer.by), out = Buffer.alloc(newer.words * 2);
  for (let i = 0; i < newer.words; i++) out.writeUInt16LE(by[i] || more[i], i * 2);
  return { ...newer, by: pack(out) };
}

export const pack = (bytes: Uint8Array) => deflateRawSync(bytes, { level: 9 }).toString('base64');
export function unpack(by: string): Uint16Array {
  const b = inflateRawSync(Buffer.from(by, 'base64'));
  return Uint16Array.from({ length: b.length / 2 }, (_, i) => b.readUInt16LE(i * 2));
}
