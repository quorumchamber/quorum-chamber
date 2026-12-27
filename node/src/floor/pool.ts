// The user's side of the chamber, whatever the model. For every expert layer it sends one hidden vector to the seats the
// gate picked and hands their answers back in a fixed order.
//
// It pays as it goes: each seat runs on credit, and before a seat's unpaid total passes half its credit this machine
// signs a voucher for what it already owes. It checks as it goes: outputs for experts it holds a verified copy of are
// recomputed here, and now and then one seat's answer is asked of a second holder. A seat caught answering wrong is
// dropped, never paid again, and the tokens it touched are computed again without it, so the answer stays exact.
//
// Laptops close. A machine that stops answering is not waited for when somebody else can say the same: another holder of
// the seat, or this machine's own copy. It is then left alone for a minute, so the next layers don't wait for it either.
//
// Several conversations can go on at once, each on a `talk` of its own: the machines, the tab and the bill are one, and a
// machine caught in any of them is taken back in all.
import { PublicKey } from '@solana/web3.js';
import type { Sign } from '../keys.ts';
import { encodeVoucher, signVoucher, usageHash } from '../chain/voucher.ts';
import type { ChainReader } from '../chain/reader.ts';
import { owedMicro, seated } from '../pricing.ts';
import { hasBit, seatsOf } from '../chain/program.ts';
import { Line, type Reply } from '../line.ts';
import { askHeaders, packAsk, unpackAsk, type Ask as Packed } from '../seat/ask.ts';

export type Replica = {
  address: PublicKey;
  authority: PublicKey;
  /** What the machine itself signs with. */
  nodeKey?: PublicKey;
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
  | { kind: 'quiet'; replica: string; why: string }
  | { kind: 'local'; seat: number };

export class Caught extends Error {
  constructor(readonly replica: Replica, readonly seat: number, readonly how: 'audit' | 'second-opinion') {
    super(`${replica.label} answered seat ${seat} wrong`);
  }
}

/** One token's vector and the seats that should answer it. */
export type Ask = { seats: number[]; x: Float64Array };

/** How one model's vectors travel to a seat and back, and how this machine asks its own verified copy of a seat. */
export type Wire<Copy> = {
  /** The most answers one request may ask for. A model whose wire carries one vector at a time leaves this out. */
  most?: number;
  ask: (asks: Ask[]) => Packed;
  /** The answers in a good reply, one a seat asked, in the order asked. Throws when the reply is not that. */
  read: (body: Buffer, answers: number) => Float64Array[];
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
  /** Answers for seats nobody holds yet, and to check those that somebody does. Without it, an empty seat stops the sentence. */
  spare?: (seats: number[], x: Float64Array) => Promise<Float64Array[]>;
  /** How long a request for this many answers is waited for when somebody else could give them. */
  patienceMs?: (answers: number) => number;
  random?: () => number;
  onEvent?: (e: SwarmEvent) => void;
};

/** A model that reads up to `most` tokens of a prompt in one step, one at a time after that, and can be put back to where it was. */
export type Machine<T, Mark> = {
  most?: number; stop?: (next: number) => boolean; step: (tokens: number[], answers: boolean) => Promise<T>; mark: () => Mark; back: (to: Mark) => void;
  /** For a model that can read words before it has said them. */
  ahead?: {
    /** Words that may come after these, `left` at most. */
    guess: (said: number[], left: number) => number[] | Promise<number[]>;
    /** The last word and the guesses in one step, and what the model says after each of them. */
    step: (tokens: number[]) => Promise<T[]>;
    /** Keeps the first `tokens` of what was read since `from` and forgets the rest. */
    keep: (from: Mark, tokens: number) => void;
    learn?: (tried: number, right: number) => void;
  };
};
/** What conversations on the same machines share: open lines, calls still in the air and who waits for them, who was caught, and until when a machine that went quiet is left alone. */
type Shared = { lines: Map<Replica, { to: string; line: Line }>; flying: Map<Replica, bigint>; waiting: Map<Replica, (() => void)[]>; caught: Map<Replica, Caught>; resting: Map<Replica, number> };
type Wanted = { ask: number; seat: number };
type Answer = { ask: number; seat: number; out: Float64Array; by: Replica | null };

/** A machine that says nothing for this long is not waited for. */
const IDLE_MS = 60_000;
/** The same when it is being paid: the next conversation waits for this, and an unpaid voucher is sent again. */
const PAY_MS = 10_000;
/** How long a machine that went quiet is left alone. */
const REST_MS = 60_000;
/** A trip there and back, and time for a slow laptop to work the answers out. */
const patience = (answers: number) => 3_000 + 20 * answers;

const raw = (v: Float64Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
const same = (a: Float64Array, b: Float64Array) => raw(a).equals(raw(b));
const refusal = (b: Buffer) => { try { return (JSON.parse(b.toString('utf8')) as { error?: string }).error ?? ''; } catch { return ''; } };

export class SeatPool<Copy> {
  readonly audit: Map<number, Copy>;
  private touched = new Set<Replica>();
  private random: () => number;

  constructor(readonly o: PoolOptions<Copy>, private readonly shared: Shared = { lines: new Map(), flying: new Map(), waiting: new Map(), caught: new Map(), resting: new Map() }) {
    this.audit = o.audit ?? new Map();
    this.random = o.random ?? Math.random;
  }

  /** Another conversation with the same machines, on the same tab. */
  talk(onEvent?: (e: SwarmEvent) => void): SeatPool<Copy> {
    return new SeatPool({ ...this.o, audit: this.audit, onEvent }, this.shared);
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

  /** Holders of a seat that haven't just gone quiet. */
  private awake(seat: number, except?: Replica) {
    return this.eligible(seat, except).filter((r) => (this.shared.resting.get(r) ?? 0) <= Date.now());
  }

  private rest(r: Replica, why: Error) {
    this.shared.resting.set(r, Date.now() + REST_MS);
    this.o.onEvent?.({ kind: 'quiet', replica: r.label, why: why.message });
  }

  /** Bigger holders get more of the work on the seats they share. */
  private pick(cands: Replica[]): Replica {
    const w = cands.map((r) => (r.holdings === null ? 1 : Number(r.holdings / 1_000_000n) + 1));
    let x = this.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < cands.length; i++) if ((x -= w[i]) < 0) return cands[i];
    return cands[cands.length - 1];
  }

  private voucher(r: Replica): string {
    this.honest(r);
    const cumulative = this.owed(r);
    const v = signVoucher(this.o.sign, this.o.tab, r.address, cumulative, usageHash(this.o.tab, r.address, r.calls));
    r.paid = cumulative;
    this.o.onEvent?.({ kind: 'voucher', replica: r.label, cumulative: cumulative.toString() });
    return encodeVoucher(v);
  }

  /** The open line to a machine. One that has moved to another address gets a new one. */
  private line(r: Replica): Line {
    const had = this.shared.lines.get(r);
    if (had?.to === r.endpoint) return had.line;
    had?.line.close();
    const to = r.endpoint, tab = this.o.tab.toBase58();
    const line = new Line(to, tab, IDLE_MS, async (voucher, ask): Promise<Reply> => {
      const { seats, body } = unpackAsk(Buffer.from(ask.buffer, ask.byteOffset, ask.byteLength));
      const res = await fetch(`${to}/v1/call`, { method: 'POST', headers: askHeaders(tab, voucher, seats), body: new Uint8Array(body) });
      return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
    });
    this.shared.lines.set(r, { to, line });
    return line;
  }

  /** Hangs up on every machine. Another call opens the lines again. */
  close() {
    for (const { line } of this.shared.lines.values()) line.close();
  }

  /** A call that is given up on after a while, for answers somebody else can give. One that still comes is owed for and not used. */
  private async callSoon(r: Replica, layer: number, asks: Ask[]): Promise<Float64Array[]> {
    const wanted = { still: true }, ms = (this.o.patienceMs ?? patience)(asks.reduce((n, a) => n + a.seats.length, 0)), call = this.call(r, layer, asks, wanted);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => { wanted.still = false; no(new Error(`${r.label}: no answer in ${ms} ms`)); }, ms); });
    try { return await Promise.race([call, late]); } finally { clearTimeout(timer); call.catch(() => {}); }
  }

  private async call(r: Replica, layer: number, asks: Ask[], wanted = { still: true }): Promise<Float64Array[]> {
    const seats = asks.flatMap((a) => a.seats), n = BigInt(seats.length), ask = packAsk(this.o.wire.ask(asks)), touched = this.touched, { flying, waiting } = this.shared, inAir = () => flying.get(r) ?? 0n;
    // A voucher covers calls already answered. Those still in the air, other conversations' too, run on credit together.
    while (inAir() > 0n && this.owed(r, inAir() + n) > this.o.creditMicro) await new Promise<void>((go) => waiting.set(r, [...(waiting.get(r) ?? []), go]));
    if (!wanted.still) throw new Error(`${r.label}: not needed any more`);
    this.honest(r);
    const unpaidAfter = this.owed(r, r.calls + inAir() + n) - r.paid;
    const trusted = (r.checked ?? 0) >= (this.o.probation ?? 0);
    const voucher = trusted && unpaidAfter * 2n > this.o.creditMicro && this.owed(r) > r.paid ? this.voucher(r) : undefined;
    const t0 = performance.now(), line = this.line(r);
    let outs: Float64Array[];
    flying.set(r, inAir() + n);
    try {
      let res = await line.send(voucher, ask);
      // Another conversation's voucher can still be on its way when this call arrives, so a refusal is answered with the total.
      if (res.status === 402 && this.owed(r) > 0n) res = await line.send(this.voucher(r), ask);
      if (res.status !== 200) throw new Error(`${r.label}: ${res.status} ${refusal(res.body)}`.trim());
      try {
        outs = this.o.wire.read(res.body, seats.length);
      } catch (e) {
        throw new Error(`${r.label}: ${(e as Error).message}`);
      }
      if (outs.length !== seats.length) throw new Error(`${r.label}: expected ${seats.length} outputs, got ${outs.length}`);
      r.calls += n;
    } finally {
      flying.set(r, inAir() - n);
      const next = waiting.get(r) ?? [];
      waiting.delete(r);
      next.forEach((go) => go());
    }
    if (!wanted.still) return outs;
    touched.add(r);
    // An answer that comes after its step was given up is owed for, and is nobody's word.
    if (touched === this.touched) this.o.onEvent?.({ kind: 'call', replica: r.label, layer, seats, ms: Math.round((performance.now() - t0) * 100) / 100 });
    return outs;
  }

  private local(seat: number, xn: Float64Array) {
    return this.o.wire.copy(this.audit.get(seat)!, seat, xn);
  }

  private drop(r: Replica, seat: number, how: 'audit' | 'second-opinion'): never {
    r.bad = `answered seat ${seat} wrong (${how})`;
    if (!this.shared.caught.has(r)) this.shared.caught.set(r, new Caught(r, seat, how));
    return this.takeBack(this.shared.caught.get(r)!);
  }

  private takeBack(why: Caught): never {
    this.o.onEvent?.({ kind: 'caught', replica: why.replica.label, seat: why.seat, how: why.how });
    throw why;
  }

  /** Stops here if this machine was caught, in this conversation or in another. */
  private honest(r: Replica) {
    const why = this.shared.caught.get(r);
    if (why) this.takeBack(why);
  }

  /** Splits what one machine is asked into requests the wire can carry and the machine's credit covers. */
  private requests(asks: Ask[]): Ask[][] {
    const { wire, creditMicro, pricePerMCalls } = this.o;
    if (!wire.most) return asks.map((a) => [a]);
    const most = Math.max(1, Math.min(wire.most, Number((creditMicro * 1_000_000n) / pricePerMCalls))), out: Ask[][] = [];
    let room = 0;
    for (const { seats, x } of asks) for (let at = 0; at < seats.length; ) {
      if (!room) { out.push([]); room = most; }
      const take = seats.slice(at, at + room);
      out.at(-1)!.push({ seats: take, x });
      at += take.length; room -= take.length;
    }
    return out;
  }

  /** The answers to these calls, from whoever can give them. Machines in `quiet` just failed to, and `why` is what the last one said. */
  private async gather(layer: number, asks: Ask[], want: Wanted[], quiet: Replica[] = [], why?: Error): Promise<Answer[]> {
    type Part = { ask: number; seats: number[] };
    const plan = new Map<Replica, Part[]>(), empty: Part[] = [], own: Answer[] = [];
    const put = (list: Part[], { ask, seat }: Wanted) => { if (list.at(-1)?.ask === ask) list.at(-1)!.seats.push(seat); else list.push({ ask, seats: [seat] }); };
    const others = (seat: number, r: Replica) => !!this.o.spare || this.audit.has(seat) || this.eligible(seat, r).some((o) => !quiet.includes(o));
    for (const w of want) {
      const here = this.awake(w.seat).filter((r) => !quiet.includes(r)), covered = this.audit.has(w.seat) || !!this.o.spare;
      // With nobody else to ask, a machine that went quiet earlier is tried once more.
      const from = here.length || covered ? here : this.eligible(w.seat).filter((r) => !quiet.includes(r));
      if (from.length) {
        const r = this.pick(from);
        if (!plan.has(r)) plan.set(r, []);
        put(plan.get(r)!, w);
        continue;
      }
      if (this.audit.has(w.seat)) own.push({ ...w, out: this.local(w.seat, asks[w.ask].x), by: null });
      else if (this.o.spare) put(empty, w);
      else throw why ?? new Error(`no seated holder for seat ${w.seat}`);
      this.o.onEvent?.({ kind: 'local', seat: w.seat });
    }
    const parts = await Promise.all([
      ...[...plan].map(async ([by, mine]) => {
        const order = mine.flatMap(({ ask, seats }) => seats.map((seat) => ({ ask, seat }))), given: Answer[] = [];
        try {
          // One request after another, so each can carry the voucher for the ones before it.
          for (const part of this.requests(mine.map(({ ask, seats }) => ({ seats, x: asks[ask].x })))) {
            const outs = await (part.every(({ seats }) => seats.every((seat) => others(seat, by))) ? this.callSoon(by, layer, part) : this.call(by, layer, part));
            for (const out of outs) given.push({ ...order[given.length], out, by });
          }
          return given;
        } catch (e) {
          if (e instanceof Caught) throw e;
          this.rest(by, e as Error);
          return [...given, ...await this.gather(layer, asks, order.slice(given.length), [...quiet, by], e as Error)];
        }
      }),
      ...empty.map(async ({ ask, seats }) => (await this.o.spare!(seats, asks[ask].x)).map((out, i) => ({ ask, seat: seats[i], out, by: null }))),
    ]);
    return [...own, ...parts.flat()];
  }

  /** One vector to the seats the gate picked, and their answers back in the order asked. Seats are numbered across the model. */
  experts = async (layer: number, seats: number[], x: Float64Array): Promise<Float64Array[]> => (await this.many(layer, [{ seats, x }]))[0];

  /** The same for several tokens at once. Every machine is asked at the same time, whatever number of them there are. */
  many = async (layer: number, asks: Ask[]): Promise<Float64Array[][]> => {
    const answers = await this.gather(layer, asks, asks.flatMap(({ seats }, ask) => seats.map((seat) => ({ ask, seat }))));
    answers.sort((p, q) => p.ask - q.ask || p.seat - q.seat); // not the order they arrived in, so a run can be repeated
    for (const a of answers) if (a.by && this.audit.has(a.seat) && !same(a.out, this.local(a.seat, asks[a.ask].x))) this.drop(a.by, a.seat, 'audit');

    const probation = this.o.probation ?? 0, checks = new Set<Answer>(), again = (a: Answer) => a.by !== null && (!!this.o.spare || this.awake(a.seat, a.by).length > 0);
    for (const a of answers) {
      if (a.by && !this.audit.has(a.seat) && (a.by.checked ?? 0) < probation && ![...checks].some((c) => c.by === a.by) && again(a)) checks.add(a);
    }
    if (this.random() < (this.o.crossCheck ?? 0)) {
      const shared = answers.filter((a) => !checks.has(a) && again(a));
      if (shared.length > 0) checks.add(shared[Math.floor(this.random() * shared.length)]);
    }
    for (const a of checks) {
      const by = a.by!, { x } = asks[a.ask];
      by.checked = (by.checked ?? 0) + 1;
      if (this.o.spare) { // this machine has every seat itself, so it needs no second holder to know who is right
        const [own] = await this.o.spare([a.seat], x);
        if (!same(a.out, own)) this.drop(by, a.seat, 'audit');
        continue;
      }
      const could = this.awake(a.seat, by);
      if (!could.length) { by.checked--; continue; } // nobody left to ask, so this one is still to be checked
      const second = this.pick(could);
      let b: Float64Array;
      try {
        [b] = await this.callSoon(second, layer, [{ seats: [a.seat], x }]);
      } catch (e) {
        if (e instanceof Caught) throw e;
        this.rest(second, e as Error);
        by.checked--;
        continue;
      }
      if (!same(a.out, b)) {
        const truth = this.audit.get(a.seat) ?? (this.o.fetchExpert ? await this.o.fetchExpert(a.seat) : undefined);
        if (!truth) throw new Error(`seat ${a.seat}: two holders disagree and there is no copy to settle it`);
        this.audit.set(a.seat, truth);
        this.drop(same(a.out, this.local(a.seat, x)) ? second : by, a.seat, 'second-opinion');
      }
    }
    const back = asks.map(({ seats }) => new Map(seats.map((s) => [s, null as Float64Array | null])));
    for (const a of answers) back[a.ask].set(a.seat, a.out);
    return asks.map(({ seats }, i) => seats.map((s) => back[i].get(s)!));
  };

  /** Whether somebody who may answer holds this seat. */
  holds(seat: number, but?: (r: Replica) => boolean) {
    return this.eligible(seat).some((r) => !but?.(r));
  }

  /**
   * Asks holders for answers this machine already has, and pays for them like any other. Seats of any layer go together. A
   * holder that says something else is settled by `truth`: whoever was wrong, the holder is only let go if it was the holder.
   * Machines `but` names are left alone, and one that doesn't answer is handed back instead of stopping the others.
   */
  async recheck(asks: { seat: number; x: Float64Array; known: Float64Array; same?: (by: Replica) => void }[], truth: (seat: number, x: Float64Array) => Promise<Float64Array>, but?: (r: Replica) => boolean) {
    const plan = new Map<Replica, typeof asks>(), out = { asked: 0, same: 0, caught: [] as { by: Replica; seat: number }[], ours: [] as number[], silent: [] as { by: Replica; why: string }[] };
    for (const a of asks) {
      const cands = this.eligible(a.seat).filter((r) => !but?.(r));
      if (!cands.length) continue;
      const r = this.pick(cands);
      plan.set(r, [...(plan.get(r) ?? []), a]);
    }
    await Promise.all([...plan].map(async ([by, mine]) => {
      let at = 0;
      try {
        for (const part of this.requests(mine.map((a) => ({ seats: [a.seat], x: a.x })))) for (const said of await this.call(by, -1, part)) {
          const { seat, x, known, same: agreed } = mine[at++];
          out.asked++;
          by.checked = (by.checked ?? 0) + 1;
          if (same(said, known)) { out.same++; agreed?.(by); continue; }
          if (same(said, await truth(seat, x))) { out.ours.push(seat); continue; }
          this.drop(by, seat, 'audit');
        }
      } catch (e) {
        if (e instanceof Caught) out.caught.push({ by, seat: e.seat });
        else out.silent.push({ by, why: (e as Error).message });
      }
    }));
    return out;
  }

  /** Finds machines that sat down since the last look, and what each one holds now. New ones start where `resume` leaves them. */
  async meet(reader: ChainReader, modelId: number, resume?: (fresh: Replica[]) => void | Promise<void>) {
    reader.forget(`nodes:${modelId}`);
    const now = await discover(reader, modelId), fresh = now.filter((r) => !this.o.replicas.some((had) => had.address.equals(r.address)));
    for (const had of this.o.replicas) { const r = now.find((n) => n.address.equals(had.address)); had.seats = r?.seats ?? new Set(); if (r) { had.endpoint = r.endpoint; had.nodeKey = r.nodeKey; } }
    await resume?.(fresh);
    this.o.replicas.push(...fresh);
    await this.refresh(reader, modelId);
  }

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

  /** Sends every honest seat a voucher for everything it is owed. One that can't be reached stays owed, and gets it the next time. */
  async settle(): Promise<void> {
    await Promise.all(
      this.o.replicas
        .filter((r) => !r.bad && this.owed(r) > r.paid && (this.shared.resting.get(r) ?? 0) <= Date.now())
        .map(async (r) => {
          const had = r.paid, headers = { 'x-quorum-tab': this.o.tab.toBase58(), 'x-quorum-voucher': this.voucher(r) };
          const res = await fetch(`${r.endpoint}/v1/pay`, { method: 'POST', headers, signal: AbortSignal.timeout(PAY_MS) }).catch((e: Error) => {
            r.paid = had;
            this.rest(r, e);
            throw new Error(`${r.label}: could not be paid yet (${e.message})`);
          });
          if (!res.ok) throw new Error(`${r.label}: payment refused (${res.status})`);
        }),
    );
  }

  /**
   * Feed a prompt and generate `n` tokens. If a seat is caught, this machine goes back to the first step that seat
   * touched and computes from there without it. A step is one token, or as much of the prompt as the model reads at once.
   * Words that were guessed right are steps of their own that took no time.
   */
  async drive<T extends { next: number; /** What follows by itself, without another step. */ then?: T[] }, Mark>(prompt: number[], n: number, m: Machine<T, Mark>, onStep?: (t: T, i: number, ms: number) => void) {
    const most = m.most ?? 1, inputs: number[][] = Array.from({ length: Math.ceil(prompt.length / most) }, (_, k) => prompt.slice(k * most, (k + 1) * most));
    const reads = inputs.length;
    let total = reads + n - 1;
    const before: Mark[] = [];
    const touched: Set<Replica>[] = [];
    const traces: T[] = [];
    let rewinds = 0;
    for (let i = 0; i < total; ) {
      before[i] = m.mark();
      this.touched = new Set();
      const t0 = performance.now();
      try {
        const guesses = i >= reads && m.ahead ? await m.ahead.guess(traces.slice(reads - 1).map((t) => t.next), total - i - 1) : [];
        const said = guesses.length ? await m.ahead!.step([...inputs[i], ...guesses]) : [await m.step(inputs[i], i + 1 >= reads)];
        for (const r of this.shared.caught.keys()) if (this.touched.has(r) || touched.some((set) => set?.has(r))) this.honest(r);
        const ms = performance.now() - t0, wrong = guesses.findIndex((g, k) => g !== said[k].next || m.stop?.(g)), right = wrong < 0 ? guesses.length : wrong;
        if (guesses.length) m.ahead!.keep(before[i], right + 1);
        if (i >= reads) m.ahead?.learn?.(guesses.length, right);
        for (const [k, t] of [...said.slice(0, right + 1), ...(said[right].then ?? [])].entries()) {
          traces[i] = t;
          touched[i] = this.touched;
          if (i + 1 >= reads) { inputs[i + 1] = [t.next]; if (m.stop?.(t.next)) total = i + 1; }
          onStep?.(t, i, k ? 0 : ms);
          i++;
        }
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
    return { tokens: traces.slice(reads - 1).map((t) => t.next), traces, rewinds };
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
    nodeKey: f.node.nodeKey,
    endpoint: f.node.endpoint.replace(/\/$/, ''),
    seats: new Set(seatsOf(f.node.seats)),
    frontCount: f.node.frontCount,
    holdings: held ? held[i] : null,
    label: labels?.get(f.address.toBase58()) ?? f.address.toBase58().slice(0, 6),
    calls: 0n,
    paid: 0n,
  }));
}
