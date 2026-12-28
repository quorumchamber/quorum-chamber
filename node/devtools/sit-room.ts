// The live demo's guest chairs without the demo: two seats of the real size with made-up weights, the book, and the three
// answers the page at /sit/ needs. The checks of that page in a browser and on a phone sit down here.
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { merkleTree } from '../src/model/merkle.ts';
import { Arena, quantBatch } from '../src/real/arena.ts';
import { Guests } from '../src/real/guests.ts';
import { seatAt } from '../../web/src/lib/moeAt.ts';
import { LocalExperts, OLMOE as C, expertLeaf, seatCount } from '../src/real/moe.ts';
import { Noise, published } from './noise.ts';

/** The root on Solana, of the published weights. A page that is tested here is given the root of the made-up ones instead. */
export const REAL_ROOT = '15d884bc77f7db4b227319a0b7019b80dfd88d328b95ebb771d4532dc8bb0842';
const open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

export async function room(seats: number[]) {
  const source = new Noise(), arena = new Arena(), own = new LocalExperts(arena, C), total = seatCount(C);
  await own.load(source, seats);
  const leaves = Array.from({ length: total }, (_, s) => (seats.includes(s) ? expertLeaf(arena, own.held.get(s)!) : Buffer.alloc(32, s % 251))), root = Buffer.from(merkleTree(leaves).root).toString('hex'), files = await published(source, seats);
  // Words cut the way a tokenizer cuts them: most whole, the long ones in two.
  const reads = JSON.parse(readFileSync(new URL('../src/real/book.json', import.meta.url), 'utf8')) as { id: string; title: string };
  const text = readFileSync(new URL(`../src/real/${reads.id}.txt`, import.meta.url), 'utf8').slice(0, process.env.WHOLE ? undefined : 12_000), pieces = [...text.matchAll(/\n+|[^\S\n]*[^\s]+/g)].flatMap(([w]) => (w.trim().length > 7 ? [w.slice(0, 5), w.slice(5)] : [w]));
  /** `busy`: a person is being answered. `wrong`: our own answers are off by a bit. `read`: tokens read so far. */
  const now = { busy: false, wrong: false, read: 0 };
  const guests = new Guests({
    title: reads.title, tokens: pieces.map((_, i) => i), say: () => (t) => pieces[t], busy: () => now.busy, seats: total,
    read: async (tokens, _first, note) => {
      const x = quantBatch(tokens.map((t) => Float64Array.from({ length: C.hidden }, (_, i) => Math.sin((i + 1) * (t + 1)))), C.hidden), jobs = seats.flatMap((seat) => tokens.flatMap((t, tok) => ((t * 7 + seat) % 5 < 2 ? [{ seat, tok }] : [])));
      const outs = own.answer(x, jobs);
      if (now.wrong) outs[0][0] += 1;
      note(x, jobs, outs);
      now.read += tokens.length;
    },
  });
  await guests.warm(40);
  now.read = 0;
  const body = async (req: IncomingMessage) => { let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}'); };
  /** Answers as the floor does. Anything it doesn't know is an empty object. */
  const floor = async (req: IncomingMessage, res: ServerResponse, path = req.url!) => {
    if (req.method === 'OPTIONS') return void res.writeHead(204, open).end();
    if (path === '/v1/sit') {
      const { seat, seats: wanted = seat == null ? [] : [seat], count, computer, look, by, test } = await body(req);
      res.writeHead(200, { ...open, 'content-type': 'text/event-stream' });
      const leave = guests.join({ event: (name: string, d: unknown) => void res.write(`event: ${name}\ndata: ${JSON.stringify(d)}\n\n`), end: () => void res.end() } as never, { seats: wanted, count, by, computer, look, test });
      return void res.on('close', leave);
    }
    if (path === '/v1/sat') { const { id, got } = await body(req), r = guests.take(id, got); return void res.writeHead(r ? 200 : 404, { ...open, 'content-type': 'application/json' }).end(JSON.stringify(r ?? { error: 'gone' })); }
    if (path === '/v1/book') return void res.writeHead(200, { ...open, 'content-type': 'application/octet-stream' }).end(guests.mural.bytes());
    res.writeHead(path === '/v1/status' ? 503 : 200, { ...open, 'content-type': 'application/json' }).end('{}');
  };
  /** A piece of the published file, as a range request has it. */
  const piece = (range: string | undefined) => {
    const m = /bytes=(\d+)-(\d+)/.exec(range ?? ''), a = Number(m?.[1] ?? 0), i = m ? seats.findIndex((s) => seatAt(s)?.from === a && seatAt(s)?.to === Number(m[2])) : -1;
    // A whole seat, asked for where the real files have it: down, gate, up.
    if (i >= 0) { const n = C.hidden * C.inter * 2, own = files.file.length - (seats.length - i) * 3 * n, part = (k: number) => files.file.subarray(own + k * n, own + (k + 1) * n); return { bytes: Buffer.concat([part(2), part(0), part(1)]), range: `bytes ${a}-${m![2]}/5000000000` }; }
    const b = Math.min(Number(m?.[2] ?? files.file.length - 1), files.file.length - 1); return { bytes: files.file.subarray(a, b + 1), range: `bytes ${a}-${b}/${files.file.length}` }; };
  return { prints: Buffer.concat(leaves), root, index: files.index, piece, guests, now, floor, own };
}

type Made = { prints: Buffer; root: string; index: string | Buffer; piece: (range: string | undefined) => { bytes: Uint8Array; range: string } };
/** Gives a page of Playwright's the made-up weights: their fingerprints, their root in place of the one on Solana, and Hugging Face's name answered from here. */
export async function madeUp(p: any, { prints, root, index, piece }: Made) {
  await p.route('**/olmoe.prints', (r: any) => r.fulfill({ status: 200, body: prints }));
  // The root on Solana is of the published weights. These are made up, so the page is given theirs.
  await p.route('**/_next/static/**', async (r: any) => { const got = await r.fetch(), js = await got.text(); return js.includes(REAL_ROOT) ? r.fulfill({ response: got, body: js.replaceAll(REAL_ROOT, root) }) : r.fulfill({ response: got }); });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'access-control-expose-headers': 'content-range, content-length' };
  await p.route('https://huggingface.co/**', async (r: any) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (r.request().url().endsWith('.json')) return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: index });
    await new Promise((go) => setTimeout(go, 150));
    const got = piece(r.request().headers().range);
    await r.fulfill({ status: 206, headers: { ...cors, 'content-range': got.range }, body: got.bytes });
  });
}
