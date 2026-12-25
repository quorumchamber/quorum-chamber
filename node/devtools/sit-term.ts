// `quorum sit` against a made-up floor and made-up weights, on this machine and nowhere else. Draws the real screen, or,
// with a file name, keeps every byte the terminal was sent and when, so a film can be drawn from it.
//   npx tsx devtools/sit-term.ts [seconds] [seats] [file.json]
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { moeSeatBytes } from '../src/real/holder.ts';
import { OLMOE } from '../src/real/moe.ts';
import { CARRIED, sit } from '../src/seat/sit.ts';
import { Noise } from './noise.ts';
import { room } from './sit-room.ts';

const [seconds = '20', many = '1', file] = process.argv.slice(2), count = Number(many), here = await room([402, 17, 926, 530, 871, 65, 233, 710].slice(0, Math.max(2, count)));
const server = createServer((req, res) => { if (req.url === '/prints') return void res.end(here.prints); void here.floor(req, res); });
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop = new AbortController(), t0 = Date.now(), kept: [number, string][] = [];
setTimeout(() => stop.abort(), Number(seconds) * 1000);
const out = { isTTY: true, columns: process.stdout.columns ?? 100, rows: process.stdout.rows ?? 36, write: (s: string) => { if (file) kept.push([Date.now() - t0, s]); else process.stdout.write(s); } };
const t = await sit({ floor: at, count, account: async () => ({ ...CARRIED, weightsRoot: Buffer.from(here.root, 'hex') }), open: { dir: mkdtempSync(join(tmpdir(), 'quorum-sit-')), memory: 16e9, demo: { c: OLMOE, source: new Noise() }, printsUrl: `${at}/prints` }, out, signal: stop.signal });
if (file) writeFileSync(file, JSON.stringify(kept));
console.log(`${t.answered} answered, ${t.same} the same; seat bytes ${moeSeatBytes(OLMOE)}`);
process.exit(t.answered && t.answered === t.same ? 0 : 1);
