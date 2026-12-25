// Everything a machine needs to answer as GLM-5.2, GLM-5.4 or GLM-4.7-Flash, from an empty disk: the seats and the floor are read out of the
// published files and packed here, checked, kept, and served. Started again, it goes on from what it kept.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Keypair, type PublicKey } from '@solana/web3.js';
import type { ChainReader } from '../chain/reader.ts';
import { callCounts, resumeCalls, type CallCounts } from '../floor/carry.ts';
import { signer } from '../keys.ts';
import { merkleRoot } from '../model/merkle.ts';
import { Checkpoint, LAYERS, PER } from './checkpoint.ts';
import { GLM_FLOOR, expertOf, type FloorShape } from './floor.ts';
import { FloorThreads } from './floor-threads.ts';
import { LiveGlm, tokenBytes } from './live.ts';
import { floorBytes, packed, widest } from './packed.ts';
import { makePrints } from './prints.ts';
import { GlmServer, type GlmServerOptions } from './server.ts';
import { SHARE_CREDIT, SHARE_PRICE, meetShares } from './share.ts';
import { PRINT } from './shelf.ts';
import { SpareSeats } from './spare.ts';
import { withTable } from './table.ts';

/** The root over all 19,200 seats' prints (docs/glm/weights-root.json). On chain it is the model account's. */
export const GLM_ROOT = '47ea548c040d165256b2a8608205b34c2c5dc25743683d01fb6f57e6be33f51a';

export type MachineOptions = Omit<GlmServerOptions, 'live' | 'pool' | 'onAnswered'> & {
  dir: string;
  /** The seats' prints, refused unless they add up to the root. Without any, this machine is the first to pack the model and makes them. */
  prints?: Uint8Array;
  /** What the prints must add up to. With a chain it is the model account's; prints given without either must be GLM-5.2's. */
  root?: string;
  /** Bytes of memory for seats, over all threads. */
  room: number;
  threads: number;
  /** Floor weights packed once or twice. */
  passes?: 1 | 2;
  source?: Checkpoint;
  /** GLM-5.4, GLM-4.7-Flash, or a smaller model for tests. Without it, GLM-5.2. */
  shape?: FloorShape;
  /** Where holders are found, and the tab they are paid from. Without it this machine answers every seat itself. */
  chain?: { reader: ChainReader; model: number; tab: PublicKey; session: Uint8Array; creditMicro: bigint };
  /** Machines of our own that hold the seats between them, and the tab they know: src/glm/share.ts. This one then leaves its disk unchecked. */
  shares?: { urls: string[]; tab: PublicKey; session: Uint8Array };
  log?: (line: string) => void;
};

/** What the floor needs in memory, in bytes. */
export const floorRoom = (passes: 1 | 2 = 2, shape?: FloorShape) => floorBytes(shape, passes);
/** What conversations need in memory when they hold this many tokens between them, in bytes. */
export const talkRoom = (tokens: number, shape?: FloorShape) => tokens * tokenBytes(shape);

/** A folder holds one published model. Another one's files would pass every check of their own and answer nonsense. */
function claim(dir: string, model: string) {
  const file = join(dir, 'model');
  mkdirSync(dir, { recursive: true });
  try { writeFileSync(file, model, { flag: 'wx' }); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const has = readFileSync(file, 'utf8');
    if (has !== model) throw new Error(`${dir} holds ${has}, not ${model}: give this model a folder of its own`);
  }
}

/** Fills the disk: what is there and right stays, the rest is read from the published files. */
export async function prepare(o: MachineOptions) {
  const { dir, threads, room, passes = 2, source = new Checkpoint(), shape, log = () => {} } = o, expert = shape && expertOf(shape);
  const seats = Array.from({ length: shape ? (shape.layers - shape.dense) * shape.experts : LAYERS * PER }, (_, i) => i);
  const now = (what: string) => { let last = Date.now(); return (n: number) => { if (n === seats.length || Date.now() - last > 30_000) { last = Date.now(); log(`${n.toLocaleString('en-US')} of ${seats.length.toLocaleString('en-US')} seats ${what}`); } }; };
  claim(dir, source.base);
  const prints = o.prints ?? await makePrints({ dir, seats: seats.length, threads, base: source.base, shape: expert, onSeat: now('packed for the first time') });
  const made = () => merkleRoot(seats.map((i) => Buffer.from(prints.subarray(i * PRINT, (i + 1) * PRINT)))), root = o.root ? Buffer.from(o.root, 'hex') : o.prints ? Buffer.from(GLM_ROOT, 'hex') : made();
  if (!o.prints) log(`the prints made here add up to ${made().toString('hex')}`);
  const spare = new SpareSeats({ dir: join(dir, 'seats'), prints, root, room, threads, base: source.base, shape: expert });
  const floor = await FloorThreads.open(threads, widest(shape));
  let words: Awaited<ReturnType<typeof withTable>> | undefined;
  const close = async () => { words?.close(); await Promise.all([spare.close(), floor.close()]); };
  try {
    if (!o.shares) await spare.fill(seats, now('on disk'));
    words = await withTable(source, join(dir, 'floor', 'words'), shape ?? GLM_FLOOR);
    const live = await LiveGlm.open(words, { shape, mats: packed(source, { shape, passes, dir: join(dir, 'floor'), threads: floor }), keepers: floor, onLayer: (l) => { if (l % 10 === 9) log(`floor: ${l + 1} layers`); } });
    log('floor ready');
    return { spare, live, close };
  } catch (e) { await close(); throw e; }
}

/** A machine that answers. With a chain it asks the holders first, pays them, and looks for new ones when `meet` is called. */
export async function openGlm(o: MachineOptions) {
  const { chain, shares, dir } = o, nobody = Keypair.generate(), total = ((o.shape?.layers ?? 0) - (o.shape?.dense ?? 0)) * (o.shape?.experts ?? 0) || LAYERS * PER;
  if (chain && shares) throw new Error('holders on chain or machines of our own, not both');
  const ours = shares ? await meetShares(shares.urls, total) : [];
  /** Calls this tab has made to each holder so far. A voucher covers all of them, so the count outlives a restart. */
  const file = join(dir, `calls-${chain?.tab.toBase58()}.json`);
  const counts = (): CallCounts => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; } };
  counts();
  const price = chain ? (await chain.reader.config()).pricePerMCalls : shares ? SHARE_PRICE : 1n, root = chain ? Buffer.from((await chain.reader.model(chain.model)).weightsRoot).toString('hex') : o.root;
  const { spare, live, close: stop } = await prepare({ ...o, root });
  const server: GlmServer = new GlmServer({
    ...o, live, ours: !!shares,
    pool: {
      tab: chain?.tab ?? shares?.tab ?? nobody.publicKey, sign: signer(chain?.session ?? shares?.session ?? nobody.secretKey), pricePerMCalls: price, rateBp: 0, creditMicro: chain?.creditMicro ?? (shares ? SHARE_CREDIT : 1n),
      replicas: ours, spare: spare.answer, crossCheck: shares ? 0 : 0.05, probation: shares ? 0 : 3,
    },
    onAnswered: () => { if (!chain) return; writeFileSync(`${file}.part`, JSON.stringify(callCounts(server.pool.replicas, counts()))); renameSync(`${file}.part`, file); },
  });
  const meet = async () => {
    if (!chain) return;
    await server.pool.meet(chain.reader, chain.model, (fresh) => resumeCalls(fresh, counts(), (r) => server.pool.owed(r)));
    await server.pool.settle().catch((e: Error) => console.error('settling with a holder:', e.message)); // one that was away and is back
  };
  const close = async () => { await server.close(); await stop(); };
  try { await meet(); } catch (e) { await close(); throw e; }
  return { server, spare, meet, close };
}
