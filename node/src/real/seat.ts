// A seat machine for a real model: it loads only the experts it claimed, answers expert calls (one request each, or many
// on a line that stays open), and keeps
// a ledger per tab. A tab runs on credit; past it, the seat answers 402 until the floor sends a voucher signed by the
// tab's session key for what it owes. In an offline room the tab is the session key itself and the vouchers wait
// for the chain; nothing about the call changes.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Keypair, PublicKey } from '@solana/web3.js';
import { acceptLines, type Reply } from '../line.ts';
import { decodeVoucher, verifyVoucher, type Voucher } from '../chain/voucher.ts';
import { owedMicro } from '../pricing.ts';
import { Arena, type RowsKernel } from './arena.ts';
import { expertBytes, expertLeaf, LocalExperts, type MoeConfig } from './moe.ts';
import type { TensorSource } from './source.ts';
import { decodeCall, encodeOutputs } from './wire.ts';

export type RealSeatOptions = {
  c: MoeConfig;
  seats: number[];
  source: TensorSource;
  label: string;
  pricePerMCalls: bigint;
  creditMicro: bigint;
  host?: string;
  port?: number;
  lie?: boolean;
  /** A kernel compiled for this machine (src/native.ts). WebAssembly when left out. */
  native?: RowsKernel | null;
  keypair?: Keypair;
};

type Ledger = { calls: bigint; best: Voucher | null };

/** Seat `i` of `n` machines holds the same band of experts in every layer. */
export function bandSeats(c: MoeConfig, i: number, n: number): number[] {
  const lo = Math.floor((i * c.experts) / n), hi = Math.floor(((i + 1) * c.experts) / n);
  const out: number[] = [];
  for (let l = 0; l < c.layers; l++) for (let e = lo; e < hi; e++) out.push(l * c.experts + e);
  return out;
}

export function parseSeats(c: MoeConfig, spec: string): number[] {
  const band = /^band:(\d+)\/(\d+)$/.exec(spec);
  if (band) return bandSeats(c, Number(band[1]), Number(band[2]));
  const out: number[] = [];
  for (const part of spec.split(',').map((p) => p.trim()).filter(Boolean)) {
    const [a, b] = part.split('-').map(Number);
    for (let s = a; s <= (b ?? a); s++) out.push(s);
  }
  return out;
}

function body(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let n = 0;
    req.on('data', (ch: Buffer) => {
      n += ch.length;
      if (n > max) {
        reject(new Error('body too large'));
        req.destroy();
      } else parts.push(ch);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function json(res: ServerResponse, status: number, v: unknown, extra: Record<string, string> = {}) {
  const b = Buffer.from(JSON.stringify(v));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': b.length, ...extra });
  res.end(b);
}

export class RealSeat {
  readonly a: Arena;
  readonly experts: LocalExperts;
  readonly node: Keypair;
  readonly ledgers = new Map<string, Ledger>();
  leaves = new Map<number, string>();
  loaded = 0;
  ready = false;
  error: string | null = null;
  /** Seat calls answered, the requests they came in, and the time that took. */
  served = 0;
  asked = 0;
  busyMs = 0;
  readonly started = Date.now();
  private server: import('node:http').Server | null = null;
  private lines: { close(): void } | null = null;

  constructor(readonly o: RealSeatOptions) {
    this.a = new Arena({ native: o.native });
    this.a.reserve(o.seats.length * expertBytes(o.c) + (1 << 20));
    this.experts = new LocalExperts(this.a, o.c);
    this.node = o.keypair ?? Keypair.generate();
  }

  async load() {
    try {
      const t0 = Date.now();
      await this.experts.load(this.o.source, this.o.seats, 6, (d) => (this.loaded = d));
      for (const [s, e] of this.experts.held) this.leaves.set(s, expertLeaf(this.a, e).toString('hex'));
      this.ready = true;
      console.log(`${this.o.label}: ${this.o.seats.length} experts ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e) {
      this.error = (e as Error).message;
      console.error(`${this.o.label}: load failed: ${this.error}`);
    }
  }

  owed(l: Ledger) {
    return owedMicro(l.calls, this.o.pricePerMCalls, 0);
  }

  status() {
    return {
      label: this.o.label, node: this.node.publicKey.toBase58(), model: this.o.c.name, revision: this.o.c.revision,
      seats: this.o.seats, ready: this.ready, loaded: this.loaded, total: this.o.seats.length, error: this.error,
      pricePerMCalls: this.o.pricePerMCalls.toString(), creditMicro: this.o.creditMicro.toString(),
      served: this.served, asked: this.asked, busyMs: Math.round(this.busyMs), upSecs: Math.round((Date.now() - this.started) / 1000),
    };
  }

  async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://seat');
    if (req.method === 'GET' && (url.pathname === '/v1/seat' || url.pathname === '/healthz')) return json(res, 200, this.status());
    if (req.method === 'GET' && url.pathname === '/v1/leaves') return json(res, this.ready ? 200 : 503, Object.fromEntries(this.leaves));
    if (req.method !== 'POST' || url.pathname !== '/v1/experts') return json(res, 404, { error: 'not found' });
    let b: Buffer;
    try {
      b = await body(req, 16 << 20);
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
    const r = this.answer(String(req.headers['x-quorum-tab'] ?? ''), req.headers['x-quorum-voucher'] as string | undefined, b);
    res.writeHead(r.status, { 'content-type': r.status === 200 ? 'application/octet-stream' : 'application/json', 'content-length': r.body.length });
    res.end(r.body);
  }

  /** One call, however it arrived. */
  answer(from: string, voucher: string | undefined, b: Buffer): Reply {
    const no = (status: number, v: object): Reply => ({ status, body: Buffer.from(JSON.stringify(v)) });
    if (!this.ready) return no(503, { error: 'still loading', loaded: this.loaded, total: this.o.seats.length });
    let tab: PublicKey;
    try {
      tab = new PublicKey(from);
    } catch {
      return no(402, { error: 'open a tab: x-quorum-tab must be a session key' });
    }
    const key = tab.toBase58();
    let l = this.ledgers.get(key);
    if (!l) this.ledgers.set(key, (l = { calls: 0n, best: null }));
    if (voucher) {
      let v: Voucher;
      try {
        v = decodeVoucher(voucher);
      } catch (e) {
        return no(400, { error: (e as Error).message });
      }
      if (!verifyVoucher(tab, tab, this.node.publicKey, v)) return no(400, { error: 'voucher is not signed by this tab for this seat' });
      if (!l.best || v.cumulative > l.best.cumulative) l.best = v;
    }

    let call;
    try {
      call = decodeCall(b, this.o.c.hidden);
    } catch (e) {
      return no(400, { error: (e as Error).message });
    }
    const missing = call.jobs.filter((j) => !this.experts.held.has(j.seat)).map((j) => j.seat);
    if (missing.length) return no(409, { error: 'not seated here', missing: [...new Set(missing)] });
    const paid = l.best?.cumulative ?? 0n;
    const after = { calls: l.calls + BigInt(call.jobs.length), best: l.best };
    if (this.owed(after) - paid > this.o.creditMicro) return no(402, { error: 'pay', calls: l.calls.toString(), owed: this.owed(l).toString(), paid: paid.toString() });
    const t0 = performance.now();
    const outs = this.experts.answer(call.x, call.jobs, this.o.lie);
    this.busyMs += performance.now() - t0;
    l.calls = after.calls;
    this.served += call.jobs.length;
    this.asked++;
    return { status: 200, body: encodeOutputs(outs, this.o.c.hidden) };
  }

  listen(): Promise<string> {
    const host = this.o.host ?? '127.0.0.1';
    const server = createServer((req, res) => {
      this.handle(req, res).catch((e) => json(res, 500, { error: (e as Error).message }));
    });
    this.server = server;
    this.lines = acceptLines(server, (tab, voucher, b) => this.answer(tab, voucher, b));
    server.keepAliveTimeout = 65_000;
    return new Promise((resolve) => server.listen(this.o.port ?? 0, host, () => {
      const a = server.address();
      resolve(`http://${host}:${typeof a === 'object' && a ? a.port : this.o.port}`);
    }));
  }

  close(): Promise<void> {
    return new Promise((r) => {
      if (!this.server) return r();
      this.lines?.close();
      this.server.closeAllConnections();
      this.server.close(() => r());
    });
  }
}
