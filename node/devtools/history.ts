// Saves the live floor's totals so the next version goes on from them. Run it right before a floor deploy and commit the file:
//   npx tsx devtools/history.ts [floor url]
import { writeFileSync } from 'node:fs';
import { historyOf } from '../src/real/history.ts';

const floor = process.argv[2] ?? 'https://quorum-floor.onrender.com';
const get = async (path: string) => { const r = await fetch(`${floor}${path}`, { signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); };
const status = await get('/v1/status');
if (status.phase !== 'ready') throw new Error(`the floor is ${status.phase}`);
if (status.queue) console.log(`${status.queue} answers are under way: their calls will be missing`);
const h = historyOf(status, await get('/v1/holders'));
writeFileSync(new URL('../proof/history.json', import.meta.url), `${JSON.stringify(h)}\n`);
console.log(`since ${h.since}: ${h.seatCalls.reduce((a, b) => a + b, 0).toLocaleString('en-US')} calls, ${h.checked} checked, ${h.served.chats} answers, second look ${h.second?.asked ?? 0} for ${Object.keys(h.second?.calls ?? {}).length} machine(s)`);
