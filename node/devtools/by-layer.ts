// Reads many texts at once through a model whose experts don't all fit in memory: every reader waits at each layer, the
// layer's experts are read in, everyone's calls are answered, and the next layer takes their place.
import { availableParallelism } from 'node:os';
import { Arena, quantMatrixBf16, type QBatch } from '../src/real/arena.ts';
import { expertTensors, runExpert, seatOf, subBatch, type Expert, type ExpertCall, type ExpertJob, type MoeConfig } from '../src/real/moe.ts';
import { pool, type TensorSource } from '../src/real/source.ts';

export const threads = Math.min(4, availableParallelism());

type Ask = { x: QBatch; jobs: ExpertJob[]; done: (y: Float32Array[]) => void; fail: (e: unknown) => void };

/** `readers`: how many `forward` calls will share these answers. Each of them has to use `call`, and none can stop early. */
export function byLayer(c: MoeConfig, src: TensorSource, readers: number, say: (s: string) => void): { call: ExpertCall; close: () => Promise<void> } {
  const names = (layer: number) => Array.from({ length: c.experts }, (_, e) => seatOf(c, layer, e));
  const fetchLayer = (layer: number) => pool(names(layer), 24, async (seat) => {
    const n = expertTensors(c, seat);
    return { seat, raw: await Promise.all([src.read(n.gate), src.read(n.up), src.read(n.down)]) };
  });
  const room = new Arena({ threads }), top = room as unknown as { top: number }, mark = top.top;
  let ahead = fetchLayer(0), waiting: Ask[] = [];

  async function together(layer: number, asks: Ask[]) {
    const raw = await ahead;
    if (layer + 1 < c.layers) (ahead = fetchLayer(layer + 1)).catch(() => {});
    top.top = mark;
    const experts: Expert[] = raw.map(({ seat, raw: [g, u, d] }) => ({
      seat, gate: quantMatrixBf16(room, g, c.inter, c.hidden), up: quantMatrixBf16(room, u, c.inter, c.hidden), down: quantMatrixBf16(room, d, c.hidden, c.inter),
    }));
    const from: number[] = [];
    let t = 0;
    for (const s of asks) { from.push(t); t += s.x.t; }
    const all: QBatch = { q: new Int16Array(t * c.hidden), scale: new Float64Array(t), t, n: c.hidden };
    asks.forEach((s, i) => { all.q.set(s.x.q, from[i] * c.hidden); all.scale.set(s.x.scale, from[i]); });
    const answers = asks.map((s) => new Array<Float32Array>(s.jobs.length)), by = new Map<number, { i: number; j: number; tok: number }[]>();
    asks.forEach((s, i) => s.jobs.forEach((job, j) => {
      const list = by.get(job.seat) ?? [];
      list.push({ i, j, tok: from[i] + job.tok });
      by.set(job.seat, list);
    }));
    for (const e of experts) {
      const list = by.get(e.seat) ?? [];
      for (let k = 0; k < list.length; k += 64) {
        const part = list.slice(k, k + 64), y = runExpert(room, c, e, subBatch(all, part.map((p) => p.tok)));
        part.forEach((p, m) => (answers[p.i][p.j] = y.slice(m * c.hidden, (m + 1) * c.hidden)));
      }
    }
    say(`layer ${layer + 1} of ${c.layers}: ${asks.reduce((n, s) => n + s.jobs.length, 0)} calls to ${by.size} seats`);
    // One reader at a time: after the last layer each of them holds a full word list for every token it read.
    for (const [i, s] of asks.entries()) { s.done(answers[i]); await new Promise((r) => setImmediate(r)); }
  }
  const call: ExpertCall = (layer, x, jobs) => new Promise((done, fail) => {
    waiting.push({ x, jobs, done, fail });
    if (waiting.length < readers) return;
    const asks = waiting;
    waiting = [];
    together(layer, asks).catch((e) => asks.forEach((s) => s.fail(e)));
  });
  return { call, close: () => room.close() };
}

/** How surprised the model was by each next token, in nats, and the token it would have picked itself. */
export function guesses(after: Float64Array[], ids: number[]): { loss: number[]; pick: number[] } {
  const loss: number[] = [], pick: number[] = [];
  after.slice(0, -1).forEach((l, k) => {
    let best = 0;
    for (let i = 1; i < l.length; i++) if (l[i] > l[best]) best = i;
    let sum = 0;
    for (const v of l) sum += Math.exp(v - l[best]);
    loss.push(Math.log(sum) - (l[ids[k + 1]] - l[best]));
    pick.push(best);
  });
  return { loss, pick };
}
