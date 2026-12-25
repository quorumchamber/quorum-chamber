// Starts a machine that answers as GLM-5.2, or with GLM=5.4 or GLM=4.7-Flash as one of those, each from a folder of its own.
//   GLM=5.2 DIR=/data/glm THREADS=32 ROOM_GB=400 AT_ONCE=4 TOGETHER=2048 PORT=8080 npx tsx src/glm/serve.ts
// Nobody has packed all of GLM-5.4 yet: the first machine makes its prints and leaves them in DIR/prints, and PRINTS=<url>
// hands them to the next one.
// With MODEL, RPC, TAB and SESSION set it also finds the holders on chain, asks them first and pays them from that tab.
// With MACHINES=<url,url,…>, TAB and SESSION set the seats are held by machines of our own instead: src/glm/share.ts.
// TOKENS_A_DAY=600000 deals that many out over the seats, for the apps of whoever holds them: src/seat/key.ts.
// PREPARE=1 only fills the disk.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join } from 'node:path';
import { Connection, PublicKey } from '@solana/web3.js';
import { ChainReader } from '../chain/reader.ts';
import { Tokenizer } from '../real/tokenizer.ts';
import { listOf } from '../seat/open.ts';
import { FLASH, GLM52, GLM54 } from './chat.ts';
import { Checkpoint, FLASH_REPO, GLM54_REPO, GLM_REPO } from './checkpoint.ts';
import { FLASH_FLOOR, GLM54_FLOOR, GLM_FLOOR } from './floor.ts';
import { floorRoom, openGlm, prepare, talkRoom, type MachineOptions } from './machine.ts';

const intro = (name: string, seats: number) => `You are ${name}, an open model, answering on Quorum: your experts are split into ${seats.toLocaleString('en-US')} seats that people hold on their own computers. Answer briefly.`;
const env = (name: string, or?: string) => { const v = process.env[name] ?? or; if (v === undefined) throw new Error(`set ${name}`); return v; };
const log = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`), gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;

const MODELS = {
  '5.2': { repo: GLM_REPO, shape: undefined, list: listOf('glm-5.2'), speech: GLM52 }, '5.4': { repo: GLM54_REPO, shape: GLM54_FLOOR, list: undefined, speech: GLM54 },
  '4.7-Flash': { repo: FLASH_REPO, shape: FLASH_FLOOR, list: undefined, speech: FLASH },
};
const which = env('GLM', '5.2'), model = MODELS[which as keyof typeof MODELS], list = process.env.PRINTS ?? model?.list;
if (!model) throw new Error(`GLM is ${Object.keys(MODELS).join(' or ')}, not ${which}`);
const whole = model.shape ?? GLM_FLOOR, dir = env('DIR'), threads = Number(env('THREADS', String(availableParallelism()))), passes = env('PASSES', '2') === '1' ? 1 : 2;
// All conversations together: 2,048 tokens take 21 GB, and 28 GB in GLM-5.4, which reads its middle layers twice.
const atOnce = Number(env('AT_ONCE', '4')), together = Number(env('TOGETHER', '2048'));
const room = process.env.ROOM_GB ? Number(process.env.ROOM_GB) * 1e9 : totalmem() * 0.9 - floorRoom(passes, model.shape) - talkRoom(together, model.shape) - 4e9;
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
  dir, threads, room, passes, atOnce, together, log, tokensADay: process.env.TOKENS_A_DAY ? Number(process.env.TOKENS_A_DAY) : undefined, intro: process.env.INTRO ?? intro(model.speech.name, (whole.layers - whole.dense) * whole.experts), shape: model.shape, speech: model.speech, source: new Checkpoint(model.repo), root: process.env.ROOT,
  prints: list ? await kept('prints', list) : undefined, words: new Tokenizer(JSON.parse((await kept('tokenizer.json', `${model.repo}/tokenizer.json`)).toString())),
  shares: process.env.MACHINES ? { urls: env('MACHINES').split(','), tab: new PublicKey(env('TAB')), session: Uint8Array.from(JSON.parse(env('SESSION'))) } : undefined,
  chain: process.env.MODEL ? { model: Number(process.env.MODEL), reader: new ChainReader(new Connection(env('RPC'), 'confirmed')), tab: new PublicKey(env('TAB')), session: Uint8Array.from(JSON.parse(env('SESSION'))), creditMicro: BigInt(env('CREDIT_MICRO', '20000')) } : undefined,
};
log(`${threads} threads, ${gb(room)} of memory for seats, ${gb(floorRoom(passes, model.shape))} for the floor, ${gb(talkRoom(together, model.shape))} for ${atOnce} conversations at once; checking the disk`);
if (process.env.PREPARE === '1') { await (await prepare(o)).close(); process.exit(0); }
const { server, meet } = await openGlm(o);
log(`answering at ${await server.listen(Number(env('PORT', '8080')), env('HOST', '127.0.0.1'))}, ${server.status().held} seats held by others`);
if (o.chain) setInterval(() => { meet().catch((e: Error) => console.error('reading holders:', e.message)); }, 60_000);
