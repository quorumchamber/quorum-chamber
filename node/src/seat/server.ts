// A seat: the experts this machine holds in memory, served over HTTP. The user's machine sends one normalised hidden
// vector and the seats it wants; the seat answers with their outputs. Weights never move and no text arrives here.
//
// It runs on credit: each tab may owe up to `creditMicro` beyond the best voucher it has sent. Past that the seat asks
// to be paid (402) before it answers again. Vouchers are kept on disk, so a restart never loses money already earned.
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
}

export type SeatOptions = {
  shape: ToyShape;
  seats: number[];
  node: PublicKey;
  chain: SeatChain;
  pricePerMCalls: bigint;
  creditMicro: bigint;
  store: string;
  host?: string;
  port?: number;
  /** RPC requests made for this seat so far, shown on /v1/seat so usage is a number, not a guess. */
  rpc?: () => { calls: number; refused: number };
  /** Rehearsal only: answer every call slightly wrong, to show that lying is caught and not paid. */
  lie?: boolean;
  /** Rehearsal only: hold each answer this long, to stand in for distance on the internet. */
  latencyMs?: number;
};

/** What one tab owes this seat. A tab address can be reopened under a new session key; that is a new ledger. */
export type TabLedger = { sessionKey: PublicKey; calls: bigint; best: Voucher | null; rateBp: number };
type SavedLedger = { sessionKey?: string; calls: string; best: string | null; rateBp: number };

const MAX_BODY = 64 * 1024;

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
  readonly held: Map<number, ExpertWeights>;
  readonly ledgers = new Map<string, TabLedger>();
  private server: Server | null = null;
  served = 0;

  constructor(readonly o: SeatOptions) {
    this.held = new Map(o.seats.map((s) => [s, expertWeights(o.shape, s)]));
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
      return send(res, 200, { node: this.o.node.toBase58(), model: this.o.shape.name, seats: [...this.held.keys()], pricePerMCalls: this.o.pricePerMCalls.toString(), creditMicro: this.o.creditMicro.toString(), rpc: this.o.rpc?.() ?? null });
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

    let body: { seats: number[]; x: string };
    try {
      body = JSON.parse((await readBody(req)).toString('utf8'));
    } catch {
      return send(res, 400, { error: 'body must be JSON: {seats, x}' });
    }
    const seats = Array.isArray(body.seats) ? body.seats : [];
    const missing = seats.filter((s) => !this.held.has(s));
    if (seats.length === 0 || missing.length > 0) return send(res, 409, { error: 'not seated here', missing });
    const x = fromBytes(Buffer.from(String(body.x ?? ''), 'base64'), this.o.shape.hidden)[0];
    if (!x) return send(res, 400, { error: `x must be ${this.o.shape.hidden} float64 values` });

    const after = { ...l, calls: l.calls + BigInt(seats.length) };
    if (this.owed(after) - paid > this.o.creditMicro) {
      return send(res, 402, { error: 'pay', calls: l.calls.toString(), owed: this.owed(l).toString(), paid: paid.toString() });
    }

    const outs = seats.map((s) => ffn(this.held.get(s)!, x, this.o.shape.hidden, this.o.shape.inter));
    if (this.o.lie) for (const o of outs) o[0] += 1e-3;
    l.calls = after.calls;
    this.served += seats.length;
    const flat = new Float64Array(outs.length * this.o.shape.hidden);
    outs.forEach((o, i) => flat.set(o, i * this.o.shape.hidden));
    if (this.o.latencyMs) await new Promise((r) => setTimeout(r, this.o.latencyMs));
    send(res, 200, { out: Buffer.from(toBytes(flat)).toString('base64'), calls: l.calls.toString(), owed: this.owed(l).toString(), paid: paid.toString() });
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
