// The floor's side of a real chamber: for every expert layer it groups the routed seats by the machine holding them,
// sends each machine one call with only the token vectors it needs, and puts the answers back in job order.
//
// It pays as it goes (a voucher before a machine's unpaid total passes half its credit) and checks as it goes: the
// floor keeps its own copy of a few experts, recomputes every answer for those seats, and compares the bytes.
import { Agent, request as httpRequest } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { Keypair, PublicKey } from '@solana/web3.js';
import { encodeVoucher, signVoucher, usageHash, type Voucher } from '../chain/voucher.ts';
import { signer, type Sign } from '../keys.ts';
import { owedMicro } from '../pricing.ts';
import type { QBatch } from './arena.ts';
import { subBatch, type ExpertCall, type ExpertJob, type LocalExperts, type MoeConfig } from './moe.ts';
import { decodeOutputs, encodeCall } from './wire.ts';

export type Machine = {
  index: number;
  label: string;
  url: string;
  node: PublicKey;
  seats: Set<number>;
  calls: bigint;
  paid: bigint;
  ms: number;
  requests: number;
  bad?: string;
};

export type LayerEvent = { layer: number; jobs: ExpertJob[]; by: number[]; ms: number };

const AGENTS = { http: new Agent({ keepAlive: true, maxSockets: 32 }), https: new HttpsAgent({ keepAlive: true, maxSockets: 32 }) };

/**
 * One POST on a kept-alive connection. Plain node:http rather than fetch: the floor makes six of these per layer and
 * sixteen layers per word, and fetch spends about twice the CPU on each.
 */
function post(url: string, headers: Record<string, string>, body: Uint8Array, idleMs: number): Promise<{ status: number; body: Buffer }> {
  const u = new URL(url);
  const tls = u.protocol === 'https:';
  return new Promise((resolve, reject) => {
    const req = (tls ? httpsRequest : httpRequest)(
      u,
      { method: 'POST', agent: tls ? AGENTS.https : AGENTS.http, timeout: idleMs, headers: { ...headers, 'content-length': String(body.length) } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (d: Buffer) => chunks.push(d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error(`${u.host} sent nothing for ${idleMs / 1000} s`)));
    req.on('error', reject);
    req.end(body);
  });
}

export class CaughtLying extends Error {
  constructor(readonly machine: Machine, readonly seat: number) {
    super(`${machine.label} answered seat ${seat} with different bytes than the floor's own copy`);
  }
}

/** One conversation's side of the chamber: what it called, who it leaned on, and how its answers checked. */
export class Talk {
  readonly calls = new Map<Machine, bigint>();
  checked = 0;
  identical = 0;
  /** Time spent waiting on seat machines after the floor's own work for the layer was done. */
  waitMs = 0;
  constructor(private readonly ch: Chamber, readonly onVoucher?: (m: Machine, v: Voucher) => void) {}

  callsTo(m: Machine) {
    return this.calls.get(m) ?? 0n;
  }

  call: ExpertCall = (layer, x, jobs) => this.ch.ask(this, layer, x, jobs);
}

/** Many conversations may use it at once. Each brings its own `Talk`; the machines, their credit and their pay are shared. */
export class Chamber {
  readonly session: Keypair;
  private sign: Sign;
  checked = 0;
  identical = 0;
  onLayer?: (e: LayerEvent) => void;
  /** Seat calls sent to a machine and not answered yet, over all conversations, and who waits for one to land. */
  private readonly flying = new Map<Machine, bigint>();
  private readonly waiting = new Map<Machine, (() => void)[]>();
  private readonly caught = new Map<Machine, CaughtLying>();

  constructor(
    readonly c: MoeConfig,
    readonly machines: Machine[],
    readonly audit: LocalExperts | null,
    readonly pricePerMCalls: bigint,
    readonly creditMicro: bigint,
  ) {
    this.session = Keypair.generate();
    this.sign = signer(this.session.secretKey);
  }

  get tab() {
    return this.session.publicKey;
  }

  owed(m: Machine, calls = m.calls) {
    return owedMicro(calls, this.pricePerMCalls, 0);
  }

  /** Everything this machine is owed for the calls it has answered. Signing the same total again changes nothing. */
  private voucher(t: Talk, m: Machine) {
    const cumulative = this.owed(m);
    const v = signVoucher(this.sign, this.tab, m.node, cumulative, usageHash(this.tab, m.node, m.calls));
    if (cumulative > m.paid) {
      m.paid = cumulative;
      t.onVoucher?.(m, v);
    }
    return encodeVoucher(v);
  }

  private inAir(m: Machine) {
    return this.flying.get(m) ?? 0n;
  }

  /** Stops a conversation that used a machine since caught, whoever caught it. */
  private trusted(t: Talk) {
    for (const [m, why] of this.caught) if (t.calls.has(m)) throw why;
  }

  private holder(seat: number): Machine | null {
    return this.machines.find((m) => !m.bad && m.seats.has(seat)) ?? null;
  }

  private async send(t: Talk, m: Machine, layer: number, x: QBatch, jobs: ExpertJob[]): Promise<Float32Array[]> {
    const toks = [...new Set(jobs.map((j) => j.tok))].sort((a, b) => a - b);
    const at = new Map(toks.map((t, i) => [t, i]));
    const body = new Uint8Array(encodeCall(layer, subBatch(x, toks), jobs.map((j) => ({ seat: j.seat, tok: at.get(j.tok)! }))));
    const headers: Record<string, string> = { 'content-type': 'application/octet-stream', 'x-quorum-tab': this.tab.toBase58() };
    const n = BigInt(jobs.length);
    // A voucher covers calls already answered. Those still in the air run on credit, so they have to fit in it together.
    while (this.inAir(m) > 0n && this.owed(m, this.inAir(m) + n) > this.creditMicro) await new Promise<void>((r) => this.waiting.set(m, [...(this.waiting.get(m) ?? []), r]));
    const unpaid = this.owed(m, m.calls + this.inAir(m) + n) - m.paid;
    if (unpaid * 2n > this.creditMicro && this.owed(m) > m.paid) headers['x-quorum-voucher'] = this.voucher(t, m);
    const t0 = performance.now();
    this.flying.set(m, this.inAir(m) + n);
    t.calls.set(m, t.callsTo(m));
    try {
      let res = await post(`${m.url}/v1/experts`, headers, body, 60_000);
      // Another conversation's voucher can still be on its way when this call arrives, so the refusal is answered with the total.
      if (res.status === 402 && this.owed(m) > 0n) {
        headers['x-quorum-voucher'] = this.voucher(t, m);
        res = await post(`${m.url}/v1/experts`, headers, body, 60_000);
      }
      if (res.status < 200 || res.status > 299) throw new Error(`${m.label}: ${res.status} ${res.body.toString('utf8').slice(0, 200)}`);
      const outs = decodeOutputs(res.body, jobs.length, this.c.hidden);
      m.ms += performance.now() - t0;
      m.requests++;
      m.calls += n;
      t.calls.set(m, t.callsTo(m) + n);
      return outs;
    } finally {
      this.flying.set(m, this.inAir(m) - n);
      const next = this.waiting.get(m) ?? [];
      this.waiting.delete(m);
      next.forEach((go) => go());
    }
  }

  /** For a conversation nobody listens to. */
  call: ExpertCall = (layer, x, jobs) => this.ask(this.unheard, layer, x, jobs);
  private readonly unheard: Talk = new Talk(this);

  talk(onVoucher?: (m: Machine, v: Voucher) => void) {
    return new Talk(this, onVoucher);
  }

  async ask(t: Talk, layer: number, x: QBatch, jobs: ExpertJob[]): Promise<Float32Array[]> {
    this.trusted(t);
    const t0 = performance.now();
    const plan = new Map<Machine, number[]>();
    const local: number[] = [];
    const by = new Array<number>(jobs.length).fill(-1);
    jobs.forEach((j, i) => {
      const m = this.holder(j.seat);
      if (m) {
        plan.set(m, [...(plan.get(m) ?? []), i]);
        by[i] = m.index;
      } else if (this.audit?.held.has(j.seat)) local.push(i);
      else throw new Error(`no machine holds seat ${j.seat}`);
    });
    const out = new Array<Float32Array>(jobs.length);
    const sent = Promise.all(
      [...plan].map(async ([m, idx]) => {
        const outs = await this.send(t, m, layer, x, idx.map((i) => jobs[i]));
        idx.forEach((i, k) => (out[i] = outs[k]));
      }),
    );
    sent.catch(() => {});
    if (plan.size) await new Promise<void>((r) => setImmediate(r));
    if (local.length) this.audit!.answer(x, local.map((i) => jobs[i])).forEach((o, k) => (out[local[k]] = o));
    const checks = this.audit ? jobs.map((j, i) => i).filter((i) => by[i] >= 0 && this.audit!.held.has(jobs[i].seat)) : [];
    const mine = checks.length ? this.audit!.answer(x, checks.map((i) => jobs[i])) : [];
    const w0 = performance.now();
    await sent;
    t.waitMs += performance.now() - w0;
    checks.forEach((i, k) => {
      this.checked++;
      t.checked++;
      const a = Buffer.from(out[i].buffer, out[i].byteOffset, out[i].byteLength);
      const b = Buffer.from(mine[k].buffer, mine[k].byteOffset, mine[k].byteLength);
      if (a.equals(b)) {
        this.identical++;
        t.identical++;
      } else {
        const m = this.machines[by[i]], why = new CaughtLying(m, jobs[i].seat);
        m.bad = `answered seat ${jobs[i].seat} wrong`;
        this.caught.set(m, why);
        throw why;
      }
    });
    this.trusted(t);
    this.onLayer?.({ layer, jobs, by, ms: performance.now() - t0 });
    return out;
  }
}

/** Ask each seat machine who it is and what it holds. Waits for every machine to finish loading. */
export async function discoverMachines(urls: string[], o: { wait?: boolean; onWait?: (msg: string) => void } = {}): Promise<Machine[]> {
  const out: Machine[] = [];
  for (const [index, url] of urls.entries()) {
    for (;;) {
      try {
        const res = await fetch(`${url}/v1/seat`, { signal: AbortSignal.timeout(10_000) });
        const s = (await res.json()) as { label: string; node: string; seats: number[]; ready: boolean; loaded: number; total: number; error: string | null };
        if (s.ready) {
          out.push({ index, label: s.label, url, node: new PublicKey(s.node), seats: new Set(s.seats), calls: 0n, paid: 0n, ms: 0, requests: 0 });
          break;
        }
        o.onWait?.(`${s.label}: ${s.loaded}/${s.total} experts${s.error ? ` (${s.error})` : ''}`);
      } catch (e) {
        o.onWait?.(`${url}: ${(e as Error).message}`);
      }
      if (o.wait === false) break;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  return out;
}
