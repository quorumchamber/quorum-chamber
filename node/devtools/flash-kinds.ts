// Does GLM-4.7-Flash keep experts for one kind of question? Asks our live server eight short questions of each kind (code,
// poems, sums), one at a time, and writes down how often every one of its 2,944 seats was called for each kind: reading the
// question and writing the answer alike. Then counts the seats that mostly work for one kind.
//   npx tsx devtools/flash-kinds.ts ask proof/flash-kinds.json
//   npx tsx devtools/flash-kinds.ts read proof/flash-kinds.json.gz
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { GLM_URL } from '../src/asking.ts';

const SEATS = 2944, PER = 64, SHORT = ' Keep it short.';
export const KINDS: Record<string, string[]> = {
  code: [
    'Write a Python function that reverses a string.', 'What does a for loop do in JavaScript?', 'Fix this SQL: SELEC name FROM users',
    'Explain recursion with a small C example.', 'What is a hash map?', 'Write a bash one-liner that counts the lines in a file.',
    'What does git rebase do?', 'Write a regex that matches an email address.',
  ],
  poems: [
    'Write a haiku about snow.', 'Write a short poem about the sea.', 'Write a limerick about a cat.', 'Write four lines about autumn leaves.',
    'Write a poem about missing home.', 'Write a rhyme about the moon.', 'Write two lines about first love.', 'Write a short poem about rain on a window.',
  ],
  sums: [
    'What is 17 times 23?', 'What is 144 divided by 12?', 'What is 15% of 80?', 'Add 348 and 279.', 'What is the square root of 169?',
    'I have 7 apples and eat 3. How many are left?', 'What is 2 to the power of 10?', 'Solve for x: 3x + 5 = 20.',
  ],
};

type Kinds = Record<string, { hits: number[]; words: number; calls: number; asked: string[] }>;
type One = { kind: string; question: string; words: number; calls: number; seats: [number, number][] };

async function askOne(question: string) {
  const res = await fetch(`${GLM_URL}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'quorum-check' }, body: JSON.stringify({ messages: [{ role: 'user', content: question }] }) });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const hits = new Array<number>(SEATS).fill(0), dec = new TextDecoder();
  let rest = '', words = 0, calls = 0, ended = false;
  for await (const b of res.body as unknown as AsyncIterable<Uint8Array>) {
    rest += dec.decode(b, { stream: true });
    for (let cut = rest.indexOf('\n\n'); cut >= 0; cut = rest.indexOf('\n\n')) {
      const block = rest.slice(0, cut); rest = rest.slice(cut + 2);
      let name = '', data = '';
      for (const l of block.split('\n')) { if (l.startsWith('event:')) name = l.slice(6).trim(); else if (l.startsWith('data:')) data += l.slice(5).trim(); }
      if (!data) continue;
      const d = JSON.parse(data);
      if (name === 'word') { for (const c of d.calls ?? []) for (const s of c.seats as number[]) if (s >= 0 && s < SEATS) { hits[s]++; calls++; } if (!d.stop) words++; }
      if (name === 'error') throw new Error(d.message ?? 'stopped');
      if (name === 'done') ended = true;
    }
  }
  if (!ended) throw new Error('cut short');
  return { hits, words, calls };
}

/** For every seat, the share of its work each kind gave it, after evening out how much each kind asked in all. */
export function shares(kinds: Kinds) {
  const names = Object.keys(kinds), totals = names.map((k) => kinds[k].hits.reduce((a, b) => a + b, 0));
  return Array.from({ length: SEATS }, (_, s) => {
    const u = names.map((k, i) => (totals[i] ? kinds[k].hits[s] / totals[i] : 0)), sum = u.reduce((a, b) => a + b, 0);
    return { seat: s, calls: names.reduce((a, k) => a + kinds[k].hits[s], 0), by: Object.fromEntries(names.map((k, i) => [k, sum ? u[i] / sum : 0])) as Record<string, number> };
  });
}

/** Seats with enough calls to judge that do at least `most` of their work for one kind. */
export function specialists(kinds: Kinds, most = 0.75, least = 30) {
  const out: Record<string, { seat: number; layer: number; expert: number; share: number; calls: number }[]> = Object.fromEntries(Object.keys(kinds).map((k) => [k, []]));
  for (const x of shares(kinds)) {
    if (x.calls < least) continue;
    for (const [k, v] of Object.entries(x.by)) if (v >= most) out[k].push({ seat: x.seat, layer: Math.floor(x.seat / PER), expert: x.seat % PER, share: v, calls: x.calls });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => b.share - a.share || b.calls - a.calls);
  return out;
}

/** The same kinds rebuilt from single questions, so the questions can be dealt out again at random for a control. */
export function regroup(each: One[], kindOf: (i: number) => string): Kinds {
  const out: Kinds = {};
  each.forEach((o, i) => {
    const k = kindOf(i), g = (out[k] ??= { hits: new Array<number>(SEATS).fill(0), words: 0, calls: 0, asked: [] });
    for (const [s, c] of o.seats) g.hits[s] += c;
    g.words += o.words; g.calls += o.calls; g.asked.push(o.question);
  });
  return out;
}

const count = (k: Kinds) => Object.values(specialists(k)).reduce((a, v) => a + v.length, 0);

/** Specialists when the same questions are dealt into groups of the same sizes at random: what chance alone gives. */
export function chance(each: One[], rounds = 40, seed = 7) {
  let r = seed;
  const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648), labels = each.map((o) => o.kind), got: number[] = [];
  for (let t = 0; t < rounds; t++) {
    const l = [...labels];
    for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
    got.push(count(regroup(each, (i) => l[i])));
  }
  got.sort((a, b) => a - b);
  return { mean: got.reduce((a, b) => a + b, 0) / got.length, most: got[got.length - 1] };
}

function read(path: string) {
  const raw = readFileSync(path), file = JSON.parse((path.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8')) as { kinds: Kinds; each?: One[] };
  const kinds = file.kinds, sp = specialists(kinds), sh = shares(kinds), judged = sh.filter((x) => x.calls >= 30);
  const spread = judged.filter((x) => Math.max(...Object.values(x.by)) < 0.5).length, never = sh.filter((x) => x.calls === 0).length;
  for (const [k, v] of Object.entries(kinds)) console.log(`${k}: ${v.asked.length} questions, ${v.words} words, ${v.calls.toLocaleString('en-US')} calls`);
  console.log(`${judged.length} seats called 30+ times, ${spread} of them spread with no kind over half, ${never} never called`);
  for (const [k, v] of Object.entries(sp)) {
    const bands = [0, 0, 0]; for (const x of v) bands[Math.min(2, Math.floor((x.layer * 3) / 46))]++;
    console.log(`${k}: ${v.length} seats do 75%+ of their work for it (layers 0-15 / 16-30 / 31-45: ${bands.join(' / ')}); top ${v.slice(0, 3).map((x) => `L${x.layer} E${x.expert} ${(x.share * 100).toFixed(0)}% of ${x.calls}`).join(', ')}`);
  }
  if (file.each) { const c = chance(file.each); console.log(`all kinds: ${count(kinds)} specialists; questions dealt at random into the same group sizes: ${c.mean.toFixed(1)} on average, ${c.most} at most in 40 deals`); }
}

const [what, path] = process.argv.slice(2), main = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;
if (main && what === 'ask' && path) {
  const each: One[] = [];
  for (const [k, qs] of Object.entries(KINDS)) {
    for (const q of qs) {
      const got = await askOne(q + SHORT);
      each.push({ kind: k, question: q, words: got.words, calls: got.calls, seats: got.hits.flatMap((h, s) => (h ? [[s, h] as [number, number]] : [])) });
      console.log(`${k} · ${got.words} words · ${got.calls} calls · ${q}`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  const kinds = regroup(each, (i) => each[i].kind);
  writeFileSync(path, JSON.stringify({ model: 'GLM-4.7-Flash', asked: new Date().toISOString(), suffix: SHORT, kinds, each }));
  read(path);
} else if (main && what === 'read' && path) read(path);
else if (main) { console.error('usage: flash-kinds.ts ask|read <file.json>'); process.exit(2); }
