// Everything a machine needs to answer as GLM-5.2, GLM-5.4 or GLM-4.7-Flash, from an empty disk: the seats and the floor are read out of the
// published files and packed here, checked, kept, and served. Started again, it goes on from what it kept.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Keypair, type PublicKey } from '@solana/web3.js';
import type { ChainReader } from '../chain/reader.ts';
import { callCounts, resumeCalls, type CallCounts } from '../floor/carry.ts';
import { signer } from '../keys.ts';
import { buildNative } from '../native.ts';
import { Rounds, openHouse, type HouseOptions } from '../real/second.ts';
import { leafHash, merkleRoot } from '../model/merkle.ts';
import { Checkpoint, LAYERS, PER } from './checkpoint.ts';
import { GLM_FLOOR, expertOf, type FloorShape, type Mats, type Source } from './floor.ts';
import { FloorThreads } from './floor-threads.ts';
import { Guesser, type Home } from './guess.ts';
import { SeatHall } from './hall.ts';
import { LiveGlm, glmWire, tokenBytes } from './live.ts';
import type { Kept } from './pack8.ts';
import { floorBytes, packed, widest } from './packed.ts';
import { makePrints } from './prints.ts';
import { GLM_EXPERT, packExpert, seatBytes } from './q4.ts';
import { GlmRuntime, decodeOutput, encodeInput } from './runtime.ts';
import { GlmServer, type GlmServerOptions } from './server.ts';
import { SHARE_CREDIT, SHARE_PRICE, meetShares } from './share.ts';
import { PRINT, seatFile } from './shelf.ts';
import { SpareSeats } from './spare.ts';
import { withTable } from './table.ts';

/** The root over all 19,200 seats' prints (docs/glm/weights-root.json). On chain it is the model account's. */
export const GLM_ROOT = '47ea548c040d165256b2a8608205b34c2c5dc25743683d01fb6f57e6be33f51a';
/** The same over GLM-4.7-Flash's 2,944 (docs/glm-flash/weights-root.json). */
export const FLASH_ROOT = '2062788c478ec90aa2a863231a459f2e9992003417b1e8cf041eb8343af224d2';

export type MachineOptions = Omit<GlmServerOptions, 'live' | 'pool' | 'onAnswered' | 'rounds'> & {
  dir: string;
  /** The seats' prints, refused unless they add up to the root. Without any, this machine is the first to pack the model and makes them. */
  prints?: Uint8Array;
  /** What the prints must add up to. With a chain it is the model account's; prints given without either must be GLM-5.2's. */
  root?: string;
  /** Bytes of memory for seats, over all threads. */
  room: number;
  threads: number;
  /** How floor weights are kept: a byte each where the kernel is compiled for the chip, and packed twice at four bits elsewhere, unless this says otherwise. */
  passes?: Kept;
  /** The model's own guesser goes ahead of it (src/glm/guess.ts). Its experts stay here, in memory: 5.1 GB in GLM-5.2. */
  guess?: boolean;
  source?: Checkpoint;
  /** GLM-5.4, GLM-4.7-Flash, or a smaller model for tests. Without it, GLM-5.2. */
  shape?: FloorShape;
  /** Where holders are found, and the tab they are paid from. Without it this machine answers every seat itself. */
  chain?: { reader: ChainReader; model: number; tab: PublicKey; session: Uint8Array; creditMicro: bigint };
  /** This machine answers and nobody waits for a holder; afterwards the holders look at a share of it again and are paid from that tab. Instead of `chain`. */
  house?: Omit<HouseOptions, 'onTrouble'>;
  /** Machines of our own that hold the seats between them, and the tab they know: src/glm/share.ts. This one then leaves its disk unchecked. */
  shares?: { urls: string[]; tab: PublicKey; session: Uint8Array };
  log?: (line: string) => void;
};

/** What the floor needs in memory, in bytes. */
export const floorRoom = (passes: Kept = 2, shape?: FloorShape) => floorBytes(shape, passes);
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

/** The guesser with all its experts, packed like seats, from the folder or from the model. */
async function atHome(from: Source, mats: Mats, { source, dir, s }: { source: Checkpoint; dir: string; s: FloorShape }): Promise<Home> {
  const shape = expertOf(s), first = (s.layers - s.dense) * s.experts, held = new GlmRuntime('guesser', shape), size = { hidden: s.hidden, inter: s.inter };
  mkdirSync(dir, { recursive: true });
  for (let e = 0; e < s.experts; e++) {
    const file = join(dir, `${e}`), n = (m: string) => `model.layers.${s.layers}.mlp.experts.${e}.${m}_proj.weight`;
    let kept: Buffer | null = null;
    try { kept = readFileSync(file); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
    let bytes: Uint8Array | undefined = kept?.subarray(0, -32);
    if (!kept || !leafHash(first + e, bytes!).equals(kept.subarray(-32))) {
      bytes = packExpert(await source.matrix(n('gate'), s.inter, s.hidden), await source.matrix(n('up'), s.inter, s.hidden), await source.matrix(n('down'), s.hidden, s.inter), size);
      writeFileSync(`${file}.part`, Buffer.concat([bytes, leafHash(first + e, bytes)])); renameSync(`${file}.part`, file);
    }
    held.sit(first + e, bytes!);
  }
  return { guesser: await Guesser.read(from, s, mats), ask: async (e, shown) => shown.map((x) => decodeOutput(held.answer([first + e], encodeInput(x))!, s.hidden)) };
}

/** Fills the disk: what is there and right stays, the rest is read from the published files. */
export async function prepare(o: MachineOptions) {
  const { dir, threads, room, source = new Checkpoint(), shape, log = () => {} } = o, expert = shape && expertOf(shape);
  const seats = Array.from({ length: shape ? (shape.layers - shape.dense) * shape.experts : LAYERS * PER }, (_, i) => i);
  const now = (what: string) => { let last = Date.now(); return (n: number) => { if (n === seats.length || Date.now() - last > 30_000) { last = Date.now(); log(`${n.toLocaleString('en-US')} of ${seats.length.toLocaleString('en-US')} seats ${what}`); } }; };
  claim(dir, source.base);
  const prints = o.prints ?? await makePrints({ dir, seats: seats.length, threads, base: source.base, shape: expert, onSeat: now('packed for the first time') });
  const made = () => merkleRoot(seats.map((i) => Buffer.from(prints.subarray(i * PRINT, (i + 1) * PRINT)))), root = o.root ? Buffer.from(o.root, 'hex') : o.prints ? Buffer.from(GLM_ROOT, 'hex') : made();
  if (!o.prints) log(`the prints made here add up to ${made().toString('hex')}`);
  const spare = new SpareSeats({ dir: join(dir, 'seats'), prints, root, room, threads, base: source.base, shape: expert });
  // The seats are kept in memory once, as many as fit, and all threads work on each question. When not all of them fit, the
  // others are read off the disk as they are called.
  const all = seats.length * seatBytes(expert), whole = !o.shares && room >= all, count = Math.floor(room / seatBytes(expert)), chairs = o.shares || whole ? undefined : { count, layers: shape ? shape.layers - shape.dense : LAYERS, per: shape?.experts ?? PER, bring: spare.bring };
  const floor = await FloorThreads.open(threads, widest(shape), floorBytes(shape && o.guess ? { ...shape, layers: shape.layers + 2 } : shape ?? (o.guess ? { ...GLM_FLOOR, layers: GLM_FLOOR.layers + 2 } : undefined), o.passes) + (o.shares ? 0 : whole ? all : count * seatBytes(expert)), buildNative(join(dir, 'kernel'), log)), hall = o.shares ? null : new SeatHall(floor, expert ?? GLM_EXPERT, chairs);
  let words: Awaited<ReturnType<typeof withTable>> | undefined;
  const close = async () => { words?.close(); await Promise.all([spare.close(), hall?.close()]); await floor.close(); };
  try {
    if (!o.shares) await spare.fill(seats, now('on disk'), whole ? hall!.room.bind(hall) : undefined);
    if (whole) { await spare.close(); log('every seat is in memory'); } else if (chairs) log(`memory for ${count.toLocaleString('en-US')} of ${seats.length.toLocaleString('en-US')} seats, the others are read when they are called`);
    words = await withTable(source, join(dir, 'floor', 'words'), shape ?? GLM_FLOOR);
    const passes = o.passes ?? (floor.bytes ? 'bytes' : 2), mats = packed(source, { shape, passes, dir: join(dir, 'floor'), threads: floor }), home = o.guess ? await atHome(words, mats, { source, dir: join(dir, 'guesser'), s: shape ?? GLM_FLOOR }) : undefined;
    if (home) log('the guesser is at home');
    const live = await LiveGlm.open(words, { shape, mats, home, onLayer: (l) => { if (l % 10 === 9) log(`floor: ${l + 1} layers`); } });
    log('floor ready');
    return { spare: hall ?? spare, live, close };
  } catch (e) { await close(); throw e; }
}

/** A machine that answers. With a chain it asks the holders first, pays them, and looks for new ones when `meet` is called. */
export async function openGlm(o: MachineOptions) {
  const { chain, shares, house, dir } = o, nobody = Keypair.generate(), total = ((o.shape?.layers ?? 0) - (o.shape?.dense ?? 0)) * (o.shape?.experts ?? 0) || LAYERS * PER;
  if ([chain, shares, house].filter(Boolean).length > 1) throw new Error('holders who answer, holders who look again or machines of our own: one of them');
  const ours = shares ? await meetShares(shares.urls, total) : [];
  /** Calls this tab has made to each holder so far. A voucher covers all of them, so the count outlives a restart. */
  const file = join(dir, `calls-${chain?.tab.toBase58()}.json`);
  const counts = (): CallCounts => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; } };
  counts();
  const price = chain ? (await chain.reader.config()).pricePerMCalls : shares ? SHARE_PRICE : 1n, listed = chain ?? house, root = listed ? Buffer.from((await listed.reader.model(listed.model)).weightsRoot).toString('hex') : o.root;
  const { spare, live, close: stop } = await prepare({ ...o, root });
  const expert = o.shape && expertOf(o.shape), hidden = (o.shape ?? GLM_FLOOR).hidden, per = (o.shape ?? GLM_FLOOR).experts;
  /** Who is right, from the seat's bytes on this disk once they are checked against the chain again. */
  const truth = async (seat: number, x: Float64Array) => {
    const bytes = readFileSync(seatFile(join(dir, 'seats'), seat)), own = new GlmRuntime('truth', expert, 1), print = (o.prints ?? readFileSync(join(dir, 'prints'))).subarray(seat * PRINT, (seat + 1) * PRINT);
    if (bytes.length !== seatBytes(expert) || !leafHash(seat, bytes).equals(print)) throw new Error(`seat ${seat} on this machine's disk is spoiled`);
    own.sit(seat, bytes);
    return glmWire(hidden).read(Buffer.from(own.answer([seat], encodeInput(x))!), 1)[0];
  };
  const rounds = house && new Rounds(() => openHouse<GlmRuntime>({ wire: glmWire(hidden), truth, seats: total, perLayer: per }, { ...house, onTrouble: (line) => o.log?.(`second look: ${line}`) }));
  const answer: typeof spare.answer = rounds ? async (seats, x) => { const outs = await spare.answer(seats, x); rounds.house?.look.seen(seats, x, outs); return outs; } : spare.answer;
  const server: GlmServer = new GlmServer({
    ...o, live, ours: !!shares, rounds,
    pool: {
      tab: chain?.tab ?? shares?.tab ?? nobody.publicKey, sign: signer(chain?.session ?? shares?.session ?? nobody.secretKey), pricePerMCalls: price, rateBp: 0, creditMicro: chain?.creditMicro ?? (shares ? SHARE_CREDIT : 1n),
      replicas: ours, spare: answer, crossCheck: shares ? 0 : 0.05, probation: shares ? 0 : 3,
    },
    onAnswered: () => { if (!chain) return; writeFileSync(`${file}.part`, JSON.stringify(callCounts(server.pool.replicas, counts()))); renameSync(`${file}.part`, file); },
  });
  const meet = async () => {
    if (rounds) return rounds.go();
    if (!chain) return;
    await server.pool.meet(chain.reader, chain.model, (fresh) => resumeCalls(fresh, counts(), (r) => server.pool.owed(r)));
    await server.pool.settle().catch((e: Error) => console.error('settling with a holder:', e.message)); // one that was away and is back
  };
  const close = async () => { rounds?.close(); await server.close(); await stop(); };
  try { await meet(); } catch (e) { await close(); throw e; }
  return { server, spare, meet, close };
}
