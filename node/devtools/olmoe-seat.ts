// Can a holder's terminal really open seats of the live demo's model? Takes the model's account from mainnet, reads a few
// seats from the model maker's own files the way `quorum seat` does, and asks them. Reads real weights, so it runs on
// GitHub: gh workflow run olmoe-seat.yml
//
//   npx tsx devtools/olmoe-seat.ts "0 53 1023"
import './github-only.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { totalmem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Connection } from '@solana/web3.js';
import { seatCount } from '../src/chain/program.ts';
import { ChainReader } from '../src/chain/reader.ts';
import { ACT_MAX } from '../src/real/arena.ts';
import { DEMO_MODEL } from '../src/seat/join.ts';
import { openSeats } from '../src/seat/open.ts';

const model = await new ChainReader(new Connection(process.env.QUORUM_RPC ?? 'https://api.mainnet-beta.solana.com', 'confirmed')).model(DEMO_MODEL);
const seats = (process.argv[2] ?? '0 53 1023').split(' ').map(Number), dir = mkdtempSync(join(tmpdir(), 'quorum-olmoe-'));
console.log(`${model.name}: ${seatCount(model)} seats, ${model.expertBytes.toLocaleString('en-US')} bytes each, root ${Buffer.from(model.weightsRoot).toString('hex').slice(0, 16)}`);
const open = async (what: string) => {
  const at = performance.now(), rt = await openSeats({ model, seats, dir, memory: totalmem(), log: (l) => console.log(`  ${l}`) });
  console.log(`${what}: ${((performance.now() - at) / 1000).toFixed(1)} s`);
  return rt;
};
await open('first start');
const rt = await open('second start');

// One vector, its scale and then whole numbers of 12 bits, put to every seat: what a floor sends.
const x = Buffer.alloc(rt.vector!);
x.writeDoubleLE(1 / ACT_MAX, 0);
for (let j = 8, r = 1; j < x.length; j += 2) x.writeInt16LE(((r = (r * 48271) % 2147483647) % (2 * ACT_MAX + 1)) - ACT_MAX, j);
const ask = () => Buffer.from(rt.answer(seats, x) ?? []);
const at = performance.now(), a = ask(), ms = performance.now() - at, b = ask();
if (!a.equals(b)) throw new Error('the same question got two answers');
if (!a.length || a.every((n) => n === 0)) throw new Error('an empty answer');
console.log(`answered ${seats.length} calls in ${ms.toFixed(1)} ms, ${a.length.toLocaleString('en-US')} bytes, the same twice`);
rmSync(dir, { recursive: true, force: true });
