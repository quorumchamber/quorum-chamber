// Everything a machine needs to answer as GLM-5.2, from an empty disk: the seats and the floor are read out of the
// published files and packed here, checked, kept, and served. Started again, it goes on from what it kept.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Keypair, type PublicKey } from '@solana/web3.js';
import type { ChainReader } from '../chain/reader.ts';
import { callCounts, resumeCalls, type CallCounts } from '../floor/carry.ts';
import { signer } from '../keys.ts';
import { Checkpoint, LAYERS, PER } from './checkpoint.ts';
import type { FloorShape } from './floor.ts';
import { FloorThreads } from './floor-threads.ts';
import { LiveGlm, tokenBytes } from './live.ts';
import { floorBytes, packed, widest } from './packed.ts';
import { GlmServer, type GlmServerOptions } from './server.ts';
import { SpareSeats } from './spare.ts';

/** The root over all 19,200 seats' prints (docs/glm/weights-root.json). On chain it is the model account's. */
export const GLM_ROOT = '47ea548c040d165256b2a8608205b34c2c5dc25743683d01fb6f57e6be33f51a';

export type MachineOptions = Omit<GlmServerOptions, 'live' | 'pool' | 'onAnswered'> & {
  dir: string;
  /** The seats' prints, refused unless they add up to the root. */
  prints: Uint8Array;
  root?: string;
  /** Bytes of memory for seats, over all threads. */
  room: number;
  threads: number;
  /** Floor weights packed once or twice. */
  passes?: 1 | 2;
  source?: Checkpoint;
  /** A smaller model than GLM-5.2, for tests. */
  shape?: FloorShape;
  /** Where holders are found, and the tab they are paid from. Without it this machine answers every seat itself. */
  chain?: { reader: ChainReader; model: number; tab: PublicKey; session: Uint8Array; creditMicro: bigint };
  log?: (line: string) => void;
};

/** What the floor needs in memory, in bytes. */
export const floorRoom = (passes: 1 | 2 = 2) => floorBytes(undefined, passes);
/** What conversations need in memory when they hold this many tokens between them, in bytes. */
export const talkRoom = (tokens: number) => tokens * tokenBytes();

/** Fills the disk: what is there and right stays, the rest is read from the published files. */
export async function prepare(o: MachineOptions) {
  const { dir, prints, threads, room, passes = 2, source = new Checkpoint(), shape, log = () => {} } = o, root = Buffer.from(o.root ?? GLM_ROOT, 'hex');
  const seats = Array.from({ length: shape ? (shape.layers - shape.dense) * shape.experts : LAYERS * PER }, (_, i) => i);
  mkdirSync(dir, { recursive: true });
  const spare = new SpareSeats({ dir: join(dir, 'seats'), prints, root, room, threads, base: source.base, shape: shape && { hidden: shape.hidden, inter: shape.inter } });
  const floor = await FloorThreads.open(threads, widest(shape)), close = async () => { await Promise.all([spare.close(), floor.close()]); };
  try {
    let last = Date.now();
    await spare.fill(seats, (n) => { if (n === seats.length || Date.now() - last > 30_000) { last = Date.now(); log(`${n.toLocaleString('en-US')} of ${seats.length.toLocaleString('en-US')} seats on disk`); } });
    const live = await LiveGlm.open(source, { shape, mats: packed(source, { shape, passes, dir: join(dir, 'floor'), threads: floor }), keepers: floor, onLayer: (l) => { if (l % 10 === 9) log(`floor: ${l + 1} layers`); } });
    log('floor ready');
    return { spare, live, close };
  } catch (e) { await close(); throw e; }
}

/** A machine that answers. With a chain it asks the holders first, pays them, and looks for new ones when `meet` is called. */
export async function openGlm(o: MachineOptions) {
  const { chain, dir } = o, nobody = Keypair.generate();
  /** Calls this tab has made to each holder so far. A voucher covers all of them, so the count outlives a restart. */
  const file = join(dir, `calls-${chain?.tab.toBase58()}.json`);
  const counts = (): CallCounts => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; } };
  counts();
  const price = chain ? (await chain.reader.config()).pricePerMCalls : 1n, { spare, live, close: stop } = await prepare(o);
  const server: GlmServer = new GlmServer({
    ...o, live,
    pool: {
      tab: chain?.tab ?? nobody.publicKey, sign: signer(chain?.session ?? nobody.secretKey), pricePerMCalls: price, rateBp: 0, creditMicro: chain?.creditMicro ?? 1n,
      replicas: [], spare: spare.answer, crossCheck: 0.05, probation: 3,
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
