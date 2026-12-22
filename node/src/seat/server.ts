// A seat: the experts this machine holds in memory, served over HTTP. The user's machine sends one normalised hidden
// vector and the seats it wants; the seat answers with their outputs. Weights never move and no text arrives here.
//
// It runs on credit: each tab may owe up to `creditMicro` beyond the best voucher it has sent. Past that the seat asks
// to be paid (402) before it answers again. A voucher is only worth what the tab can still pay, so a seat also stops
// (402) at the end of the tab's deposit. Vouchers are kept on disk, so a restart never loses money already earned.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PublicKey } from '@solana/web3.js';
import { decodeVoucher, encodeVoucher, verifyVoucher, type Voucher } from '../chain/voucher.ts';
import type { TabAccount } from '../chain/program.ts';
import { owedMicro } from '../pricing.ts';
import { expertWeights, ffn, fromBytes, toBytes, type ExpertWeights, type ToyShape } from '../model/toy.ts';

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
      const x = fromBytes(bytes, shape.hidden)[0];
      if (!x) return null;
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

function send(res: ServerResponse, status: number, body: unknown) {
  const b = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': b.length });
  res.end(b);
}

export class Seat {
  readonly ledgers = new Map<string, TabLedger>();
  private server: Server | null = null;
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
      l = { sessionKey: t.sessionKey, calls: 0n, best: null, rateBp };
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

  async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://seat');
    if (req.method === 'GET' && url.pathname === '/v1/seat') {
      return send(res, 200, { node: this.o.node.toBase58(), model: this.o.runtime.name, seats: this.o.runtime.seats, pricePerMCalls: this.o.pricePerMCalls.toString(), creditMicro: this.o.creditMicro.toString(), rpc: this.o.rpc?.() ?? null });
    }
    if (req.method !== 'POST' || (url.pathname !== '/v1/call' && url.pathname !== '/v1/pay')) return send(res, 404, { error: 'not found' });

    const tabKey = String(req.headers['x-quorum-tab'] ?? '');
    const found = await this.ledger(tabKey);
    if ('error' in found) return send(res, found.status ?? 402, { error: found.error });
    const { tab, l } = found;
    const bad = this.accept(tabKey, tab, l, req.headers['x-quorum-voucher'] as string | undefined);
    if (bad) return send(res, 400, { error: bad });
    const paid = l.best?.cumulative ?? 0n;
    if (url.pathname === '/v1/pay') return send(res, 200, { calls: l.calls.toString(), owed: this.owed(l).toString(), paid: paid.toString() });

    // Two ways to ask: JSON with the vector in base64, or the vector's own bytes with the seats in a header. The second can
    // carry several vectors end to end, and the header then names each one's seats: 5,9;5,12;7
    const raw = req.headers['content-type'] === 'application/octet-stream';
    let groups: number[][], x: Uint8Array;
    try {
      const body = await readBody(req);
      if (raw) {
        groups = String(req.headers['x-quorum-seats'] ?? '').split(';').map((g) => g.split(',').filter(Boolean).map(Number));
        x = body;
      } else {
        const j = JSON.parse(body.toString('utf8')) as { seats?: unknown; x?: unknown };
        groups = [Array.isArray(j.seats) ? (j.seats as number[]) : []];
        x = Buffer.from(String(j.x ?? ''), 'base64');
      }
    } catch {
      return send(res, 400, { error: raw ? 'the vector did not arrive whole' : 'body must be JSON: {seats, x}' });
    }
    const { runtime } = this.o, seats = groups.flat(), missing = seats.filter((s) => !runtime.has(s));
    if (groups.some((g) => g.length === 0) || missing.length > 0) return send(res, 409, { error: 'not seated here', missing });
    if (groups.length > 1 && runtime.vector === undefined) return send(res, 400, { error: 'one vector a request, please' });
    const one = groups.length > 1 ? runtime.vector! : x.length;
    if (x.length !== one * groups.length) return send(res, 400, { error: `${groups.length} vectors must be ${one * groups.length} bytes, not ${x.length}` });

    const after = { ...l, calls: l.calls + BigInt(seats.length) };
    if (this.owed(after) - paid > this.o.creditMicro) {
      return send(res, 402, { error: 'pay', calls: l.calls.toString(), owed: this.owed(l).toString(), paid: paid.toString() });
    }

    // Vouchers past the deposit are never paid. The slip is only read once the total outgrows what is left in the tab.
    const left = tab.deposit - tab.paid;
    if (this.owed(after) > left) {
      let redeemed: bigint;
      try {
        redeemed = await this.o.chain.redeemed(new PublicKey(tabKey), this.o.node, tab.sessionKey);
      } catch {
        return send(res, 503, { error: 'the seat could not read what that tab has paid right now; try again shortly' });
      }
      if (this.owed(after) - redeemed > left) return send(res, 402, { error: "the tab's deposit is used up: open another tab", calls: l.calls.toString(), owed: this.owed(l).toString(), paid: paid.toString() });
    }

    const parts = groups.map((g, i) => runtime.answer(g, x.subarray(i * one, (i + 1) * one)));
    if (parts.some((p) => !p)) return send(res, 400, { error: `x must be ${runtime.expects}` });
    const out = parts.length === 1 ? parts[0]! : Buffer.concat(parts as Uint8Array[]);
    l.calls = after.calls;
    this.served += seats.length;
    if (this.o.latencyMs) await new Promise((r) => setTimeout(r, this.o.latencyMs));
    const tally = { calls: l.calls.toString(), owed: this.owed(l).toString(), paid: paid.toString() };
    if (!raw) return send(res, 200, { out: Buffer.from(out).toString('base64'), ...tally });
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': out.byteLength, 'x-quorum-calls': tally.calls, 'x-quorum-owed': tally.owed, 'x-quorum-paid': tally.paid });
    res.end(out);
  }

  listen(): Promise<string> {
    const host = this.o.host ?? '127.0.0.1';
    this.server = createServer((req, res) => {
      this.handle(req, res).catch(() => send(res, 500, { error: 'the seat failed on this call' }));
    });
    this.server.keepAliveTimeout = 30_000;
    return new Promise((resolve) => {
      this.server!.listen(this.o.port ?? 0, host, () => {
        const a = this.server!.address();
        resolve(`http://${host}:${typeof a === 'object' && a ? a.port : this.o.port}`);
      });
    });
  }

  close(): Promise<void> {
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
