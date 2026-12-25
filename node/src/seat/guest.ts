// Sitting in the live demo from a terminal, with nothing: no wallet, no tokens, no signature. While somebody is here the
// demo reads a book out loud. This machine holds a seat or a few, is sent their calls and answers with the fingerprint of
// what it worked out, which has to be the one the demo's own machines came to (src/real/guests.ts is the other end).
import { createHash } from 'node:crypto';
import type { Runtime } from './server.ts';

export const FLOOR_URL = process.env.QUORUM_FLOOR ?? 'https://quorum-floor.onrender.com';
/** The same floor for apps, in OpenAI's format. */
export const API_URL = process.env.QUORUM_FLOOR ? `${process.env.QUORUM_FLOOR}/v1` : 'https://quorumchamber.com/v1';

/** The number of a call, its token's place in `words`, the vector in base64, and the seat. */
type Call = [k: number, at: number, x: string, seat: number];
export type Hello = { id: string; seat: number; seats: number[]; title: string; now: number; from: number; words: string[] };
type Part = { from: number; words: string[]; calls: Call[]; now: number };
/** A token of the book, and which of our seats it called. */
export type Heard = { text: string; seat: number | null };
export type Tally = { answered: number; same: number; now: number };

export type GuestOptions = {
  floor?: string;
  /** Seats to ask for by number, or how many. */
  seats?: number[];
  count?: number;
  /** Makes the seats ready: reads their weights and checks them. */
  open: (seats: number[]) => Promise<Runtime>;
  onSeat?: (d: Hello) => void;
  /** The seats are ready and start answering. */
  onReady?: () => void;
  /** Words of the book, after our part of them is worked out. */
  onWords?: (words: Heard[], t: Tally) => void;
  /** A person asked the demo something, so the book waits. */
  onWait?: () => void;
  /** Not connected: trying again in `ms`. */
  onAway?: (why: string, ms: number) => void;
  signal: AbortSignal;
  restMs?: number;
};

const printOf = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const nap = (ms: number, signal: AbortSignal) => new Promise<void>((done) => {
  const t = setTimeout(end, ms);
  function end() { clearTimeout(t); signal.removeEventListener('abort', end); done(); }
  signal.addEventListener('abort', end);
});

/** The floor said something that trying again won't change. */
export class NoSeat extends Error {}

async function* events(res: Response): AsyncGenerator<{ name: string; data: unknown }> {
  let buf = '';
  for await (const piece of res.body!.pipeThrough(new TextDecoderStream())) {
    buf += piece;
    for (let cut = buf.indexOf('\n\n'); cut >= 0; cut = buf.indexOf('\n\n')) {
      const m = /^event: (\w+)\ndata: (.*)$/s.exec(buf.slice(0, cut));
      buf = buf.slice(cut + 2);
      if (m) yield { name: m[1], data: JSON.parse(m[2]) };
    }
  }
}

/** Sits until `signal` says otherwise, and comes back to the same seats when the line breaks. Returns what was answered. */
export async function sitIn(o: GuestOptions): Promise<Tally> {
  const floor = (o.floor ?? FLOOR_URL).replace(/\/$/, ''), t: Tally = { answered: 0, same: 0, now: 0 }, rest = o.restMs ?? 2_000;
  let runtime: Runtime | null = null, wish = o.seats, wait = rest;
  while (!o.signal.aborted) {
    let why = 'the demo went quiet';
    try {
      const res = await fetch(`${floor}/v1/sit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...(wish?.length ? { seats: wish } : { count: o.count ?? 1 }), computer: true }), signal: o.signal });
      if (!res.ok) {
        const said = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `the demo answered ${res.status}`;
        if (res.status === 400) throw new NoSeat(said);
        throw new Error(said);
      }
      let hello: Hello | null = null, before = { answered: t.answered, same: t.same }, line = Promise.resolve(), failed: Error | null = null;
      const due: Part[] = [];
      // One part after another, so words come out in order and a slow machine never answers two at once.
      const work = async () => {
        const part = due.shift();
        if (!part || !hello || !runtime) return;
        const seat = new Array<number | null>(part.words.length).fill(null), got: [number, string][] = [];
        for (const [k, at, x, s] of part.calls) {
          const y = runtime.answer([s ?? hello.seat], Buffer.from(x, 'base64'));
          if (!y) continue;
          got.push([k, printOf(y)]);
          seat[at] ??= s ?? hello.seat;
        }
        for (let i = 0; i < got.length; i += 64) {
          const r = await fetch(`${floor}/v1/sat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: hello.id, got: got.slice(i, i + 64) }), signal: o.signal });
          if (!r.ok) throw new Error('the demo lost track of this seat');
          const so = (await r.json()) as { answered: number; same: number };
          t.answered = before.answered + so.answered;
          t.same = before.same + so.same;
        }
        t.now = part.now;
        o.onWords?.(part.words.map((text, i) => ({ text, seat: seat[i] })), t);
      };
      for await (const { name, data } of events(res)) {
        if (failed) throw failed;
        if (name === 'seat') {
          hello = data as Hello;
          hello.seats ??= [hello.seat];
          wish = hello.seats;
          t.now = hello.now;
          wait = rest;
          o.onSeat?.(hello);
          if (!runtime) line = line.then(async () => { runtime = await o.open(hello!.seats); o.onReady?.(); });
        }
        if (name === 'wait') o.onWait?.();
        if (name === 'read') { due.push(data as Part); line = line.then(work); }
        line = line.catch((e: Error) => { failed = e; });
      }
      await line;
      if (failed) throw failed;
    } catch (e) {
      if (o.signal.aborted) break;
      if (e instanceof NoSeat) throw e;
      // Without its weights a machine has nothing to come back with.
      if (!runtime && wish !== o.seats) throw e;
      why = (e as Error).name === 'TypeError' ? 'the demo can’t be reached' : (e as Error).message;
    }
    if (o.signal.aborted) break;
    o.onAway?.(why, wait);
    await nap(wait, o.signal);
    wait = Math.min(wait * 2, 60_000);
  }
  return t;
}
