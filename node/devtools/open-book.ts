// Opens a book: puts its text and what it is where the floor and the site read them. Both have to be deployed after that, the
// floor first. The text and the few facts about it wait in .local/book/<id>.txt and <id>.json, outside the repository.
//
//   npx tsx devtools/open-book.ts waves            npx tsx devtools/open-book.ts waves --rehearse     (before its day, never to be committed)
import { copyFileSync, readFileSync } from 'node:fs';

const [id, how] = process.argv.slice(2), at = (p: string) => new URL(`../../${p}`, import.meta.url);
if (!/^[a-z]+$/.test(id ?? '')) throw new Error('which book? npx tsx devtools/open-book.ts <id>');
/** When a text is everybody's in every time zone of the United States. */
const FREE: Record<string, number> = { waves: Date.UTC(2027, 0, 1, 10) };
if (Date.now() < (FREE[id] ?? 0) && how !== '--rehearse') throw new Error(`${id} is still under copyright in the United States until ${new Date(FREE[id]).toISOString()}`);
const words = readFileSync(at(`.local/book/${id}.txt`), 'utf8').trim().split(/\s+/).length, says = JSON.parse(readFileSync(at(`.local/book/${id}.json`), 'utf8')) as { title: string; words: number };
if (says.words !== words) throw new Error(`${id}.json says ${says.words} words, and the text has ${words}`);
for (const [from, to] of [['txt', `node/src/real/${id}.txt`], ['txt', `web/public/${id}.txt`], ['json', 'node/src/real/book.json'], ['json', 'web/src/data/book.json']]) copyFileSync(at(`.local/book/${id}.${from}`), at(to));
console.log(`${says.title} is open, ${words.toLocaleString('en-US')} words.`);
