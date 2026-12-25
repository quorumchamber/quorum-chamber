// A second look at a floor's answers. The floor's own machines answer first and nobody waits for anything here: when a
// layer is done, a share of its calls goes out again to holders of the same seats, who are paid for each one. Their answer
// has to be the same bytes. The words never go along, only the vector a seat works on. `openSecond` is for the live demo's
// model; src/glm/machine.ts opens the same house over a GLM.
import { Keypair, type PublicKey } from '@solana/web3.js';
import { bitmapLen, bitsOf } from '../chain/program.ts';
import { maskRpc, type ChainReader } from '../chain/reader.ts';
import { keepCalls, recallCalls } from '../floor/carry.ts';
import { SeatPool, type Replica, type Wire } from '../floor/pool.ts';
import { signer } from '../keys.ts';
import { holderRateBp, owedMicro } from '../pricing.ts';
import type { Held } from '../seat/key.ts';
import { Arena, type QBatch } from './arena.ts';
import { moeVector, moeWire, type MoeRuntime } from './holder.ts';
import type { History } from './history.ts';
import { LocalExperts, seatCount, type ExpertJob, type MoeConfig } from './moe.ts';
import type { TensorSource } from './source.ts';

export type SecondOptions<Copy = MoeRuntime> = {
  pool: SeatPool<Copy>;
  /** The part of the calls that may go out again, 0 to 1. */
  share: number;
  /** Computes one answer from a copy of the seat's published weights, when a holder and the demo disagree. */
  truth: (seat: number, x: Float64Array) => Promise<Float64Array>;
  /** The most the holders may be paid in a day, in millionths of a dollar. */
  dailyMicro: bigint;
  /** What an earlier process already paid today, so a restart doesn't start the day's money over. */
  earlierMicro?: bigint;
  /** For a process that can start again at any hour: at least the part of the day that is over counts as spent. */
  midday?: boolean;
  /** The most that may be signed for in all: what the tab was filled with. */
  limitMicro?: () => bigint;
  /** Calls kept waiting at most, 12 KB each. What doesn't fit is let go. */
  most?: number;
  random?: () => number;
  now?: () => number;
  onTrouble?: (line: string) => void;
};

const DAY = 86_400_000;
/** Calls sent together. */
const AT_ONCE = 64;
/** How long a machine that didn't answer is left alone. */
const REST_MS = 60_000;

/** The vector is put in the shape it travels in only when it is sent. */
type Waiting = { seat: number; x: () => Float64Array; known: ArrayLike<number>; looked?: Map<string, number> };

export class SecondLook<Copy = MoeRuntime> {
  asked = 0;
  same = 0;
  caught = 0;
  private readonly line: Waiting[] = [];
  /** Machines that didn't answer: when to ask again, when it began, and how many answers they had given by then. */
  private readonly quiet = new Map<Replica, { until: number; since: number; answers: number }>();
  private running: Promise<void> | null = null;
  private day: number;
  private askedToday = 0n;
  /** Paid today before this process, and what counts as gone for it. Both last until midnight UTC. */
  private earlier: bigint;
  private gone: bigint;

  constructor(readonly o: SecondOptions<Copy>) {
    const now = this.now(), over = o.midday ? (o.dailyMicro * BigInt(now % DAY)) / BigInt(DAY) : 0n;
    this.day = Math.floor(now / DAY);
    this.earlier = o.earlierMicro ?? 0n;
    this.gone = over > this.earlier ? over : this.earlier;
  }

  private now = () => (this.o.now ?? Date.now)();
  /** True while a machine that didn't answer is left alone. */
  away = (r: Replica) => (this.quiet.get(r)?.until ?? 0) > this.now();
  /** How long a machine has been out of reach, in ms. It is asked again every minute, and stays on this list until it answers. */
  quietMs = (r: Replica) => { const q = this.quiet.get(r); return q && q.answers === (r.checked ?? 0) ? this.now() - q.since : null; };

  /** What the holders earned today from this process alone. */
  private get here(): bigint {
    const day = Math.floor(this.now() / DAY);
    if (day !== this.day) { this.day = day; this.askedToday = this.earlier = this.gone = 0n; }
    const { pricePerMCalls, rateBp } = this.o.pool.o;
    return owedMicro(this.askedToday, pricePerMCalls, rateBp);
  }

  /** What the holders earned since midnight UTC. */
  get today(): bigint {
    return this.here + this.earlier;
  }

  /** What the holders earned on this tab in all. */
  get signed(): bigint {
    return this.o.pool.replicas.reduce((n, r) => n + this.o.pool.owed(r), 0n);
  }

  /** Micro USDC a call. */
  get price(): number {
    return Number(this.o.pool.o.pricePerMCalls) / 1e6;
  }

  /** True once the day's money or the tab's is gone. */
  get spent(): boolean {
    return this.here + this.gone >= this.o.dailyMicro || this.signed >= (this.o.limitMicro?.() ?? this.signed + 1n);
  }

  /** Seats a holder answers for now, and seats whose machine went quiet and may be asked again. */
  reach(): { here: number; back: number } {
    const here = new Set<number>(), back = new Set<number>();
    for (const r of this.o.pool.replicas) if (!r.bad && !r.unseated && !this.away(r)) r.seats.forEach((s) => (this.quietMs(r) === null ? here : back).add(s));
    return { here: here.size, back: back.size };
  }

  /** Takes note of a finished layer. Costs the conversation a copy of the vectors it picks and nothing else. */
  note = (x: QBatch, jobs: ExpertJob[], outs: Float32Array[], t?: { looked: Map<string, number> }) => {
    jobs.forEach(({ seat, tok }, i) => this.pick(seat, () => {
      const one: QBatch = { q: x.q.slice(tok * x.n, (tok + 1) * x.n), scale: Float64Array.of(x.scale[tok]), t: 1, n: x.n };
      return { seat, x: () => moeVector(one, 0), known: outs[i].slice(), looked: t?.looked };
    }));
    this.go();
  };

  /** The same for one vector and the seats that answered it. Neither is changed by anybody afterwards, so nothing is copied. */
  seen = (seats: number[], x: Float64Array, outs: Float64Array[]) => {
    seats.forEach((seat, i) => this.pick(seat, () => ({ seat, x: () => x, known: outs[i] })));
    this.go();
  };

  private pick(seat: number, keep: () => Waiting) {
    const { pool, share, random = Math.random, most = 2_000 } = this.o;
    if (this.line.length < most && random() < share && pool.holds(seat, this.away)) this.line.push(keep());
  }

  private go() {
    if (this.line.length && !this.running) this.running = this.run().finally(() => { this.running = null; });
  }

  /** Resolves when nothing is waiting. */
  async done() {
    while (this.running) await this.running;
  }

  private async run() {
    await new Promise((go) => setImmediate(go));
    while (this.line.length) {
      if (this.spent) { this.line.length = 0; break; }
      const some = this.line.splice(0, AT_ONCE).map((w) => ({ seat: w.seat, x: w.x(), known: Float64Array.from(w.known), same: w.looked && ((by: Replica) => { const who = by.authority.toBase58(); w.looked!.set(who, (w.looked!.get(who) ?? 0) + 1); }) }));
      const r = await this.o.pool.recheck(some, this.o.truth, this.away);
      this.asked += r.asked;
      this.askedToday += BigInt(r.asked);
      this.same += r.same;
      this.caught += r.caught.length;
      for (const { by, why } of r.silent) {
        const now = this.now(), gone = this.quietMs(by);
        this.quiet.set(by, { until: now + REST_MS, since: now - (gone ?? 0), answers: by.checked ?? 0 });
        if (gone === null) this.o.onTrouble?.(`${by.label}: ${why}`);
      }
      for (const { by, seat } of r.caught) this.o.onTrouble?.(`${by.label} answered seat ${seat} wrong`);
      for (const seat of r.ours) this.o.onTrouble?.(`a holder was right about seat ${seat} and the demo's own machine was not`);
    }
    // Nothing stays owed between conversations, so a restart loses nobody a call.
    await this.o.pool.settle().catch((e: Error) => this.o.onTrouble?.(e.message));
  }
}

export type HouseOptions = Pick<SecondOptions, 'share' | 'dailyMicro' | 'midday' | 'onTrouble'> & {
  reader: ChainReader;
  /** The model on chain whose seats look again. */
  model: number;
  /** The tab holders are paid from, and the key that signs for it. */
  tab: PublicKey;
  session: Uint8Array;
  creditMicro?: bigint;
  /** Micro USDC per million calls, when the house pays more than the program's price. Changing it needs a new tab. */
  pricePerMCalls?: bigint;
  /** What an earlier floor signed on this tab, for the machines that are away when this one starts. */
  before?: History['second'];
};

/** What differs from one model to the next: how a vector travels, who is right when two answers differ, and how many seats there are. */
export type HouseModel<Copy> = { wire: Wire<Copy>; truth: SecondOptions<Copy>['truth']; seats: number; perLayer: number };

/** The live demo's model behind a house. */
export const openSecond = ({ c, source, ...o }: HouseOptions & { c: MoeConfig; source: TensorSource }) => openHouse<MoeRuntime>({
  wire: moeWire(c), seats: seatCount(c), perLayer: c.experts,
  truth: async (seat, x) => {
    const own = new LocalExperts(new Arena({ scratchInBytes: 1 << 16, scratchOutBytes: 1 << 16 }), c);
    await own.load(source, [seat]);
    return Float64Array.from(own.answer({ q: Int16Array.from(x.subarray(1)), scale: Float64Array.of(x[0]), t: 1, n: c.hidden }, [{ seat, tok: 0 }])[0]);
  },
}, o);

export type House<Copy = MoeRuntime> = Awaited<ReturnType<typeof openHouse<Copy>>>;
/** The second look on a real tab: finds the holders of the model on chain, and goes on from what it signed before. */
export async function openHouse<Copy>({ wire, truth, seats, perLayer }: HouseModel<Copy>, o: HouseOptions) {
  const { reader, model, tab } = o, key = Keypair.fromSecretKey(o.session), [cfg, account] = await Promise.all([reader.config(), reader.tab(tab)]);
  if (!account || account.closingAt !== 0n) throw new Error('the house tab is not open');
  if (!account.sessionKey.equals(key.publicKey)) throw new Error('that key does not sign for the house tab');
  const rateBp = holderRateBp(cfg, (await reader.holding(account.payer)) ?? 0n);
  // The house may pay more than the program's price, never less: a seat stops answering when it is owed.
  const price = o.pricePerMCalls && o.pricePerMCalls > cfg.pricePerMCalls ? o.pricePerMCalls : cfg.pricePerMCalls;
  const pool = new SeatPool<Copy>({ wire, tab, sign: signer(o.session), pricePerMCalls: price, rateBp: price === cfg.pricePerMCalls ? rateBp : 0, creditMicro: o.creditMicro ?? 20_000n, replicas: [] });
  // A cent is left over, for the calls that are under way when the tab runs out.
  let limit = account.deposit - 10_000n, cashed = new Map<string, bigint>(), left = account.paid;
  const before = o.before?.tab === tab.toBase58() ? o.before : undefined;
  const paidToday = before?.today?.day === Math.floor(Date.now() / DAY) ? BigInt(before.today.micro) : 0n;
  const look = new SecondLook<Copy>({ pool, truth, share: o.share, dailyMicro: o.dailyMicro, midday: o.midday, earlierMicro: paidToday, limitMicro: () => limit, onTrouble: o.onTrouble });
  if (before) { look.asked = before.asked; look.same = before.same; }
  const meet = async () => {
    const t = await reader.tab(tab);
    limit = t && t.closingAt === 0n ? t.deposit - 10_000n : 0n;
    await pool.meet(reader, model, async (fresh) => {
      await recallCalls(fresh, tab, key.publicKey, (r, calls) => pool.owed(r, calls));
      keepCalls(fresh, before?.calls, (r, calls) => pool.owed(r, calls));
    });
    const some = pool.replicas.filter((r) => r.paid > 0n), sums = await reader.cashed(tab, some.map((r) => r.address), key.publicKey);
    cashed = new Map(some.map((r, i) => [r.address.toBase58(), sums[i]]));
    if (t) left = t.paid;
  };
  await meet();
  /** What the page shows: who looks again, how often, and what they earned on this tab so far. */
  const view = () => {
    const holders = pool.replicas.filter((r) => !r.bad && !r.unseated && r.seats.size);
    return {
      model, tab: tab.toBase58(), share: o.share, pricePerMCalls: price.toString(), dailyMicro: o.dailyMicro.toString(), todayMicro: look.today.toString(), asked: look.asked, same: look.same, caught: look.caught,
      holders: holders.length, seats: new Set(holders.flatMap((r) => [...r.seats])).size, paidMicro: pool.replicas.reduce((n, r) => n + r.paid, 0n).toString(),
    };
  };
  /** Who holds which seats, what each one was signed for, and what it has already cashed in on chain as of the last look. */
  const who = () => ({
    model, tab: tab.toBase58(), seats, perLayer, paidMicro: left.toString(),
    holders: pool.replicas.filter((r) => !r.bad && r.seats.size).map((r) => ({ r, quietMs: look.quietMs(r) })).map(({ r, quietMs }) => ({
      wallet: r.authority.toBase58(), node: r.address.toBase58(), map: bitsOf(r.seats, bitmapLen(seats)).toString('base64'), count: r.seats.size,
      calls: r.calls.toString(), signedMicro: r.paid.toString(), cashedMicro: (cashed.get(r.address.toBase58()) ?? 0n).toString(),
      state: r.unseated ? 'short' as const : quietMs !== null ? 'away' as const : 'here' as const, quietMs,
    })).sort((a, b) => b.count - a.count),
  });
  /** Whose seats this machine serves, for a key it signed: src/seat/key.ts. */
  const behind = (machine: string): Held | null => {
    const r = pool.replicas.find((x) => !x.bad && x.seats.size && x.nodeKey?.toBase58() === machine);
    return r ? { wallet: r.authority.toBase58(), seats: r.seats.size, short: !!r.unseated, quietMs: look.quietMs(r) } : null;
  };
  return { look, pool, meet, view, who, behind, close: () => pool.close() };
}

/** How often the chain is asked who holds seats now, about six reads each time. A seat served from a terminal waits this long at most for its first call. */
const MEET_MS = 180_000;
/** While somebody looks at who holds the seats, the chain is read again this often. Sooner when a wallet that just claimed asks for itself. */
const LOOK_MS = 120_000, CLAIMED_MS = 30_000;

/** Opens a house, and goes round the chain for holders who sat down since. The floor answers either way, so trouble here only waits for the next round. */
export class Rounds<Copy = MoeRuntime> {
  house: House<Copy> | null = null;
  private met = 0;
  private busy = false;
  private next: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly open: () => Promise<House<Copy>>, private readonly opened: (h: House<Copy>) => void = () => {}) {}

  async go() {
    if (this.busy) return;
    if (this.next) clearTimeout(this.next);
    this.busy = true;
    this.met = Date.now();
    try {
      if (this.house) await this.house.meet();
      else this.opened(this.house = await this.open());
    } catch (e) {
      console.error('second look:', maskRpc((e as Error).message));
    }
    this.busy = false;
    this.next = setTimeout(() => void this.go(), MEET_MS);
    this.next.unref();
  }

  /** Who holds the model. Answers with what is known and looks at the chain again behind it. */
  seated(wallet: string | null) {
    const v = this.house?.who();
    if (!v) return null;
    const waits = wallet !== null && !v.holders.some((h) => h.wallet === wallet), age = Date.now() - this.met;
    if (age > (waits ? CLAIMED_MS : LOOK_MS)) void this.go();
    return { ...v, ageMs: age };
  }

  /** Whose seats a machine serves. One that isn't known yet may have claimed a moment ago, so the chain is asked again. */
  behind(machine: string): Held | null {
    const held = this.house?.behind(machine) ?? null;
    if (!held && this.house && Date.now() - this.met > CLAIMED_MS) void this.go();
    return held;
  }

  close() {
    if (this.next) clearTimeout(this.next);
    this.house?.close();
  }
}
