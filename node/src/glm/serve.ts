// Starts a machine that answers as GLM-5.2.
//   DIR=/data/glm THREADS=32 ROOM_GB=400 AT_ONCE=4 TOGETHER=2048 PORT=8080 npx tsx src/glm/serve.ts
// With MODEL, RPC, TAB and SESSION set it also finds the holders on chain, asks them first and pays them from that tab.
// PREPARE=1 only fills the disk.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join } from 'node:path';
import { Connection, PublicKey } from '@solana/web3.js';
import { ChainReader } from '../chain/reader.ts';
import { Tokenizer } from '../real/tokenizer.ts';
import { listOf } from '../seat/open.ts';
import { GLM_REPO } from './checkpoint.ts';
import { floorRoom, openGlm, prepare, talkRoom, type MachineOptions } from './machine.ts';

const INTRO = 'You are GLM-5.2, an open model, answering on Quorum: your experts are split into 19,200 seats that people hold on their own computers. Answer briefly.';
const env = (name: string, or?: string) => { const v = process.env[name] ?? or; if (v === undefined) throw new Error(`set ${name}`); return v; };
const log = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`), gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;

const dir = env('DIR'), threads = Number(env('THREADS', String(availableParallelism()))), passes = env('PASSES', '2') === '1' ? 1 : 2;
// All conversations together: 2,048 tokens take 21 GB.
const atOnce = Number(env('AT_ONCE', '4')), together = Number(env('TOGETHER', '2048'));
const room = process.env.ROOM_GB ? Number(process.env.ROOM_GB) * 1e9 : totalmem() * 0.9 - floorRoom(passes) - talkRoom(together) - 4e9;
mkdirSync(dir, { recursive: true });
async function kept(file: string, url: string): Promise<Buffer> {
  const at = join(dir, file);
  try { return readFileSync(at); } catch { /* not here yet */ }
  const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`${url} said ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  writeFileSync(at, b);
  return b;
}
const o: MachineOptions = {
  dir, threads, room, passes, atOnce, together, log, intro: process.env.INTRO ?? INTRO,
  prints: await kept('prints', process.env.PRINTS ?? listOf('glm-5.2')), words: new Tokenizer(JSON.parse((await kept('tokenizer.json', `${GLM_REPO}/tokenizer.json`)).toString())),
  chain: process.env.MODEL ? { model: Number(process.env.MODEL), reader: new ChainReader(new Connection(env('RPC'), 'confirmed')), tab: new PublicKey(env('TAB')), session: Uint8Array.from(JSON.parse(env('SESSION'))), creditMicro: BigInt(env('CREDIT_MICRO', '20000')) } : undefined,
};
log(`${threads} threads, ${gb(room)} of memory for seats, ${gb(floorRoom(passes))} for the floor, ${gb(talkRoom(together))} for ${atOnce} conversations at once; checking the disk`);
if (process.env.PREPARE === '1') { await (await prepare(o)).close(); process.exit(0); }
const { server, meet } = await openGlm(o);
log(`answering at ${await server.listen(Number(env('PORT', '8080')), env('HOST', '127.0.0.1'))}, ${server.status().held} seats held by others`);
if (o.chain) setInterval(() => { meet().catch((e: Error) => console.error('reading holders:', e.message)); }, 60_000);
