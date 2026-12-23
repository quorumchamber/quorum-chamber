// A seat: the experts this machine holds in memory, served over HTTP or an open line. The user's machine sends one normalised hidden
// vector and the seats it wants; the seat answers with their outputs. Weights never move and no text arrives here.
//
// It runs on credit: each tab may owe up to `creditMicro` beyond the best voucher it has sent. Past that the seat asks
// to be paid (402) before it answers again. A voucher is only worth what the tab can still pay, so a seat also stops
// (402) at the end of the tab's deposit. Vouchers are kept on disk, so a restart never loses money already earned.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PublicKey } from '@solana/web3.js';
import { decodeVoucher, encodeVoucher, verifyVoucher, type Voucher } from '../chain/voucher.ts';
import type { TabAccount } from '../chain/program.ts';
import { owedMicro } from '../pricing.ts';
import { acceptLines, type Headed, type Reply } from '../line.ts';
import { expertWeights, ffn, fromBytes, toBytes, type ExpertWeights, type ToyShape } from '../model/toy.ts';
import { unpackAsk, type Ask } from './ask.ts';

export interface SeatChain {
  tab(tab: PublicKey): Promise<TabAccount | null>;
  /** The holder rate the tab's payer earns, in basis points. */
  rateBp(payer: PublicKey): Promise<number>;
  /** What this tab has already paid `node` on chain, under this session key. */
  redeemed(tab: PublicKey, node: PublicKey, sessionKey: PublicKey): Promise<bigint>;
}

/** What a seat computes with. The server handles tabs, credit and tallies; the runtime turns a vector into answers. */
export interface Runtime {
  name: string;
  seats: number[];
  has(seat: number): boolean;
  /** One vector in, the asked seats' answers out, end to end in the order asked. Null when the vector is malformed. */
  answer(seats: number[], x: Uint8Array): Uint8Array | null;
  /** What a vector must look like, for the caller that sent a wrong one. */
  expects: string;
  /** Bytes of one vector. A runtime that says so can be asked about several in one request. */
  vector?: number;
}

/** The toy chamber: float64 vectors, weights made from a seed. */
export function toyRuntime(shape: ToyShape, seats: number[], lie = false): Runtime {
  const held = new Map<number, ExpertWeights>(seats.map((s) => [s, expertWeights(shape, s)]));
  return {
    name: shape.name, seats: [...held.keys()], has: (s) => held.has(s), expects: `${shape.hidden} float64 values`,
    answer(asked, bytes) {
      if (bytes.length !== shape.hidden * 8) return null;
      const x = fromBytes(bytes, shape.hidden)[0];
      const flat = new Float64Array(asked.length * shape.hidden);
      asked.forEach((s, i) => {
        const out = ffn(held.get(s)!, x, shape.hidden, shape.inter);
        if (lie) out[0] += 1e-3;
        flat.set(out, i * shape.hidden);
      });
      return toBytes(flat);
    },
  };
}

export type SeatOptions = {
  runtime: Runtime;
  node: PublicKey;
  chain: SeatChain;
  pricePerMCalls: bigint;
  creditMicro: bigint;
  store: string;
  host?: string;
  port?: number;
  /** RPC requests made for this seat so far, shown on /v1/seat so usage is a number, not a guess. */
  rpc?: () => { calls: number; refused: number };
  /** Rehearsal only: hold each answer this long, to stand in for distance on the internet. */
  latencyMs?: number;
};

/** What one tab owes this seat. A tab address can be reopened under a new session key; that is a new ledger. */
export type TabLedger = { sessionKey: PublicKey; calls: bigint; best: Voucher | null; rateBp: number };
type SavedLedger = { sessionKey?: string; calls: string; best: string | null; rateBp: number };

const MAX_BODY = 256 * 1024;

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let n = 0;
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (n > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

const json = (body: unknown) => Buffer.from(JSON.stringify(body));

type Tally = { calls: string; owed: string; paid: string };
const said = (status: number, body: unknown): Reply => ({ status, body: json(body) });
const FAILED = { error: 'the seat failed on this call' };

export class Seat {
  readonly ledgers = new Map<string, TabLedger>();
  private server: Server | null = null;
  private lines: ReturnType<typeof acceptLines> | null = null;
  served = 0;

  constructor(readonly o: SeatOptions) {
    this.load();
  }

  private load() {
    try {
      const saved = JSON.parse(readFileSync(this.o.store, 'utf8')) as Record<string, SavedLedger>;
      for (const [tab, l] of Object.entries(saved)) {
        const sessionKey = l.sessionKey ? new PublicKey(l.sessionKey) : PublicKey.default;
        this.ledgers.set(tab, { sessionKey, calls: BigInt(l.calls), best: l.best ? decodeVoucher(l.best) : null, rateBp: l.rateBp });
      }
    } catch {
      /* first start */
    }
  }

  private save() {
    const out: Record<string, SavedLedger> = {};
    for (const [tab, l] of this.ledgers) out[tab] = { sessionKey: l.sessionKey.toBase58(), calls: l.calls.toString(), best: l.best ? encodeVoucher(l.best) : null, rateBp: l.rateBp };
    mkdirSync(dirname(this.o.store), { recursive: true });
    const tmp = `${this.o.store}.tmp`;
    writeFileSync(tmp, JSON.stringify(out));
    renameSync(tmp, this.o.store);
  }

  /** Drops a tab that is over and settled. */
  forget(tabKey: string) {
    if (this.ledgers.delete(tabKey)) this.save();
  }

  owed(l: TabLedger) {
    return owedMicro(l.calls, this.o.pricePerMCalls, l.rateBp);
  }

  private async ledger(tabKey: string): Promise<{ tab: TabAccount; l: TabLedger } | { error: string; status?: number }> {
    let tab: PublicKey;
    try {
      tab = new PublicKey(tabKey);
    } catch {
      return { error: 'bad tab address' };
    }
    let t: TabAccount | null;
    try {
      t = await this.o.chain.tab(tab);
    } catch {
      return { error: 'the seat could not read that tab from chain right now; try again shortly', status: 503 };
    }
    if (!t) return { error: 'no open tab at that address' };
    if (t.closingAt !== 0n) return { error: 'that tab is closing' };
    let l = this.ledgers.get(tabKey);
    if (!l || !l.sessionKey.equals(t.sessionKey)) {
      let rateBp: number;
      try {
        rateBp = await this.o.chain.rateBp(t.payer);
      } catch {
        return { error: 'the seat could not read the payer from chain right now; try again shortly', status: 503 };
      }
      // Several first calls can be waiting on the chain together, and all of them count in one ledger.
      const now = this.ledgers.get(tabKey);
      l = now?.sessionKey.equals(t.sessionKey) ? now : { sessionKey: t.sessionKey, calls: 0n, best: null, rateBp };
      this.ledgers.set(tabKey, l);
    }
    return { tab: t, l };
  }

  /** Takes a voucher if it is signed by the tab's session key, names this seat, and raises the total. */
  private accept(tabKey: string, t: TabAccount, l: TabLedger, header: string | undefined): string | null {
    if (!header) return null;
    let v: Voucher;
    try {
      v = decodeVoucher(header);
    } catch (e) {
      return (e as Error).message;
    }
    if (!verifyVoucher(t.sessionKey, new PublicKey(tabKey), this.o.node, v)) return 'voucher signature does not match this tab and seat';
    if (!l.best || v.cumulative > l.best.cumulative) {
      l.best = v;
      this.save();
    }
    return null;
  }

  /** The tab a floor named and what it owes, once any voucher it sent is taken. */
  private async open(tabKey: string, voucher: string | undefined): Promise<{ tab: TabAccount; l: TabLedger; tally: () => Tally } | Reply> {
    const found = await this.ledger(tabKey);
    if ('error' in found) return said(found.status ?? 402, { error: found.error });
    const { tab, l } = found, bad = this.accept(tabKey, tab, l, voucher);
    if (bad) return said(400, { error: bad });
    return { tab, l, tally: () => ({ calls: l.calls.toString(), owed: this.owed(l).toString(), paid: (l.best?.cumulative ?? 0n).toString() }) };
  }

  /**
   * One call, however it came. Two ways to ask: JSON with the vector in base64, or the vector's own bytes with the seats in a
   * list beside them. The second can carry several vectors end to end, and the list then names each one's seats: 5,9;5,12;7
   */
  async answer(tabKey: string, voucher: string | undefined, ask: () => Promise<Ask> | Ask): Promise<Reply | (Reply & { raw: boolean; tally: Tally })> {
    const opened = await this.open(tabKey, voucher);
    if ('status' in opened) return opened;
    const { tab, l, tally } = opened;
    let groups: number[][], x: Uint8Array, raw = true;
    try {
      const { seats, body } = await ask();
      raw = seats !== undefined;
      if (body.length > MAX_BODY) throw new Error('body too large');
      if (seats !== undefined) {
        groups = seats.split(';').map((g) => g.split(',').filter(Boolean).map(Number));
        x = body;
      } else {
        const j = JSON.parse(Buffer.from(body).toString('utf8')) as { seats?: unknown; x?: unknown };
        groups = [Array.isArray(j.seats) ? (j.seats as number[]) : []];
        x = Buffer.from(String(j.x ?? ''), 'base64');
      }
    } catch {
      return said(400, { error: raw ? 'the vector did not arrive whole' : 'body must be JSON: {seats, x}' });
    }
    const { runtime } = this.o, seats = groups.flat(), missing = seats.filter((s) => !runtime.has(s));
    if (groups.some((g) => g.length === 0) || missing.length > 0) return said(409, { error: 'not seated here', missing });
    if (groups.length > 1 && runtime.vector === undefined) return said(400, { error: 'one vector a request, please' });
    const one = groups.length > 1 ? runtime.vector! : x.length;
    if (x.length !== one * groups.length) return said(400, { error: `${groups.length} vectors must be ${one * groups.length} bytes, not ${x.length}` });

    const n = BigInt(seats.length), after = () => this.owed({ ...l, calls: l.calls + n }), paid = () => l.best?.cumulative ?? 0n;
    if (after() - paid() > this.o.creditMicro) return said(402, { error: 'pay', ...tally() });

    // Vouchers past the deposit are never paid. The slip is only read once the total outgrows what is left in the tab.
    const left = tab.deposit - tab.paid;
    if (after() > left) {
      let redeemed: bigint;
      try {
        redeemed = await this.o.chain.redeemed(new PublicKey(tabKey), this.o.node, tab.sessionKey);
      } catch {
        return said(503, { error: 'the seat could not read what that tab has paid right now; try again shortly' });
      }
      if (after() - redeemed > left) return said(402, { error: "the tab's deposit is used up: open another tab", ...tally() });
    }

    const parts = groups.map((g, i) => runtime.answer(g, x.subarray(i * one, (i + 1) * one)));
    if (parts.some((p) => !p)) return said(400, { error: `x must be ${runtime.expects}` });
    const out = parts.length === 1 ? parts[0]! : Buffer.concat(parts as Uint8Array[]);
    l.calls += n;
    this.served += seats.length;
    const now = tally(), bytes = Buffer.from(out.buffer, out.byteOffset, out.byteLength);
    if (this.o.latencyMs) await new Promise((r) => setTimeout(r, this.o.latencyMs));
    return { status: 200, raw, tally: now, body: raw ? bytes : json({ out: bytes.toString('base64'), ...now }) };
  }

  /** One request, whether the seat's own server heard it or a relay handed it over. */
  async hear(method: string, path: string, headers: IncomingMessage['headers'], body: () => Promise<Buffer> | Buffer): Promise<Headed> {
    const typed = ({ status, body }: Reply): Headed => ({ status, headers: { 'content-type': 'application/json' }, body });
    try {
      return await this.route(method, path, headers, body, typed);
    } catch {
      return typed(said(500, FAILED));
    }
  }

  private async route(method: string, path: string, headers: IncomingMessage['headers'], body: () => Promise<Buffer> | Buffer, typed: (r: Reply) => Headed): Promise<Headed> {
    const { pathname } = new URL(path, 'http://seat');
    if (method === 'GET' && pathname === '/v1/seat') {
      return typed(said(200, { node: this.o.node.toBase58(), model: this.o.runtime.name, seats: this.o.runtime.seats, pricePerMCalls: this.o.pricePerMCalls.toString(), creditMicro: this.o.creditMicro.toString(), rpc: this.o.rpc?.() ?? null }));
    }
    if (method !== 'POST' || (pathname !== '/v1/call' && pathname !== '/v1/pay')) return typed(said(404, { error: 'not found' }));

    const tabKey = String(headers['x-quorum-tab'] ?? ''), voucher = headers['x-quorum-voucher'] as string | undefined;
    if (pathname === '/v1/pay') {
      const opened = await this.open(tabKey, voucher);
      // The payer's own last voucher goes back to it: a floor that lost its notes goes on from what it signed.
      return typed('status' in opened ? opened : said(200, { ...opened.tally(), voucher: opened.l.best ? encodeVoucher(opened.l.best) : null }));
    }
    const seats = headers['content-type'] === 'application/octet-stream' ? String(headers['x-quorum-seats'] ?? '') : undefined;
    const a = await this.answer(tabKey, voucher, async () => ({ seats, body: await body() }));
    if (!('raw' in a) || !a.raw) return typed(a);
    return { status: 200, headers: { 'content-type': 'application/octet-stream', 'x-quorum-calls': a.tally.calls, 'x-quorum-owed': a.tally.owed, 'x-quorum-paid': a.tally.paid }, body: a.body };
  }

  listen(): Promise<string> {
    const host = this.o.host ?? '127.0.0.1';
    this.server = createServer(async (req, res) => {
      const r = await this.hear(req.method ?? 'GET', req.url ?? '/', req.headers, () => readBody(req));
      res.writeHead(r.status, { ...r.headers, 'content-length': r.body.length });
      res.end(r.body);
    });
    this.server.keepAliveTimeout = 30_000;
    this.lines = acceptLines(this.server, (tab, voucher, b) => this.answer(tab, voucher, () => unpackAsk(b)).catch(() => said(500, FAILED)));
    return new Promise((resolve) => {
      this.server!.listen(this.o.port ?? 0, host, () => {
        const a = this.server!.address();
        resolve(`http://${host}:${typeof a === 'object' && a ? a.port : this.o.port}`);
      });
    });
  }

  close(): Promise<void> {
    this.lines?.close();
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
