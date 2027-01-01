// Home machines close their lids and fall asleep. This shows what the floor does then, word by word, on the small GlmMoeDsa
// model in test/fixtures (GLM-5.2's own architecture, 2 expert layers of 8, two experts called in each): the same GlmServer
// and pool that answer GLM-4.7-Flash on our machine, with real seats over HTTP on this computer.
//   npx tsx devtools/laptops.ts          both scenes
//   NO_COLOR=1 npx tsx devtools/laptops.ts
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Keypair, PublicKey } from '@solana/web3.js';
import type { Replica } from '../src/floor/pool.ts';
import { signer } from '../src/keys.ts';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import type { Words } from '../src/glm/chat.ts';
import type { FloorShape } from '../src/glm/floor.ts';
import { LiveGlm } from '../src/glm/live.ts';
import { packed } from '../src/glm/packed.ts';
import { packExpert, seatBytes } from '../src/glm/q4.ts';
import { GlmRuntime } from '../src/glm/runtime.ts';
import { GlmServer } from '../src/glm/server.ts';
import { keepSeat } from '../src/glm/shelf.ts';
import { SpareSeats } from '../src/glm/spare.ts';
import { leafHash, merkleTree } from '../src/model/merkle.ts';
import { Seat } from '../src/seat/server.ts';
import { serveFiles } from '../test/published.ts';

const at = (f: string) => readFileSync(new URL(`../test/fixtures/glm-tiny/${f}`, import.meta.url));
const shape = JSON.parse(at('expected.json').toString()).shape as FloorShape, inner = { hidden: shape.hidden, inter: shape.inter };
const MARKS = ['[gMASK]', '<sop>', '<|system|>', '<|user|>', '<|assistant|>', '<think>'];
const words: Words = { encode: (t) => [t === '</think>' ? 95 : 90 + MARKS.indexOf(t)], encodeText: (t) => [...t].map((c) => c.charCodeAt(0) % 90), stream: () => (i) => String.fromCharCode(33 + i) };
export const SEATS = (shape.layers - shape.dense) * shape.experts, ALL = Array.from({ length: SEATS }, (_, i) => i);
const ASK = { prompt: 'What is a quorum?', maxTokens: 9 };
/** How far a holder's laptop is, as a home connection would be. */
const AWAY = 20;

export type Word = { n: number; by: Record<string, number>; own: number; ms: number };
export type Run = { words: Word[]; print: string; ms: number; error?: string };

/** Which machine answered how many calls of a word; `own` is the floor's copies. */
export function tally(data: { by: Record<string, number[]>; own: number[] }): { by: Record<string, number>; own: number } {
  return { by: Object.fromEntries(Object.entries(data.by).map(([k, v]) => [k, v.length])), own: data.own.length };
}
export const printOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

type Plan = { label: string; seats: number[]; latencyMs?: number }[];
type World = { site: Awaited<ReturnType<typeof serveFiles>>; live: LiveGlm; blobs: Buffer[]; tree: ReturnType<typeof merkleTree>; dir: string; spare: SpareSeats };

export async function world(): Promise<World & { close: () => Promise<void> }> {
  const site = await serveFiles({ '/model.safetensors': at('model.safetensors'), '/model.safetensors.index.json': at('model.safetensors.index.json') });
  const from = new Checkpoint(site.base, 1);
  const blobs = await Promise.all(ALL.map(async (seat) => {
    const n = (m: string) => `model.layers.${shape.dense + Math.floor(seat / shape.experts)}.mlp.experts.${seat % shape.experts}.${m}_proj.weight`;
    return packExpert(await from.matrix(n('gate'), shape.inter, shape.hidden), await from.matrix(n('up'), shape.inter, shape.hidden), await from.matrix(n('down'), shape.hidden, shape.inter), inner);
  }));
  const prints = blobs.map((b, i) => leafHash(i, b)), tree = merkleTree(prints), dir = mkdtempSync(join(tmpdir(), 'quorum-laptops-'));
  blobs.forEach((b, i) => keepSeat(dir, i, b));
  const spare = new SpareSeats({ dir, prints: Buffer.concat(prints), root: tree.root, room: SEATS * seatBytes(inner), shape: inner });
  const live = await LiveGlm.open(from, { shape, mats: packed(from, { shape, dir: join(dir, 'floor') }) });
  return { site, live, blobs, tree, dir, spare, close: async () => { await spare.close(); site.close(); rmSync(dir, { recursive: true, force: true }); } };
}

/** Asks once with these machines holding seats. `shutAfter`: that machine is shut once this many words are out. */
export async function ask(w: World, plan: Plan, o: { copies?: boolean; shut?: string; shutAfter?: number; onWord?: (word: Word) => void; onShut?: () => void } = {}): Promise<Run> {
  const session = Keypair.generate(), tab = Keypair.generate().publicKey, replicas: Replica[] = [], seats = new Map<string, Seat>();
  const chain = { tab: async () => ({ payer: tab, sessionKey: session.publicKey, mint: PublicKey.default, id: 1n, deposit: 1_000_000_000_000n, paid: 0n, openedAt: 0n, closingAt: 0n }), rateBp: async () => 0, redeemed: async () => 0n };
  for (const m of plan) {
    const node = Keypair.generate().publicKey;
    const runtime = await GlmRuntime.load({ name: 'GLM-5.2', root: w.tree.root, seats: m.seats, fetch: async (i) => ({ bytes: w.blobs[i], proof: w.tree.proof(i) }), shape: inner });
    const seat = new Seat({ runtime, node, chain, pricePerMCalls: 2_000_000n, creditMicro: 1_000n, latencyMs: m.latencyMs ?? 0, store: join(w.dir, `${node}.json`) });
    replicas.push({ address: node, authority: node, endpoint: await seat.listen(), seats: new Set(m.seats), frontCount: 0, holdings: null, label: m.label, calls: 0n, paid: 0n });
    seats.set(m.label, seat);
  }
  const server = new GlmServer({ live: w.live, words, stops: [], pool: { tab, sign: signer(session.secretKey), pricePerMCalls: 2_000_000n, rateBp: 0, creditMicro: 1_000n, replicas, spare: o.copies === false ? undefined : w.spare.answer, crossCheck: 0, fetchExpert: async (i) => GlmRuntime.load({ name: 'GLM-5.2', root: w.tree.root, seats: [i], fetch: async (k) => ({ bytes: w.blobs[k], proof: w.tree.proof(k) }), shape: inner }) } });
  const url = await server.listen(), began = performance.now(), got: Word[] = [];
  let text = '', buf = '', last = began, error: string | undefined, shutting: Promise<unknown> | undefined;
  try {
    const res = await fetch(`${url}/v1/chat`, { method: 'POST', body: JSON.stringify(ASK) }), dec = new TextDecoder();
    for await (const part of res.body!) {
      buf += dec.decode(part as Uint8Array, { stream: true });
      let cut: number;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const [a, b] = buf.slice(0, cut).split('\n'); buf = buf.slice(cut + 2);
        const event = a.slice(7), data = JSON.parse(b.slice(6));
        if (event === 'word') {
          const now = performance.now(), word = { n: got.length + 1, ...tally(data), ms: now - last };
          last = now; text += data.text; got.push(word); o.onWord?.(word);
          if (o.shut && !shutting && got.length === o.shutAfter) { o.onShut?.(); shutting = seats.get(o.shut)!.close(); }
        } else if (event === 'back') text = data.text;
        else if (event === 'error') error = data.message ?? 'stopped';
      }
    }
    await shutting;
    for (let i = 0; i < 200 && (server.status().queue || server.status().answering); i++) await new Promise((ok) => setTimeout(ok, 5));
    await server.pool.settle().catch(() => {});
  } finally {
    await server.close();
    await Promise.all([...seats.values()].map((s) => s.close().catch(() => {})));
  }
  return { words: got, print: printOf(text), ms: performance.now() - began, error };
}

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number, s: string) => (tty ? `\x1b[38;5;${code}m${s}\x1b[0m` : s);
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s), bold = (s: string) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const COLOR: Record<string, number> = { north: 80, south: 215, east: 141, floor: 248 };
const sec = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

/** Calls one word makes, once the question is read: every expert layer calls this many seats. */
const PER_WORD = (shape.layers - shape.dense) * shape.called;
function row(word: Word): string {
  const all = Object.values(word.by).reduce((a, b) => a + b, 0) + word.own, scale = all > PER_WORD ? PER_WORD / all : 1;
  const share = (n: number) => Math.max(n ? 1 : 0, Math.round(n * scale));
  const cells = [...Object.entries(word.by).flatMap(([k, n]) => Array<string>(share(n)).fill(paint(COLOR[k] ?? 250, '\u2588\u2588'))), ...Array<string>(share(word.own)).fill(paint(COLOR.floor, '\u2593\u2593'))].slice(0, PER_WORD + 1);
  const note = all > PER_WORD ? dim(`  ${all} calls with the question`) : '';
  const who = [...Object.keys(word.by).map((k) => paint(COLOR[k] ?? 250, k)), ...(word.own ? [paint(COLOR.floor, "the floor's copy")] : [])].join(' + ');
  return `  word ${String(word.n).padStart(2)}   ${cells.join(' ').padEnd(tty ? 0 : 14)}   ${who}  ${dim(sec(word.ms))}${note}`;
}
const say = (s = '') => process.stdout.write(`${s}\n`);
const same = (a: Run, b: Run) => (a.print === b.print ? paint(114, 'same sentence') : paint(203, 'a different sentence'));
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, process.env.FAST ? 0 : ms));

async function main() {
  const err = console.error;
  console.error = (...a: unknown[]) => {
    const m = a.map(String).join(' ');
    if (/went quiet/.test(m)) say(dim(`           floor: ${m.split(' ')[0]} went quiet, others answer for it (${m.match(/no answer in \d+ ms/)?.[0] ?? 'it hung up'})`));
    else if (!/settling after a conversation/.test(m)) err(...a);
  };
  say(bold('  Laptops close. Laptops fall asleep. The sentence stays the same.'));
  say(dim(`  GLM-5.2's architecture on a tiny copy: ${SEATS} seats, ${shape.called} called a layer, ${ASK.maxTokens} words.`));
  say(dim('  The same server code that answers GLM-4.7-Flash on our machine now.'));
  const w = await world();
  try {
    const right = await ask(w, []);
    say(dim(`  Every seat on the floor's own copy: fingerprint ${right.print}`));
    say(); await pause(1200);

    say(`  ${bold('1. A lid closes mid-sentence.')}`);
    say(`     ${paint(COLOR.north, 'north')} and ${paint(COLOR.south, 'south')} each hold all ${SEATS} seats, ${AWAY} ms away.`);
    say(); await pause(800);
    const lid = await ask(w, [{ label: 'north', seats: ALL, latencyMs: AWAY }, { label: 'south', seats: ALL, latencyMs: AWAY }], {
      copies: false, shut: 'north', shutAfter: 3, onWord: (x) => say(row(x)), onShut: () => say(paint(COLOR.north, "           north's lid closes")),
    });
    say(`  ${same(lid, right)}, fingerprint ${lid.print}`);
    say(); await pause(1500);

    say(`  ${bold('2. A laptop falls asleep, the line still open.')}`);
    say(`     ${paint(COLOR.east, 'east')} holds every seat and stops answering. The floor waits`);
    say('     3 s plus 20 ms a result, once, then lets it rest a minute.');
    say(); await pause(800);
    const nap = await ask(w, [{ label: 'east', seats: ALL, latencyMs: 60_000 }], { onWord: (x) => say(row(x)) });
    const waited = Math.max(...nap.words.map((x) => x.ms));
    say(`  ${same(nap, right)}, fingerprint ${nap.print}`);
    say(`  one wait of ${sec(waited)}, ${sec(nap.ms)} for all ${ASK.maxTokens} words`);
  } finally {
    await w.close();
  }
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e); process.exit(1); });
