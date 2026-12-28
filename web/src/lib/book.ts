// The book our demo reads out loud. What it is stands in data/book.json, the same file as node/src/real/book.json, and its text
// in public/<id>.txt and node/src/real/<id>.txt. A new one is opened by changing those.
import data from '../data/book.json' with { type: 'json' };

export type Book = { id: string; title: string; author: string; year: number; /** What spaces and line breaks leave of it. */ words: number };
export const READS: Book = data;
/** Where a browser keeps which of its words it colored: every book has its own. */
export const keptAs = (b: Book) => (b.id === 'carol' ? 'quorum.book' : `quorum.book.${b.id}`);
/** Points from one word to the next on the wall. A long book is drawn finer, so that all of it still fits on about one screen. */
export const pitchFor = (width: number, words: number) => (width < 640 ? (words > 45_000 ? 2 : 3) : words > 45_000 ? 3 : 5);
