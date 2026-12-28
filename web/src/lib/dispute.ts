// Two computers answered the same GLM-5.2 expert call and their answers differ. What each one signs, where they part, and what
// onchain/src/judge.rs needs to say which is right. The page runs it on the program's own file (sbpf.ts); node/devtools/referee.ts
// runs the same disputes on a validator.
import { silu } from './exp.ts';
import { layOut, run, type Program } from './sbpf.ts';
import { sha256 } from './sha256.ts';
import { HIDDEN, INTER, matrixBytes, squeeze } from './trial.ts';

export const SEATS = 19_200, SEAT = 7_231, PIECE = 960;
const BLOCK = 64, LEAF = 64, STATE = 128 + 2 * 128;
/** Bytes of an account that holds a dispute: who signed what, then the evidence. */
export const DISPUTE = STATE + 21_504;

export const bytesOf = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
export const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
export const u16 = (n: number) => Uint8Array.of(n, n >> 8), u32 = (n: number) => Uint8Array.of(n, n >> 8, n >> 16, n >> 24);
const text = (s: string) => new TextEncoder().encode(s);
const same = (a: Uint8Array, b: Uint8Array) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return a.length === b.length; };

type Tree = { root: Uint8Array; proof: (i: number) => Uint8Array };
/** A Merkle tree; an odd last one is paired with itself. */
function tree(leaves: Uint8Array[]): Tree {
  const levels = [leaves], one = Uint8Array.of(1);
  for (let now = leaves; now.length > 1; levels.push(now)) now = Array.from({ length: Math.ceil(now.length / 2) }, (_, i) => sha256(one, now[2 * i], now[2 * i + 1] ?? now[2 * i]));
  return { root: levels.at(-1)![0], proof: (i) => join(...levels.slice(0, -1).map((l, d) => l[(i >> d) ^ 1] ?? l[i >> d])) };
}
const pages = (b: Uint8Array) => tree(Array.from({ length: b.length / LEAF }, (_, i) => sha256(Uint8Array.of(0), u32(i), b.subarray(i * LEAF, (i + 1) * LEAF))));

/** Rows, inputs of a row, and where the matrix starts in a seat: gate, up, down. */
export const MATRICES = [[INTER, HIDDEN, 0], [INTER, HIDDEN, matrixBytes(INTER, HIDDEN)], [HIDDEN, INTER, 2 * matrixBytes(INTER, HIDDEN)]] as const;
/** A row's weights, scales and unit, wherever they lie in the seat. */
function rowOf(seat: Uint8Array, m: number, r: number): Uint8Array {
  const [rows, cols, at] = MATRICES[m], w = cols / 2, s = (cols / BLOCK) * 2, scales = at + rows * w, units = scales + rows * s;
  return join(seat.subarray(at + r * w, at + (r + 1) * w), seat.subarray(scales + r * s, scales + (r + 1) * s), seat.subarray(units + r * 4, units + r * 4 + 4));
}

/** A model as the chain would know it: one fingerprint over every row of every seat. Only one seat is really here. */
export class Model {
  private readonly rows: Tree;
  private readonly seats: Tree;
  constructor(readonly seat: Uint8Array) {
    const name = text('quorum/row/1'), number = u32(SEAT);
    this.rows = tree(MATRICES.flatMap(([n], m) => Array.from({ length: n }, (_, r) => sha256(name, number, Uint8Array.of(m), u16(r), rowOf(seat, m, r)))));
    this.seats = tree(Array.from({ length: SEATS }, (_, s) => (s === SEAT ? this.rows.root : sha256(text('another seat'), u32(s)))));
  }
  get root() { return this.seats.root; }
  /** One row, and the way from it up to the model's fingerprint. A cheat may show a row of `other` weights in its place. */
  row = (m: number, r: number, other = this.seat) => join(rowOf(other, m, r), this.rows.proof(m * INTER + r), this.seats.proof(SEAT));
}

export type Input = { q: Int16Array; scale: number };
/** What a call leaves behind on the way: the middle, the middle in whole numbers (its scale first), the answer. */
export type Run = { mixed: Uint8Array; mid: Uint8Array; out: Uint8Array };

/** Plain arithmetic: whole numbers all the way through a row, so nothing is rounded before its end. */
function times(seat: Uint8Array, m: number, x: Input): Float64Array {
  const [rows, cols, at] = MATRICES[m], { q } = x, w = at, s = at + (rows * cols) / 2, u = s + (rows * cols * 2) / BLOCK, view = new DataView(seat.buffer, seat.byteOffset), out = new Float64Array(rows);
  for (let r = 0, a = w, b = s; r < rows; r++) {
    let sum = 0;
    for (let o = 0; o < cols; o += BLOCK, b += 2) {
      let part = 0;
      // Sixteen weights lie in the lower halves of sixteen bytes, the next sixteen in the upper.
      for (let c = o; c < o + BLOCK; c += 32) for (let i = c; i < c + 16; i++, a++) part += ((seat[a] << 28) >> 28) * q[i] + ((seat[a] << 24) >> 28) * q[i + 16];
      sum += part * (seat[b] | (seat[b + 1] << 8));
    }
    out[r] = sum * view.getFloat32(u + r * 4, true) * x.scale;
  }
  return out;
}
export function work(seat: Uint8Array, x: Input, round: (mixed: Float64Array) => Input = squeeze): Run {
  const g = times(seat, 0, x), u = times(seat, 1, x), mixed = g.map((v, i) => silu(v) * u[i]), mid = round(mixed), head = new Uint8Array(LEAF);
  new DataView(head.buffer).setFloat64(0, mid.scale, true);
  return { mixed: bytesOf(mixed), mid: join(head, bytesOf(mid.q)), out: bytesOf(Float32Array.from(times(seat, 2, mid))) };
}
/** The three fingerprints a machine signs. */
export const signs = (r: Run) => join(pages(r.mixed).root, pages(r.mid).root, pages(r.out).root);

export type Parted = { /** 1 the middle, 2 its rounding, 3 the answer. */ step: 1 | 2 | 3; /** The first number they don't share there. */ at: number };
export function parted(a: Run, b: Run): Parted | null {
  const first = (p: Uint8Array, q: Uint8Array, size: number) => { for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return Math.floor(i / size); return -1; };
  const mixed = first(a.mixed, b.mixed, 8);
  if (mixed >= 0) return { step: 1, at: mixed };
  if (!same(a.mid.subarray(0, 8), b.mid.subarray(0, 8))) return { step: 2, at: 0 };
  const mid = first(a.mid.subarray(LEAF), b.mid.subarray(LEAF), 2), out = first(a.out, b.out, 4);
  return mid >= 0 ? { step: 2, at: mid + 1 } : out >= 0 ? { step: 3, at: out } : null;
}

export const asked = (x: Input) => join(bytesOf(Float64Array.of(x.scale)), bytesOf(x.q));
/** All the program needs to do the one row itself. */
export function evidence(model: Model, question: Uint8Array, a: Run, b: Run, { step, at }: Parted, shown = model.seat): Uint8Array {
  const open = (list: Uint8Array, page: number) => join(list.subarray(page * LEAF, (page + 1) * LEAF), pages(list).proof(page));
  if (step === 1) return join(question, open(a.mixed, at >> 3), open(b.mixed, at >> 3), model.row(0, at, shown), model.row(1, at, shown));
  if (step === 2) return join(a.mixed, ...[a, b].map((r) => open(r.mid, at === 0 ? 0 : 1 + ((at - 1) >> 5))));
  return join(a.mid, open(a.out, at >> 4), open(b.out, at >> 4), model.row(2, at, shown));
}

/** What the program is told, one instruction each. */
export const tell = {
  /** Goes in one transaction with the making of the account: whoever opens it is the one its deposit goes back to. */
  open: (model: Model, question: Uint8Array, sides: readonly [Uint8Array, Uint8Array]) => join(Uint8Array.of(20), model.root, u32(SEAT), sha256(question), ...sides),
  sign: (side: 0 | 1, r: Run) => join(Uint8Array.of(21, side), signs(r)),
  hand: (proof: Uint8Array) => Array.from({ length: Math.ceil(proof.length / PIECE) }, (_, i) => join(Uint8Array.of(22), u16(i * PIECE), proof.subarray(i * PIECE, (i + 1) * PIECE))),
  judge: ({ step, at }: Parted) => join(Uint8Array.of(23, step), u16(at)),
  /** The other side never signed. */
  late: () => Uint8Array.of(24),
  close: () => Uint8Array.of(25),
};

/** The account of one dispute, and the program file at work on it, here instead of on a chain. */
export class Court {
  data = new Uint8Array(DISPUTE);
  /** What every instruction so far has used. */
  units: number[] = [];
  /** What the chain's clock says. */
  slot = 1;
  constructor(private readonly program: Program, private readonly id = sha256(text('the bench program')), private readonly key = sha256(text('a dispute'))) {}
  /** Sends one instruction. Returns the program's error number, 0 for none; only then does the account change. */
  send(ix: Uint8Array, signer?: Uint8Array): number {
    const accounts = [{ key: this.key, owner: this.id, data: this.data, writable: true }, ...(signer ? [{ key: signer, owner: new Uint8Array(32), data: new Uint8Array(0), signer: true }] : [])];
    const { input, at } = layOut(accounts, ix, this.id), { code, units } = run(this.program, input, this.slot);
    this.units.push(units);
    if (code === 0) this.data = input.slice(at[0], at[0] + DISPUTE);
    return code;
  }
  /** 1 or 2 for the side that was right, 3 for neither, 0 for no verdict yet. */
  get verdict() { return this.data[8]; }
}
export const SIDES = [sha256(text('one machine')), sha256(text('another machine'))] as const, OPENER = sha256(text('whoever opens it'));

/** From two answers to a verdict. `null` when the answers are the same: nothing to judge. */
export function settle(program: Program, model: Model, x: Input, a: Run, b: Run, { shown, spoil }: { /** Weights to show for the model's. */ shown?: Uint8Array; spoil?: (proof: Uint8Array) => void } = {}) {
  const where = parted(a, b);
  if (!where) return null;
  const question = asked(x), proof = evidence(model, question, a, b, where, shown), court = new Court(program);
  spoil?.(proof);
  const setup = [court.send(tell.open(model, question, SIDES), OPENER), court.send(tell.sign(0, a), SIDES[0]), court.send(tell.sign(1, b), SIDES[1]), ...tell.hand(proof).map((p) => court.send(p, OPENER))];
  if (setup.some(Boolean)) throw new Error(`the program said ${setup.find(Boolean)}`);
  const refused = court.send(tell.judge(where));
  return { ...where, verdict: court.verdict, refused, bytes: proof.length, transactions: court.units.length, judge: court.units.at(-1)!, all: court.units.reduce((p, n) => p + n, 0) };
}

/** Ways to answer wrong. Each gives what the machine would have signed. */
export const LIES = {
  /** Keeps every weight in 2 bits instead of 4, and half the memory. */
  bits: (seat: Uint8Array, x: Input) => work(narrowed(seat, (v) => (v < 0 ? -1 : 1) * (Math.abs(v) >= 4 ? 6 : 2)), x),
  /** Cuts the middle off where it should round it. */
  round: (seat: Uint8Array, x: Input) => work(seat, x, (mixed) => { const { q, scale } = squeeze(mixed); return { q: q.map((_, i) => Math.trunc(mixed[i] / scale)), scale }; }),
  /** Does all the work, then writes down one number of 6,144 a last digit off. */
  nudge: (seat: Uint8Array, x: Input, at = 4_321) => {
    const honest = work(seat, x), out = honest.out.slice(), bits = new Int32Array(out.buffer);
    bits[at] += 1;
    return { ...honest, out };
  },
  /** One weight of 37,748,736 a step off. */
  weight: (seat: Uint8Array, x: Input, at = 20_000_000) => work(stepped(seat, at).seat, x),
};
/** The seat with one weight a step off. */
export function stepped(seat: Uint8Array, at: number): { seat: Uint8Array; from: number; to: number } {
  const b = seat.slice(), [i, high] = weightAt(at), from = high ? (b[i] << 24) >> 28 : (b[i] << 28) >> 28, to = from === 7 ? 6 : from + 1;
  b[i] = high ? (b[i] & 15) | ((to & 15) << 4) : (b[i] & 240) | (to & 15);
  return { seat: b, from, to };
}
export const WEIGHTS = 3 * HIDDEN * INTER;
/** The byte weight number `at` lies in, and whether it is the upper half. */
const weightAt = (at: number): [number, boolean] => { const each = HIDDEN * INTER, i = at % each; return [MATRICES[Math.floor(at / each)][2] + (i >> 5) * 16 + (i & 15), (i & 16) !== 0]; };
export function narrowed(seat: Uint8Array, keep: (v: number) => number): Uint8Array {
  const b = seat.slice(), all = Uint8Array.from({ length: 256 }, (_, two) => (keep((two << 28) >> 28) & 15) | ((keep((two << 24) >> 28) & 15) << 4));
  for (const [rows, cols, at] of MATRICES) for (let i = at; i < at + (rows * cols) / 2; i++) b[i] = all[b[i]];
  return b;
}
