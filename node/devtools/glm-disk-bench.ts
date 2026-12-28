// What a layer's eight GLM-5.2 seats cost on a machine with memory for some of the 19,200, when so many of the eight have to
// come off its disk. Made-up weights of the real size, so nothing is downloaded and the answers mean nothing; the work is the
// same work. Most of these files are still in the system's memory, so this is our own part of the time: what the disk itself
// takes comes on top (20.1 MB a seat).
//   npx tsx devtools/glm-disk-bench.ts [--threads 8] [--files 260] [--chairs 160] [--apart]
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { FloorThreads } from '../src/glm/floor-threads.ts';
import { GLM_FLOOR, expertOf } from '../src/glm/floor.ts';
import { SeatHall } from '../src/glm/hall.ts';
import { widest } from '../src/glm/packed.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { seatFile } from '../src/glm/shelf.ts';
import { SpareSeats } from '../src/glm/spare.ts';
import { randomInputs } from '../src/glm/trial.ts';
import { leafHash, merkleRoot } from '../src/model/merkle.ts';
import { buildNative } from '../src/native.ts';

const flag = (k: string, d: number) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? Number(process.argv[i + 1]) : d; };
const threads = flag('threads', availableParallelism()), files = flag('files', 260), chairs = flag('chairs', 160), apart = process.argv.includes('--apart'), shape = expertOf(GLM_FLOOR), n = shape.hidden * shape.inter;
const dir = join(tmpdir(), `glm-disk-bench-${process.pid}`); mkdirSync(dir, { recursive: true });
const mid = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
try {
  const [g, u, d] = randomInputs(3, n, 1), blob = packExpert(Float32Array.from(g), Float32Array.from(u), Float32Array.from(d), shape);
  const leaves = Array.from({ length: files }, (_, s) => { writeFileSync(seatFile(dir, s), blob); return leafHash(s, blob); });
  const spare = new SpareSeats({ dir, prints: Buffer.concat(leaves), root: merkleRoot(leaves), room: chairs * seatBytes(shape), threads, shape });
  const floor = await FloorThreads.open(threads, widest(GLM_FLOOR), chairs * seatBytes(shape), buildNative(dir, console.log)), hall = new SeatHall(floor, shape, { count: chairs, layers: 1, per: files, bring: spare.bring }), on = apart ? spare : hall;
  const [v] = randomInputs(1, shape.hidden, 7), x = Float64Array.from(v);
  if (!apart) await spare.fill(leaves.map((_, i) => i));
  // Who was asked lately is known here as well, so a round can ask for exactly so many that aren't in memory.
  const lately: number[] = []; const ask = (seats: number[]) => { for (const s of seats) { const i = lately.indexOf(s); if (i >= 0) lately.splice(i, 1); lately.push(s); } return on.answer(seats, x); };
  for (let s = 0; s < files; s += 8) await ask(Array.from({ length: 8 }, (_, k) => (s + k) % files));
  console.log(`${cpus()[0].model}, ${threads} threads, ${chairs} chairs for ${files} seats${apart ? ', seats apart' : ''}, load ${loadavg()[0].toFixed(0)}`);
  for (const missing of [0, 2, 4, 6, 8]) {
    const ms: number[] = [];
    for (let i = 0; i < 50; i++) {
      const recent = lately.slice(-Math.floor(chairs / 3)), old = lately.slice(0, files - chairs - 8), take = (l: number[], k: number, at: number) => Array.from({ length: k }, (_, j) => l[(at * 7 + j) % l.length]).filter((s, j, a) => a.indexOf(s) === j);
      const seats = [...take(old, missing, i), ...take(recent, 8 - missing, i)], was = on.served.read, t = performance.now();
      await ask(seats); if (on.served.read - was === missing && seats.length === 8) ms.push(performance.now() - t);
    }
    console.log(`${missing} of 8 off the disk: ${mid(ms).toFixed(1)} ms a layer (${ms.length} rounds), ${((75 * mid(ms)) / 1000).toFixed(2)} s for a word's 75`);
  }
  await hall.close(); await spare.close(); await floor.close();
} finally { rmSync(dir, { recursive: true, force: true }); }
