// Qwen3 30B answering a question on one small machine, every expert packed the way a holder packs it.
//
// All 6,144 experts are 29 GB and this machine has a few, so an expert is read out of the published files when a word
// first calls it, packed, kept on disk and let go from memory again (src/real/ondemand.ts). Slow, but the numbers are the
// ones 6,144 seats would give, so this is the first answer a chamber of them would say.
//   npx tsx devtools/qwen-word.ts "a question" out.json      (SHELF=dir ROOM=576 WORDS=60 MINUTES=14)
// It reads tens of gigabytes: .github/workflows/qwen-word.yml runs it on a rented machine, not on a laptop.
import { existsSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { keepSeat, seatFile } from '../src/glm/shelf.ts';
import { Arena } from '../src/real/arena.ts';
import { moeSeats } from '../src/real/holder.ts';
import { MODELS, chatIds, floorBytes, generate, loadFloor, seatCount, type GenStep } from '../src/real/moe.ts';
import { OnDemandExperts } from '../src/real/ondemand.ts';
import { FolderSource, HubSource } from '../src/real/source.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
if (!process.env.FOLDER) await import('./github-only.ts');

const [question, outFile] = process.argv.slice(2), env = (k: string, d: number) => Number(process.env[k] ?? d);
if (!question || !outFile) throw new Error('usage: qwen-word.ts "a question" out.json');
const c = MODELS[process.env.QUORUM_MODEL ?? 'qwen30'], dir = process.env.SHELF ?? 'shelf', began = performance.now(), secs = () => +((performance.now() - began) / 1000).toFixed(1);
const source = process.env.FOLDER ? new FolderSource(process.env.FOLDER) : new HubSource(c.repo, c.revision), make = moeSeats(source, c);
const tok = new Tokenizer(await source.readJson('tokenizer.json')), prompt = chatIds(tok, c, [{ role: 'user', content: question }]);

const a = new Arena();
a.reserve(floorBytes(c) + (1 << 20));
const f = await loadFloor(a, source, c, (what) => { if (!/layer/.test(what) || / (1|24|48) of/.test(what)) console.log(`${secs()} s: ${what}`); });
console.log(`${secs()} s: the floor is ready, ${prompt.length} tokens to read`);

const seen = new Set<number>(), made = { fromModel: 0, fromDisk: 0 };
const experts = new OnDemandExperts(c, env('ROOM', 12 * c.layers), async (seat) => {
  seen.add(seat);
  const file = seatFile(dir, seat, make.ending);
  if (existsSync(file)) { made.fromDisk++; return readFileSync(file); }
  const bytes = make.pack(await make.read(seat));
  made.fromModel++;
  const disk = existsSync(dir) ? statfsSync(dir) : null;
  if (!disk || disk.bavail * disk.bsize > 3e9) keepSeat(dir, seat, bytes, make.ending);
  return bytes;
});

class Enough extends Error {}
const words: { token: number; text: string; ms: number; seats: number[] }[] = [], limit = env('MINUTES', 14) * 60_000;
const step = (s: GenStep) => {
  if (s.prefill) return;
  words.push({ token: s.token, text: tok.decode([s.token]), ms: Math.round(s.ms), seats: s.routes.flatMap((r) => r.flatMap((x) => x.seats)) });
  console.log(`${secs()} s: ${JSON.stringify(words.at(-1)!.text)} (${made.fromModel} experts read, ${made.fromDisk} from disk)`);
  if (performance.now() - began > limit) throw new Enough();
};
const asked = experts.call;
experts.call = async (layer, x, jobs) => { const r = await asked(layer, x, jobs); if (!words.length && x.t > 1 && layer % 8 === 7) console.log(`${secs()} s: layer ${layer + 1} read, ${made.fromModel} experts so far`); return r; };
let whole: { tokens: number[]; fingerprint: string } | null = null;
try {
  whole = await generate(a, f, prompt, experts.call, { maxNew: env('WORDS', 60), temperature: 0, topP: 1, seed: 'first' }, step);
} catch (e) { if (!(e instanceof Enough)) throw e; }
const said = whole ? whole.tokens.filter((t) => !c.eos.includes(t)) : words.map((w) => w.token);
const out = { model: c.repo, revision: c.revision, question, answer: tok.decode(said), finished: !!whole && c.eos.includes(whole.tokens.at(-1)!), fingerprint: whole?.fingerprint ?? null, promptTokens: prompt.length, answerTokens: said.length,
  seats: seatCount(c), seatsCalled: seen.size, seatCalls: experts.calls, ...made, readGB: +((made.fromModel * 3 * c.inter * c.hidden * 2) / 1e9).toFixed(1), seconds: secs(), run: process.env.RUN ?? null, words };
writeFileSync(outFile, JSON.stringify(out));
console.log(JSON.stringify({ ...out, words: undefined }, null, 1));
