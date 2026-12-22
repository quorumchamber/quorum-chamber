// What a machine computes with for the seats it holds. The toy chamber is made from a seed. A GLM-5.2 seat is read out of
// the model's own published files, packed here, and only served if its print adds up to the root in the model's account.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { seatCount, type ModelAccount } from '../chain/program.ts';
import { Checkpoint } from '../glm/checkpoint.ts';
import { GLM_EXPERT, seatBytes, type ExpertShape } from '../glm/q4.ts';
import { GlmRuntime } from '../glm/runtime.ts';
import { SeatShelf } from '../glm/shelf.ts';
import { GLM_5_2 } from '../model/glm.ts';
import { TOY, seatCountOf } from '../model/toy.ts';
import { toyRuntime, type Runtime } from './server.ts';

/** Every GLM-5.2 seat's print, 32 bytes each. Where it comes from doesn't matter: a wrong list doesn't fold to the root on chain. */
export const PRINTS_URL = 'https://quorumchamber.com/glm-5.2.prints';
/** How much of a machine's memory its seats may fill. */
const ROOM = 0.7;

export type OpenOptions = {
  model: Pick<ModelAccount, 'name' | 'weightsRoot' | 'layers' | 'denseLayers' | 'experts' | 'expertBytes'>;
  seats: number[];
  dir: string;
  memory: number;
  log?: (line: string) => void;
  source?: Checkpoint;
  printsUrl?: string;
  shape?: ExpertShape;
};

const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;

export async function openSeats(o: OpenOptions): Promise<Runtime> {
  const { model, seats } = o, total = seatCount(model), shape = o.shape ?? GLM_EXPERT, log = o.log ?? (() => {}), one = seatBytes(shape);
  if (model.name === TOY.name && total === seatCountOf(TOY)) return toyRuntime(TOY, seats);
  if (model.name !== GLM_5_2.name || model.expertBytes !== one) throw new Error(`this version can't serve ${model.name}: a later one will`);
  if (seats.length * one > o.memory * ROOM) throw new Error(`${seats.length.toLocaleString('en-US')} seats take ${gb(seats.length * one)} of memory and this machine has ${gb(o.memory)}: ${Math.floor((o.memory * ROOM) / one).toLocaleString('en-US')} fit`);
  const source = o.source ?? new Checkpoint(), open = (prints: Uint8Array) => {
    if (prints.length !== total * 32) throw new Error(`the list of seat prints is ${prints.length} bytes, not ${total * 32}`);
    let n = 0;
    return new SeatShelf({ dir: o.dir, source, prints, root: model.weightsRoot, seats, shape, onSeat: (seat, from) => log(`seat ${seat}: ${from === 'disk' ? 'already here' : 'read and packed'}, matches the chain (${++n} of ${seats.length})`) });
  };
  const file = join(o.dir, 'prints');
  let shelf: SeatShelf | null = null;
  try { shelf = open(readFileSync(file)); } catch { /* not here yet, or not the list for this root: fetched below */ }
  if (!shelf) {
    const r = await fetch(o.printsUrl ?? PRINTS_URL, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`could not read the list of seat prints: the server said ${r.status}`);
    const prints = new Uint8Array(await r.arrayBuffer());
    shelf = open(prints);
    mkdirSync(o.dir, { recursive: true });
    writeFileSync(`${file}.part`, prints);
    renameSync(`${file}.part`, file);
  }
  return GlmRuntime.load({ name: model.name, root: model.weightsRoot, seats, fetch: shelf.seat, shape });
}
