// Saves the live floor's totals so the next version goes on from them. Run it right before a floor deploy and commit the file:
//   npx tsx devtools/history.ts [floor url]
// Run it now and then between deploys too: a floor that falls over starts again from the file it was deployed with, and then
// this keeps the higher totals that were saved, adds the words colored since, and says that the floor needs a deploy.
import { readFileSync, writeFileSync } from 'node:fs';
import { both } from '../src/real/crowd.ts';
import { historyOf, type History } from '../src/real/history.ts';
import { joined, pack, unpack } from '../src/real/mural.ts';
import { countOf, type Paces } from '../src/real/pace.ts';

const floor = process.argv[2] ?? 'https://quorum-floor.onrender.com';
const get = async (path: string) => { const r = await fetch(`${floor}${path}`, { signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); };
const status = await get('/v1/status');
if (status.phase !== 'ready') throw new Error(`the floor is ${status.phase}`);
if (status.queue) console.log(`${status.queue} answers are under way: their calls will be missing`);
// The colored words of the book, once there is a floor that keeps them.
const r = status.guests?.book ? await fetch(`${floor}/v1/book`, { signal: AbortSignal.timeout(20_000) }) : null, by = r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
if (r && !r.ok) throw new Error(`/v1/book: ${r.status}`);
const file = new URL('../proof/history.json', import.meta.url), saved = JSON.parse(readFileSync(file, 'utf8')) as History, book = by && joined(saved.guests?.book, { words: by.length / 2, by: pack(by), at: status.guests.book.at });
// A book that was closed: its colors are kept beside the totals, under the number of its words.
const closed = saved.guests?.book;
if (closed && by && closed.words !== by.length / 2) { const own = new URL(`../proof/book-${closed.words}.json`, import.meta.url); writeFileSync(own, `${JSON.stringify(closed)}\n`); console.log(`a new book is open; the colors of the last one are in ${own.pathname.split('/').pop()}, commit it too`); }
const live = historyOf(status, await get('/v1/holders'), Date.now(), book), callsOf = (x: History) => x.seatCalls.reduce((a, b) => a + b, 0), fell = live.since === saved.since && (callsOf(live) < callsOf(saved) || (live.guests?.answered ?? 0) < (saved.guests?.answered ?? 0));
const h: History = fell ? { ...saved, ...(saved.guests && book && { guests: { ...saved.guests, book } }) } : live;
// The experts of one word that visitors answered again, once there is a floor that hands them out.
if (status.crowd) h.crowd = both(saved.crowd, (await get('/v1/600')).cells);
else if (saved.crowd) h.crowd = saved.crowd;
// The computers that were timed, once there is a floor that counts them.
const paces = status.pace ? ((await get('/v1/pace')).by as Paces) : null, more = [paces, saved.pace].filter((p) => p != null).sort((a, b) => countOf(b) - countOf(a))[0];
if (more) h.pace = more;
if (fell) console.log(`THE FLOOR WENT BACK: it counts ${callsOf(live).toLocaleString('en-US')} calls and ${live.guests?.answered ?? 0} by guests, and ${callsOf(saved).toLocaleString('en-US')} and ${saved.guests?.answered ?? 0} were saved. Commit this file and deploy the floor.`);
writeFileSync(file, `${JSON.stringify(h)}\n`);
// The same totals once more, a line for each time they were saved: the front page draws its curve from them.
const curve = new URL('../../web/src/data/sofar.json', import.meta.url), so = JSON.parse(readFileSync(curve, 'utf8')) as { since: string; at: [string, number, number][] }, point: [string, number, number] = [`${h.read.slice(0, 16)}Z`, callsOf(h), h.checked], last = so.at.at(-1);
if (!last || (point[1] > last[1] && point[0] > last[0])) writeFileSync(curve, `{\n  "since": ${JSON.stringify(so.since)},\n  "at": [\n${[...so.at, point].map((x) => `    ${JSON.stringify(x).replaceAll(',', ', ')}`).join(',\n')}\n  ]\n}\n`);
if (h.pace) console.log(`${countOf(h.pace)} computers timed`);
if (h.crowd) console.log(`${h.crowd.match(/.{3}/g)!.filter((x) => x.trim()).length} of ${h.crowd.length / 3} experts of the word have an answer`);
if (book) console.log(`${unpack(book.by).reduce((n, s) => n + (s ? 1 : 0), 0).toLocaleString('en-US')} of ${status.guests.book.words.toLocaleString('en-US')} words of the book have a color`);
console.log(`since ${h.since}: ${h.seatCalls.reduce((a, b) => a + b, 0).toLocaleString('en-US')} calls, ${h.checked} checked, ${h.served.chats} answers, second look ${h.second?.asked ?? 0} for ${Object.keys(h.second?.calls ?? {}).length} machine(s)`);
