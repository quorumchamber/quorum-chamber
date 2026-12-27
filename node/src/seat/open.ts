// What a machine computes with for the seats it holds. The toy chamber is made from a seed. A real model's seat is read out
// of the model's own published files, packed here, and only served if its print adds up to the root in the model's account.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { seatCount, type ModelAccount } from '../chain/program.ts';
import { FLASH } from '../glm/chat.ts';
import { Checkpoint, FLASH_REPO, GLM_REPO } from '../glm/checkpoint.ts';
import { FLASH_FLOOR, expertOf } from '../glm/floor.ts';
import { GLM_EXPERT, seatBytes, type ExpertShape } from '../glm/q4.ts';
import { GlmRuntime, type SeatBlob } from '../glm/runtime.ts';
import { SeatShelf, glmSeats, seatFile, type Make } from '../glm/shelf.ts';
import { GLM_5_2 } from '../model/glm.ts';
import { merkleRoot } from '../model/merkle.ts';
import { TOY, seatCountOf } from '../model/toy.ts';
import { MoeRuntime, moeSeatBytes, moeSeats } from '../real/holder.ts';
import { OLMOE, type MoeConfig } from '../real/moe.ts';
import { HubSource, type TensorSource } from '../real/source.ts';
import { toyRuntime, type Runtime } from './server.ts';

/** The list of every seat's print, 32 bytes each. Where it comes from doesn't matter: a wrong list doesn't fold to the root on chain. */
export const listOf = (file: string) => `https://quorumchamber.com/${file}.prints`;
/** The folder a model's seats are kept in on a holder's machine. */
export const seatFolder = (model: string) => (model === OLMOE.name ? 'olmoe' : model === FLASH.name ? 'glm-4.7-flash' : 'glm');
/** GLM's models this version can hold seats of: where their files are, what one expert is, and the name of their list of prints. */
const GLMS: Record<string, { repo: string; shape: ExpertShape; list: string }> = {
  [GLM_5_2.name]: { repo: GLM_REPO, shape: GLM_EXPERT, list: 'glm-5.2' },
  [FLASH.name]: { repo: FLASH_REPO, shape: expertOf(FLASH_FLOOR), list: 'glm-4.7-flash' },
};
/** How much of a machine's memory its seats may fill. */
const ROOM = 0.7;

export type OpenOptions = {
  model: Pick<ModelAccount, 'name' | 'weightsRoot' | 'layers' | 'denseLayers' | 'experts' | 'expertBytes'>;
  seats: number[];
  /** Where this model's seats are kept. */
  dir: string;
  memory: number;
  log?: (line: string) => void;
  source?: Checkpoint;
  printsUrl?: string;
  shape?: ExpertShape;
  /** The live demo's model, and where its files are. */
  demo?: { c: MoeConfig; source: TensorSource };
  /** Asked for already (`getReady`): the list of prints, and the weights of the first seat. */
  ready?: Ready;
};

/** What a seat of the live demo needs besides its own weights, asked for while the rest is still being settled. */
export type Ready = { list?: Promise<Uint8Array>; first?: { seat: number; weights: Promise<Uint8Array[]> } };
const quiet = <T>(p: Promise<T>) => { p.catch(() => {}); return p; };

async function printsFrom(url: string): Promise<Uint8Array> {
  const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`could not read the list of seat prints: the server said ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** What one seat of GLM-5.2 has to be: its print, out of a list that adds up to the root in the model's account. */
export async function printOnChain(model: Pick<ModelAccount, 'weightsRoot'>, seat: number, from = listOf('glm-5.2')): Promise<Buffer> {
  const all = Buffer.from(await printsFrom(from)), prints = Array.from({ length: all.length / 32 }, (_, i) => all.subarray(i * 32, i * 32 + 32));
  if (!merkleRoot(prints).equals(Buffer.from(model.weightsRoot))) throw new Error('the list of seat prints does not add up to the number on Solana');
  if (!prints[seat]) throw new Error(`seats are 0-${prints.length - 1}`);
  return prints[seat];
}

/** Starts on whatever isn't on this machine yet. Nothing here is trusted: `openSeats` checks it all against the root. */
export function getReady(o: Pick<OpenOptions, 'dir' | 'printsUrl' | 'demo'>, ready: Ready = {}, seat?: number): Ready {
  if (!ready.list && !existsSync(join(o.dir, 'prints'))) ready.list = quiet(printsFrom(o.printsUrl ?? listOf('olmoe')));
  if (seat !== undefined && o.demo && !existsSync(seatFile(o.dir, seat, 'q8'))) ready.first = { seat, weights: quiet(moeSeats(o.demo.source, o.demo.c).read(seat)) };
  return ready;
}

const gb = (n: number) => (n < 1e9 ? `${Math.ceil(n / 1e6)} MB` : `${(n / 1e9).toFixed(1)} GB`);

type Fetch = (seat: number) => Promise<SeatBlob>;
/** What this version knows how to serve besides the toy chamber. */
function known<W>(o: OpenOptions): { list: string; make: Make<W>; sit: (fetch: Fetch) => Promise<Runtime> } | null {
  const { model, seats } = o, root = model.weightsRoot, demo = o.demo?.c ?? OLMOE;
  const glm = Object.hasOwn(GLMS, model.name) ? GLMS[model.name] : null;
  if (glm) {
    const shape = o.shape ?? glm.shape;
    return { list: glm.list, make: glmSeats(o.source ?? new Checkpoint(glm.repo), shape) as unknown as Make<W>, sit: (fetch) => GlmRuntime.load({ name: model.name, root, seats, fetch, shape }) };
  }
  if (model.name !== demo.name) return null;
  const make = moeSeats(o.demo?.source ?? new HubSource(demo.repo, demo.revision), demo), first = o.ready?.first;
  const early: typeof make = first ? { ...make, read: (seat) => (seat === first.seat ? first.weights.catch(() => make.read(seat)) : make.read(seat)) } : make;
  return { list: 'olmoe', make: early as unknown as Make<W>, sit: (fetch) => MoeRuntime.load({ c: demo, root, seats, fetch }) };
}

export async function openSeats(o: OpenOptions): Promise<Runtime> {
  const { model, seats } = o, total = seatCount(model), log = o.log ?? (() => {});
  if (model.name === TOY.name && total === seatCountOf(TOY)) return toyRuntime(TOY, seats);
  const it = known(o), one = it?.make.bytes ?? 0;
  if (!it || model.expertBytes !== one) throw new Error(`this version can't serve ${model.name}: a later one will`);
  if (seats.length * one > o.memory * ROOM) throw new Error(`${seats.length.toLocaleString('en-US')} seats take ${gb(seats.length * one)} of memory and this machine has ${gb(o.memory)}: ${Math.floor((o.memory * ROOM) / one).toLocaleString('en-US')} fit`);
  const open = (prints: Uint8Array) => {
    if (prints.length !== total * 32) throw new Error(`the list of seat prints is ${prints.length} bytes, not ${total * 32}`);
    let n = 0;
    return new SeatShelf({ dir: o.dir, make: it.make, prints, root: model.weightsRoot, seats, onSeat: (seat, from) => log(`seat ${seat}: ${from === 'disk' ? 'already here' : 'read and packed'}, matches the chain (${++n} of ${seats.length})`) });
  };
  const file = join(o.dir, 'prints');
  let shelf: SeatShelf<unknown> | null = null;
  try { shelf = open(readFileSync(file)); } catch { /* not here yet, or not the list for this root: fetched below */ }
  if (!shelf) {
    const from = o.printsUrl ?? listOf(it.list), prints = await (o.ready?.list?.catch(() => printsFrom(from)) ?? printsFrom(from));
    shelf = open(prints);
    mkdirSync(o.dir, { recursive: true });
    writeFileSync(`${file}.part`, prints);
    renameSync(`${file}.part`, file);
  }
  return it.sit(shelf.seat);
}
