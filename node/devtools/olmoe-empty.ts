// What does the live demo's model lose when some of its seats have nobody in them? Reads one of our own short texts for each
// of twelve subjects with a share of the seats emptied at random, another draw for each text, and compares every next-word
// guess with the full room's. Two ways to cope: the gate picks the best experts still there ("next best"), or the calls to
// empty seats just go unanswered ("no answer").
//
// Reads real weights, so it runs on GitHub: gh workflow run olmoe-empty.yml
// Anywhere else it runs the plumbing with made-up weights and downloads nothing.
//
//   npx tsx devtools/olmoe-empty.ts out/empty.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Arena } from '../src/real/arena.ts';
import { emptySeats } from '../src/real/gone.ts';
import { forward, loadFloor, OLMOE, seatCount, Session, type ExpertCall, type MoeConfig } from '../src/real/moe.ts';
import { HubSource, type TensorSource } from '../src/real/source.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { byLayer, guesses, threads } from './by-layer.ts';

const out = process.argv[2] ?? 'out/empty.json', began = performance.now();
const say = (s: string) => console.log(`${((performance.now() - began) / 1000).toFixed(1).padStart(6)} s  ${s}`);
const ROOMS: { empty: number; cope: 'next best' | 'no answer' }[] = [
  ...[0, 0.05, 0.1, 0.25, 0.5, 0.75].map((empty) => ({ empty, cope: 'next best' as const })),
  ...[0.05, 0.1, 0.25].map((empty) => ({ empty, cope: 'no answer' as const })),
];

let c: MoeConfig = OLMOE, src: TensorSource = new HubSource(OLMOE.repo, OLMOE.revision);
if (process.env.GITHUB_ACTIONS !== 'true') {
  const r = await import('../test/random-moe.ts');
  c = r.C;
  src = new r.Random(c);
}
const topics = JSON.parse(readFileSync(new URL('../../docs/olmoe/topics-texts.json', import.meta.url), 'utf8')) as { topic: string; texts: string[] }[];
const tok = new Tokenizer(await src.readJson('tokenizer.json'));
const texts = topics.map((t) => ({ topic: t.topic, ids: [c.bos, ...tok.encodeText(t.texts[0])] })), words = texts.reduce((n, t) => n + t.ids.length - 1, 0);
say(`${c.name}: ${texts.length} texts, ${words} next words, ${ROOMS.length} rooms`);

const a = new Arena({ threads }), f = await loadFloor(a, src, c);
say(`floor loaded, ${threads} threads`);
const { call, close } = byLayer(c, src, texts.length * ROOMS.length, say);

/** An empty seat that is called anyway answers with nothing at all. */
const silent = (gone: Uint8Array, lost: { calls: number; of: number }): ExpertCall => async (layer, x, jobs) => {
  const got = await call(layer, x, jobs);
  lost.of += jobs.length;
  return got.map((y, i) => { if (!gone[jobs[i].seat]) return y; lost.calls++; return new Float32Array(y.length); });
};
const read = await Promise.all(ROOMS.flatMap((room) => texts.map(async (t, i) => {
  const gone = emptySeats(c, room.empty, `quorum-empty-${i}`), next = room.cope === 'next best', lost = { calls: 0, of: 0 };
  const r = await forward(a, f, new Session(c, next && room.empty ? gone : undefined), t.ids, next ? call : silent(gone, lost), true);
  if (next && r.routes.some((ls) => ls.some((l) => l.seats.some((s) => gone[s])))) throw new Error('an empty seat was called');
  return { ...guesses(r.after, t.ids), lost };
})));

const full = read.slice(0, texts.length).flatMap((r) => r.pick);
const rooms = ROOMS.map((room, k) => {
  const mine = read.slice(k * texts.length, (k + 1) * texts.length), loss = mine.flatMap((r) => r.loss), pick = mine.flatMap((r) => r.pick);
  const same = pick.filter((v, i) => v === full[i]).length, right = texts.flatMap((t) => t.ids.slice(1)).filter((id, i) => id === pick[i]).length;
  const lost = mine.reduce((n, r) => ({ calls: n.calls + r.lost.calls, of: n.of + r.lost.of }), { calls: 0, of: 0 });
  const by = mine.map((r, i) => ({ topic: texts[i].topic, words: r.loss.length, loss: r.loss.reduce((x, y) => x + y, 0) / r.loss.length, same: r.pick.filter((v, j) => v === read[i].pick[j]).length }));
  const is = { ...room, seats: Math.round(seatCount(c) * room.empty), loss: loss.reduce((x, y) => x + y, 0) / loss.length, same, right, words, ...(lost.of ? { unanswered: lost.calls / lost.of } : {}), by };
  say(`${String(Math.round(room.empty * 100)).padStart(3)}% empty, ${room.cope}: surprise ${is.loss.toFixed(3)} nats, same guess as the full room ${(100 * same / words).toFixed(1)}%, right ${(100 * right / words).toFixed(1)}%`);
  return is;
});
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ model: c.name, revision: c.revision, seats: seatCount(c), topK: c.topK, rooms }, null, 1)}\n`);
say(`wrote ${out}`);
await Promise.all([a.close(), close()]);
