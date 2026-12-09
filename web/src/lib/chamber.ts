// The chamber, in a browser tab. The same toy model the rehearsal ran on a local validator, with the same six holders
// and the same seat lists; the seats answer from memory instead of over HTTP. Nothing here is simulated in the maths:
// the floor routes, the seats compute, the floor adds the answers in a fixed order, and the result is compared with
// one machine computing everything.
import {
  TOY, copyState, expertWeights, ffn, floorWeights, freshState, step, toBytes,
  type ExpertWeights, type Experts, type Floor, type State, type StepTrace,
} from './toy';

export type Holder = {
  label: string;
  seats: Set<number>;
  holdings: number;
  liar: boolean;
  calls: number;
  checked: number;
  lies: number;
  dropped: string | null;
};

export type ChamberEvent =
  | { kind: 'call'; holder: string; layer: number; seats: number[] }
  | { kind: 'check'; holder: string; second: string; seat: number; agree: boolean; why: 'probation' | 'random' }
  | { kind: 'caught'; holder: string; seat: number }
  | { kind: 'rewind'; from: number; to: number; holder: string };

class Caught extends Error {
  constructor(readonly holder: Holder, readonly seat: number) {
    super(`${holder.label} answered seat ${seat} wrong`);
  }
}

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const same = (a: Float64Array, b: Float64Array) => {
  const x = toBytes(a), y = toBytes(b);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
};

let floorCache: Floor | null = null;
const weightCache = new Map<number, ExpertWeights>();
export const floor = () => (floorCache ??= floorWeights(TOY));
const weights = (seat: number) => {
  let w = weightCache.get(seat);
  if (!w) weightCache.set(seat, (w = expertWeights(TOY, seat)));
  return w;
};
const compute = (seat: number, xn: Float64Array) => ffn(weights(seat), xn, TOY.hidden, TOY.inter);

/** A liar that keeps the shape of an answer and changes its bits: the cheapest lie a seat could tell. */
function lie(out: Float64Array, seat: number) {
  const y = Float64Array.from(out);
  for (let i = 0; i < y.length; i += 7) y[i] = y[i] * 0.97 + ((seat % 5) - 2) * 1e-3;
  return y;
}

export type ChamberOptions = {
  holders: { label: string; seats: number[]; holdings: number; liar?: boolean }[];
  probation?: number;
  crossCheck?: number;
  /** A liar that answers honestly until it is trusted, then lies: the hard case, caught by a random check. */
  patientLiar?: boolean;
  seed?: number;
  onEvent?: (e: ChamberEvent) => void;
};

export class Chamber {
  readonly holders: Holder[];
  private random: () => number;
  private touched = new Set<Holder>();
  private probation: number;
  private crossCheck: number;

  constructor(private o: ChamberOptions) {
    this.holders = o.holders.map((h) => ({ label: h.label, seats: new Set(h.seats), holdings: h.holdings, liar: !!h.liar, calls: 0, checked: 0, lies: 0, dropped: null }));
    this.random = seeded(o.seed ?? 7);
    this.probation = o.probation ?? 3;
    this.crossCheck = o.crossCheck ?? 0.25;
  }

  private eligible(seat: number, except?: Holder) {
    return this.holders.filter((h) => h !== except && !h.dropped && h.seats.has(seat));
  }

  private pick(cands: Holder[]) {
    const total = cands.reduce((a, h) => a + h.holdings, 0);
    let x = this.random() * total;
    for (const h of cands) if ((x -= h.holdings) < 0) return h;
    return cands[cands.length - 1];
  }

  private answer(h: Holder, seat: number, xn: Float64Array) {
    h.calls++;
    this.touched.add(h);
    const honest = compute(seat, xn);
    const lying = h.liar && (!this.o.patientLiar || h.checked >= this.probation);
    if (!lying) return honest;
    h.lies++;
    return lie(honest, seat);
  }

  experts: Experts = async (layer, seats, xn) => {
    const answers = new Map<number, { out: Float64Array; by: Holder }>();
    const byHolder = new Map<Holder, number[]>();
    for (const s of seats) {
      const cands = this.eligible(s);
      if (cands.length === 0) throw new Error(`no seated holder for seat ${s}`);
      const h = this.pick(cands);
      byHolder.set(h, [...(byHolder.get(h) ?? []), s]);
      answers.set(s, { out: this.answer(h, s, xn), by: h });
    }
    for (const [h, ss] of byHolder) this.o.onEvent?.({ kind: 'call', holder: h.label, layer, seats: ss });

    const checks = new Map<number, { by: Holder; why: 'probation' | 'random' }>();
    for (const [s, a] of answers) {
      if (a.by.checked < this.probation && !checks.has(s) && ![...checks.values()].some((c) => c.by === a.by) && this.eligible(s, a.by).length > 0) checks.set(s, { by: a.by, why: 'probation' });
    }
    if (this.random() < this.crossCheck) {
      const open = [...answers].filter(([s, a]) => !checks.has(s) && this.eligible(s, a.by).length > 0);
      if (open.length > 0) {
        const [s, a] = open[Math.floor(this.random() * open.length)];
        checks.set(s, { by: a.by, why: 'random' });
      }
    }
    for (const [s, { by, why }] of checks) {
      const second = this.pick(this.eligible(s, by));
      const b = this.answer(second, s, xn);
      by.checked++;
      const agree = same(answers.get(s)!.out, b);
      this.o.onEvent?.({ kind: 'check', holder: by.label, second: second.label, seat: s, agree, why });
      if (!agree) {
        const truth = compute(s, xn);
        const wrong = same(answers.get(s)!.out, truth) ? second : by;
        wrong.dropped = `answered seat ${s} wrong`;
        this.o.onEvent?.({ kind: 'caught', holder: wrong.label, seat: s });
        throw new Caught(wrong, s);
      }
    }
    return seats.map((s) => answers.get(s)!.out);
  };

  /** Generates `n` tokens after the prompt; a caught seat sends the floor back to the first token it touched. */
  async generate(prompt: number[], n: number, onStep?: (t: StepTrace, i: number, holders: Set<Holder>) => void | Promise<void>) {
    const total = prompt.length + n - 1;
    const inputs = [prompt[0] ?? 0];
    const before: State[] = [];
    const touched: Set<Holder>[] = [];
    const traces: StepTrace[] = [];
    let state = freshState(TOY);
    let rewinds = 0;
    for (let i = 0; i < total; ) {
      before[i] = copyState(state);
      this.touched = new Set();
      try {
        const t = await step(floor(), state, inputs[i], this.experts);
        traces[i] = t;
        touched[i] = this.touched;
        inputs[i + 1] = i + 1 < prompt.length ? prompt[i + 1] : t.next;
        await onStep?.(t, i, this.touched);
        i++;
      } catch (err) {
        if (!(err instanceof Caught)) throw err;
        let j = touched.findIndex((set, k) => k < i && set?.has(err.holder));
        if (j === -1) j = i;
        this.o.onEvent?.({ kind: 'rewind', from: i, to: j, holder: err.holder.label });
        state = copyState(before[j]);
        traces.length = j;
        touched.length = j;
        i = j;
        if (++rewinds > 16) throw new Error('too many seats caught in one run');
      }
    }
    return { tokens: traces.slice(prompt.length - 1).map((t) => t.next), traces, rewinds };
  }
}

/** One machine holding every expert: the reference the chamber has to match. */
export const oneMachine: Experts = async (_layer, seats, xn) => seats.map((s) => compute(s, xn));
