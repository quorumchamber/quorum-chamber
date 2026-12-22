// The user's side of the chamber, whatever the model. For every expert layer it sends one hidden vector to the seats the
// gate picked and hands their answers back in a fixed order.
//
// It pays as it goes: each seat runs on credit, and before a seat's unpaid total passes half its credit this machine
// signs a voucher for what it already owes. It checks as it goes: outputs for experts it holds a verified copy of are
// recomputed here, and now and then one seat's answer is asked of a second holder. A seat caught answering wrong is
// dropped, never paid again, and the tokens it touched are computed again without it, so the answer stays exact.
import { PublicKey } from '@solana/web3.js';
import type { Sign } from '../keys.ts';
import { encodeVoucher, signVoucher, usageHash } from '../chain/voucher.ts';
import type { ChainReader } from '../chain/reader.ts';
import { owedMicro, seated } from '../pricing.ts';
import { hasBit, seatsOf } from '../chain/program.ts';

export type Replica = {
  address: PublicKey;
  authority: PublicKey;
  endpoint: string;
  seats: Set<number>;
  frontCount: number;
  holdings: bigint | null;
  label: string;
  calls: bigint;
  paid: bigint;
  checked?: number;
  bad?: string;
  unseated?: boolean;
};

export type SwarmEvent =
  | { kind: 'call'; replica: string; layer: number; seats: number[]; ms: number }
  | { kind: 'voucher'; replica: string; cumulative: string }
  | { kind: 'caught'; replica: string; seat: number; how: 'audit' | 'second-opinion' }
  | { kind: 'rewind'; from: number; to: number; replica: string }
  | { kind: 'unseated'; replica: string; holdings: string }
  | { kind: 'local'; seat: number };

export class Caught extends Error {
  constructor(readonly replica: Replica, readonly seat: number, readonly how: 'audit' | 'second-opinion') {
    super(`${replica.label} answered seat ${seat} wrong`);
  }
}

/** How one model's vectors travel to a seat and back, and how this machine asks its own verified copy of a seat. */
export type Wire<Copy> = {
  ask: (seats: number[], x: Float64Array) => { headers: Record<string, string>; body: string | Uint8Array<ArrayBuffer> };
  /** The answers in a good reply, one a seat asked. Throws when the reply is not that. */
  read: (res: Response, seats: number) => Promise<Float64Array[]>;
  copy: (copy: Copy, seat: number, x: Float64Array) => Float64Array;
};

export type PoolOptions<Copy> = {
  wire: Wire<Copy>;
  tab: PublicKey;
  sign: Sign;
  pricePerMCalls: bigint;
  rateBp: number;
  creditMicro: bigint;
  replicas: Replica[];
  audit?: Map<number, Copy>;
  crossCheck?: number;
  /** A seat's first answers are all checked against a second holder before it is trusted (and paid) like the rest. */
  probation?: number;
  fetchExpert?: (seat: number) => Promise<Copy>;
  /** Answers for seats nobody holds yet. Without it, such a seat stops the sentence. */
  spare?: (seats: number[], x: Float64Array) => Promise<Float64Array[]>;
  random?: () => number;
  onEvent?: (e: SwarmEvent) => void;
};

/** A model that reads one token at a time and can be put back to where it was. */
export type Machine<T, Mark> = { step: (token: number, answers: boolean) => Promise<T>; mark: () => Mark; back: (to: Mark) => void };

const raw = (v: Float64Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
const same = (a: Float64Array, b: Float64Array) => raw(a).equals(raw(b));

export class SeatPool<Copy> {
  readonly audit: Map<number, Copy>;
  private touched = new Set<Replica>();
  private random: () => number;

  constructor(readonly o: PoolOptions<Copy>) {
    this.audit = o.audit ?? new Map();
    this.random = o.random ?? Math.random;
  }

  get replicas() {
    return this.o.replicas;
  }

  owed(r: Replica, calls = r.calls) {
    return owedMicro(calls, this.o.pricePerMCalls, this.o.rateBp);
  }

  private eligible(seat: number, except?: Replica) {
    return this.o.replicas.filter((r) => r !== except && !r.bad && !r.unseated && r.seats.has(seat));
  }

  /** Bigger holders get more of the work on the seats they share. */
  private pick(cands: Replica[]): Replica {
    const w = cands.map((r) => (r.holdings === null ? 1 : Number(r.holdings / 1_000_000n) + 1));
    let x = this.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < cands.length; i++) if ((x -= w[i]) < 0) return cands[i];
    return cands[cands.length - 1];
  }

  private voucher(r: Replica): string {
    const cumulative = this.owed(r);
    const v = signVoucher(this.o.sign, this.o.tab, r.address, cumulative, usageHash(this.o.tab, r.address, r.calls));
    r.paid = cumulative;
    this.o.onEvent?.({ kind: 'voucher', replica: r.label, cumulative: cumulative.toString() });
    return encodeVoucher(v);
  }

  private async call(r: Replica, layer: number, seats: number[], xn: Float64Array): Promise<Float64Array[]> {
    const { headers: how, body } = this.o.wire.ask(seats, xn), headers: Record<string, string> = { ...how, 'x-quorum-tab': this.o.tab.toBase58() };
    const unpaidAfter = this.owed(r, r.calls + BigInt(seats.length)) - r.paid;
    const trusted = (r.checked ?? 0) >= (this.o.probation ?? 0);
    if (trusted && unpaidAfter * 2n > this.o.creditMicro && this.owed(r) > r.paid) headers['x-quorum-voucher'] = this.voucher(r);
    const t0 = performance.now();
    let res = await fetch(`${r.endpoint}/v1/call`, { method: 'POST', headers, body });
    if (res.status === 402 && this.owed(r) > r.paid) {
      headers['x-quorum-voucher'] = this.voucher(r);
      res = await fetch(`${r.endpoint}/v1/call`, { method: 'POST', headers, body });
    }
    if (!res.ok) throw new Error(`${r.label}: ${res.status} ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? ''}`.trim());
    const outs = await this.o.wire.read(res, seats.length).catch((e: Error) => { throw new Error(`${r.label}: ${e.message}`); });
    if (outs.length !== seats.length) throw new Error(`${r.label}: expected ${seats.length} outputs, got ${outs.length}`);
    r.calls += BigInt(seats.length);
    this.touched.add(r);
    this.o.onEvent?.({ kind: 'call', replica: r.label, layer, seats, ms: Math.round((performance.now() - t0) * 100) / 100 });
    return outs;
  }

  private local(seat: number, xn: Float64Array) {
    return this.o.wire.copy(this.audit.get(seat)!, seat, xn);
  }

  private drop(r: Replica, seat: number, how: 'audit' | 'second-opinion'): never {
    r.bad = `answered seat ${seat} wrong (${how})`;
    this.o.onEvent?.({ kind: 'caught', replica: r.label, seat, how });
    throw new Caught(r, seat, how);
  }

  /** One vector to the seats the gate picked, and their answers back in the order asked. Seats are numbered across the model. */
  experts = async (layer: number, seats: number[], xn: Float64Array): Promise<Float64Array[]> => {
    const plan = new Map<Replica, number[]>();
    const local: number[] = [], empty: number[] = [];
    for (const s of seats) {
      const cands = this.eligible(s);
      if (cands.length === 0) {
        if (!this.audit.has(s) && !this.o.spare) throw new Error(`no seated holder for seat ${s}`);
        (this.audit.has(s) ? local : empty).push(s);
        this.o.onEvent?.({ kind: 'local', seat: s });
        continue;
      }
      const r = this.pick(cands);
      plan.set(r, [...(plan.get(r) ?? []), s]);
    }
    const answers = new Map<number, { out: Float64Array; by: Replica | null }>();
    for (const s of local) answers.set(s, { out: this.local(s, xn), by: null });
    await Promise.all([
      ...[...plan].map(async ([r, ss]) => {
        const outs = await this.call(r, layer, ss, xn);
        ss.forEach((s, i) => answers.set(s, { out: outs[i], by: r }));
      }),
      ...(empty.length ? [this.o.spare!(empty, xn).then((outs) => empty.forEach((s, i) => answers.set(s, { out: outs[i], by: null })))] : []),
    ]);

    for (const [s, a] of answers) if (a.by && this.audit.has(s) && !same(a.out, this.local(s, xn))) this.drop(a.by, s, 'audit');

    const probation = this.o.probation ?? 0;
    const checks = new Map<number, Replica>();
    for (const [s, a] of answers) {
      if (a.by && !this.audit.has(s) && (a.by.checked ?? 0) < probation && !checks.has(s) && ![...checks.values()].includes(a.by) && this.eligible(s, a.by).length > 0) checks.set(s, a.by);
    }
    if (this.random() < (this.o.crossCheck ?? 0)) {
      const shared = [...answers].filter(([s, a]) => a.by && !checks.has(s) && this.eligible(s, a.by).length > 0);
      if (shared.length > 0) {
        const [s, a] = shared[Math.floor(this.random() * shared.length)];
        checks.set(s, a.by!);
      }
    }
    for (const [s, by] of checks) {
      const a = answers.get(s)!;
      const second = this.pick(this.eligible(s, by));
      const [b] = await this.call(second, layer, [s], xn);
      by.checked = (by.checked ?? 0) + 1;
      if (!same(a.out, b)) {
        const truth = this.audit.get(s) ?? (this.o.fetchExpert ? await this.o.fetchExpert(s) : undefined);
        if (!truth) throw new Error(`seat ${s}: two holders disagree and there is no copy to settle it`);
        this.audit.set(s, truth);
        const right = this.local(s, xn);
        this.drop(same(a.out, right) ? second : by, s, 'second-opinion');
      }
    }
    return seats.map((s) => answers.get(s)!.out);
  };

  /** Re-reads holdings and drops seats whose wallets no longer hold enough: their redeems would fail on chain. */
  async refresh(reader: ChainReader, modelId: number) {
    reader.forget('bal:');
    reader.forget(`model:${modelId}`);
    const cfg = await reader.config();
    const model = await reader.model(modelId);
    const held = cfg.seatMint.equals(PublicKey.default) ? null : await reader.balances(this.o.replicas.map((r) => r.authority), cfg.seatMint);
    this.o.replicas.forEach((r, i) => {
      r.holdings = held ? held[i] : null;
      r.frontCount = [...r.seats].filter((s) => hasBit(model.front, s)).length;
      const ok = seated(cfg, r.seats.size, r.frontCount, r.holdings);
      if (!ok && !r.unseated) this.o.onEvent?.({ kind: 'unseated', replica: r.label, holdings: String(r.holdings) });
      r.unseated = !ok;
    });
  }

  /** Sends every honest seat a voucher for everything it is owed. */
  async settle(): Promise<void> {
    await Promise.all(
      this.o.replicas
        .filter((r) => !r.bad && this.owed(r) > r.paid)
        .map(async (r) => {
          const headers = { 'x-quorum-tab': this.o.tab.toBase58(), 'x-quorum-voucher': this.voucher(r) };
          const res = await fetch(`${r.endpoint}/v1/pay`, { method: 'POST', headers });
          if (!res.ok) throw new Error(`${r.label}: payment refused (${res.status})`);
        }),
    );
  }

  /**
   * Feed a prompt and generate `n` tokens. If a seat is caught, this machine goes back to the first token that seat
   * touched and computes from there without it.
   */
  async drive<T extends { next: number }, Mark>(prompt: number[], n: number, m: Machine<T, Mark>, onStep?: (t: T, i: number, ms: number) => void) {
    const total = prompt.length + n - 1;
    const inputs = [prompt[0] ?? 0];
    const before: Mark[] = [];
    const touched: Set<Replica>[] = [];
    const traces: T[] = [];
    let rewinds = 0;
    for (let i = 0; i < total; ) {
      before[i] = m.mark();
      this.touched = new Set();
      const t0 = performance.now();
      try {
        const t = await m.step(inputs[i], i + 1 >= prompt.length);
        traces[i] = t;
        touched[i] = this.touched;
        inputs[i + 1] = i + 1 < prompt.length ? prompt[i + 1] : t.next;
        onStep?.(t, i, performance.now() - t0);
        i++;
      } catch (err) {
        if (!(err instanceof Caught)) throw err;
        let j = touched.findIndex((set, k) => k < i && set?.has(err.replica));
        if (j === -1) j = i;
        this.o.onEvent?.({ kind: 'rewind', from: i, to: j, replica: err.replica.label });
        m.back(before[j]);
        traces.length = j;
        touched.length = j;
        i = j;
        if (++rewinds > 16) throw new Error('too many seats caught in one run');
      }
    }
    return { tokens: traces.slice(prompt.length - 1).map((t) => t.next), traces, rewinds };
  }
}

/** Every seated node of a model, with its holdings, ready to route to. */
export async function discover(reader: ChainReader, modelId: number, labels?: Map<string, string>): Promise<Replica[]> {
  const found = await reader.nodes(modelId);
  const cfg = await reader.config();
  const live = found.filter((f) => f.node.active && f.node.seatCount > 0);
  const held = cfg.seatMint.equals(PublicKey.default) ? null : await reader.balances(live.map((f) => f.node.authority), cfg.seatMint);
  return live.map((f, i) => ({
    address: f.address,
    authority: f.node.authority,
    endpoint: f.node.endpoint.replace(/\/$/, ''),
    seats: new Set(seatsOf(f.node.seats)),
    frontCount: f.node.frontCount,
    holdings: held ? held[i] : null,
    label: labels?.get(f.address.toBase58()) ?? f.address.toBase58().slice(0, 6),
    calls: 0n,
    paid: 0n,
  }));
}
