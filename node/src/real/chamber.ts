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
import { Line, type Reply } from '../line.ts';
import { owedMicro } from '../pricing.ts';
import type { QBatch } from './arena.ts';
import { joined, type ExpertCall, type ExpertJob, type LocalExperts, type MoeConfig } from './moe.ts';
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
  /** What a request costs the machine itself, over the last minute it was asked anything. */
  work?: { asked: number; busyMs: number; ms: number | null };
  bad?: string;
};

/** One conversation's part of what goes to a machine. */
type Due = { t: Talk; layer: number; x: QBatch; jobs: ExpertJob[]; ok: (outs: Float32Array[]) => void; no: (e: Error) => void };
/** Seat calls put into one envelope at most, unless a single conversation asks for more: they run on credit together. */
const MOST_JOBS = 128;

export type LayerEvent = { layer: number; jobs: ExpertJob[]; by: number[]; ms: number };

const AGENTS = { http: new Agent({ keepAlive: true, maxSockets: 32 }), https: new HttpsAgent({ keepAlive: true, maxSockets: 32 }) };

const IDLE_MS = 60_000;

/** One POST on a kept-alive connection, for seat machines that do not take lines. */
function post(url: string, headers: Record<string, string>, body: Uint8Array, idleMs: number): Promise<Reply> {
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
  /** Holders who looked at it again and got the same bytes: their wallet, and for how many calls. It fills up a moment after the answer. */
  readonly looked = new Map<string, number>();
  checked = 0;
  identical = 0;
  /** Time the floor worked on it here: the experts it holds itself and the checks. */
  workMs = 0;
  /** `alone`: its answers are not handed on, so no holder is asked and paid to look at them again. */
  constructor(private readonly ch: Chamber, readonly onVoucher?: (m: Machine, v: Voucher) => void, readonly alone = false) {}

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
  /** Every answer the floor went on with, after it was checked here. */
  onAnswers?: (x: QBatch, jobs: ExpertJob[], outs: Float32Array[], t: Talk) => void;
  /** Seat calls sent to a machine and not answered yet, over all conversations, and who waits for one to land. */
  private readonly flying = new Map<Machine, bigint>();
  private readonly waiting = new Map<Machine, (() => void)[]>();
  private readonly caught = new Map<Machine, CaughtLying>();
  private readonly lines = new Map<Machine, Line>();
  private readonly due = new Map<Machine, Due[]>();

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

  private line(m: Machine): Line {
    let l = this.lines.get(m);
    if (!l) {
      const tab = this.tab.toBase58();
      l = new Line(m.url, tab, IDLE_MS, (voucher, body) => post(`${m.url}/v1/experts`, { 'content-type': 'application/octet-stream', 'x-quorum-tab': tab, ...(voucher ? { 'x-quorum-voucher': voucher } : {}) }, body, IDLE_MS));
      this.lines.set(m, l);
    }
    return l;
  }

  close() {
    for (const l of this.lines.values()) l.close();
  }

  /** The way to a machine and back, without the work. */
  trip(m: Machine) {
    return this.lines.get(m)?.trip ?? null;
  }

  /** Asks every machine how long its answers take it, so that the wait for one can be told apart from the way there. */
  async clock() {
    await Promise.all(this.machines.map(async (m) => {
      const s = await fetch(`${m.url}/v1/seat`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json() as Promise<{ asked?: number; busyMs: number }>).catch(() => null);
      if (s?.asked === undefined) return;
      const w = m.work, n = s.asked - (w?.asked ?? 0);
      m.work = { asked: s.asked, busyMs: s.busyMs, ms: n > 0 ? (s.busyMs - (w?.busyMs ?? 0)) / n : w?.ms ?? null };
    }));
  }

  private holder(seat: number): Machine | null {
    return this.machines.find((m) => !m.bad && m.seats.has(seat)) ?? null;
  }

  /** What conversations ask of one machine in the same moment, for the same layer, goes out as one call. */
  private send(t: Talk, m: Machine, layer: number, x: QBatch, jobs: ExpertJob[]): Promise<Float32Array[]> {
    return new Promise((ok, no) => {
      const mine: Due = { t, layer, x, jobs, ok, no }, due = this.due.get(m);
      if (due) return void due.push(mine);
      this.due.set(m, [mine]);
      queueMicrotask(() => {
        const all = this.due.get(m)!;
        this.due.delete(m);
        for (const l of new Set(all.map((d) => d.layer))) {
          let load: Due[] = [];
          const go = () => { const now = load; load = []; if (now.length) void this.deliver(m, l, now).catch((e: Error) => now.forEach((d) => d.no(e))); };
          for (const d of all) if (d.layer === l) { if (load.length && !this.together(load.reduce((n, o) => n + o.jobs.length, d.jobs.length))) go(); load.push(d); }
          go();
        }
      });
    });
  }

  /** Whether so many calls of several conversations may go in one envelope: a machine answers it whole, on credit. */
  private together(calls: number) {
    return calls <= MOST_JOBS && owedMicro(BigInt(calls), this.pricePerMCalls, 0) <= this.creditMicro;
  }

  private async deliver(m: Machine, layer: number, all: Due[]) {
    const some = all.map((d) => ({ x: d.x, toks: [...new Set(d.jobs.map((j) => j.tok))].sort((a, b) => a - b) })), jobs: ExpertJob[] = [];
    let first = 0;
    all.forEach((d, i) => {
      const at = new Map(some[i].toks.map((t, k) => [t, first + k]));
      for (const j of d.jobs) jobs.push({ seat: j.seat, tok: at.get(j.tok)! });
      first += some[i].toks.length;
    });
    const body = new Uint8Array(encodeCall(layer, joined(some), jobs)), t = (all.find((d) => d.t.onVoucher) ?? all[0]).t;
    const line = this.line(m);
    const n = BigInt(jobs.length);
    // A voucher covers calls already answered. Those still in the air run on credit, so they have to fit in it together.
    while (this.inAir(m) > 0n && this.owed(m, this.inAir(m) + n) > this.creditMicro) await new Promise<void>((r) => this.waiting.set(m, [...(this.waiting.get(m) ?? []), r]));
    const unpaid = this.owed(m, m.calls + this.inAir(m) + n) - m.paid;
    const voucher = unpaid * 2n > this.creditMicro && this.owed(m) > m.paid ? this.voucher(t, m) : undefined;
    const t0 = performance.now();
    this.flying.set(m, this.inAir(m) + n);
    for (const d of all) d.t.calls.set(m, d.t.callsTo(m));
    try {
      let res = await line.send(voucher, body);
      // Another conversation's voucher can still be on its way when this call arrives, so the refusal is answered with the total.
      if (res.status === 402 && this.owed(m) > 0n) res = await line.send(this.voucher(t, m), body);
      if (res.status < 200 || res.status > 299) throw new Error(`${m.label}: ${res.status} ${res.body.toString('utf8').slice(0, 200)}`);
      const outs = decodeOutputs(res.body, jobs.length, this.c.hidden);
      m.ms += performance.now() - t0;
      m.requests++;
      m.calls += n;
      let at = 0;
      for (const d of all) { d.t.calls.set(m, d.t.callsTo(m) + BigInt(d.jobs.length)); d.ok(outs.slice(at, at += d.jobs.length)); }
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

  talk(onVoucher?: (m: Machine, v: Voucher) => void, alone = false) {
    return new Talk(this, onVoucher, alone);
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
    const w0 = performance.now();
    if (local.length) this.audit!.answer(x, local.map((i) => jobs[i])).forEach((o, k) => (out[local[k]] = o));
    const checks = this.audit ? jobs.map((j, i) => i).filter((i) => by[i] >= 0 && this.audit!.held.has(jobs[i].seat)) : [];
    const mine = checks.length ? this.audit!.answer(x, checks.map((i) => jobs[i])) : [];
    t.workMs += performance.now() - w0;
    await sent;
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
    if (!t.alone) this.onAnswers?.(x, jobs, out, t);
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
