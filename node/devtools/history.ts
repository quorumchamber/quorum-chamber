// Saves the live floor's totals so the next version goes on from them. Run it right before a floor deploy and commit the file:
//   npx tsx devtools/history.ts [floor url]
import { writeFileSync } from 'node:fs';
import { historyOf } from '../src/real/history.ts';
import { pack } from '../src/real/mural.ts';

const floor = process.argv[2] ?? 'https://quorum-floor.onrender.com';
const get = async (path: string) => { const r = await fetch(`${floor}${path}`, { signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); };
const status = await get('/v1/status');
if (status.phase !== 'ready') throw new Error(`the floor is ${status.phase}`);
if (status.queue) console.log(`${status.queue} answers are under way: their calls will be missing`);
// The colored words of the book, once there is a floor that keeps them.
const r = status.guests?.book ? await fetch(`${floor}/v1/book`, { signal: AbortSignal.timeout(20_000) }) : null, by = r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
if (r && !r.ok) throw new Error(`/v1/book: ${r.status}`);
const h = historyOf(status, await get('/v1/holders'), Date.now(), by && { words: by.length / 2, by: pack(by), at: status.guests.book.at });
writeFileSync(new URL('../proof/history.json', import.meta.url), `${JSON.stringify(h)}\n`);
if (status.guests?.book) console.log(`${status.guests.book.done.toLocaleString('en-US')} of ${status.guests.book.words.toLocaleString('en-US')} words of the book have a color`);
console.log(`since ${h.since}: ${h.seatCalls.reduce((a, b) => a + b, 0).toLocaleString('en-US')} calls, ${h.checked} checked, ${h.served.chats} answers, second look ${h.second?.asked ?? 0} for ${Object.keys(h.second?.calls ?? {}).length} machine(s)`);
