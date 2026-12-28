// Both computers of /cheat/ and the program between them: a made-up seat in GLM-5.2's shape, an honest answer, the reader's lie,
// and the program file our test chain ran.
import { LIES, Model, WEIGHTS, parted, settle, stepped, work, type Parted, type Run } from './dispute.ts';
import { load, type Program } from './sbpf.ts';
import { madeUpInput, madeUpSeat, squeeze } from './trial.ts';

export type Lie = 'bits' | 'weight' | 'round' | 'nudge' | 'forge';
export type Ask = { do: 'load' } | { do: 'lie'; lie: Lie; /** Which weight, or which number of the answer. */ at?: number } | { do: 'judge'; /** Hand the lie in first. */ first: boolean };
export type Lied = { at: 'lied'; out: Float32Array; differ: number; where: Parted | null; weight?: { at: number; from: number; to: number } };
export type Judged = { at: 'judged'; /** The honest one was found right. */ caught: boolean; units: number; transactions: number; refused: boolean } | { at: 'same' };
export type Tell = { at: 'ready'; honest: Float32Array } | Lied | Judged;

const page = self as unknown as { postMessage(m: Tell): void; onmessage: ((e: MessageEvent<Ask>) => void) | null };
const x = squeeze(madeUpInput()), floats = (r: Run) => new Float32Array(r.out.slice().buffer);
let program: Program, seat: Uint8Array, model: Model, honest: Run, mine: Run, shown: Uint8Array | undefined;

page.onmessage = async ({ data }) => {
  if (data.do === 'load') {
    const file = await fetch('/referee.so?v3') /* a new name with every kind of file, so a page never meets the one before it in a cache */;
    if (!file.ok) throw new Error(`the program file didn't come: ${file.status}`);
    program = load(new Uint8Array(await file.arrayBuffer()));
    seat = madeUpSeat();
    honest = work(seat, x);
    page.postMessage({ at: 'ready', honest: floats(honest) });
    model = new Model(seat);
  } else if (data.do === 'lie') {
    let weight: Lied['weight'];
    shown = undefined;
    if (data.lie === 'weight' || data.lie === 'forge') {
      const at = (data.at ?? 0) % WEIGHTS, s = stepped(seat, at);
      weight = { at, from: s.from, to: s.to };
      mine = work(s.seat, x);
      if (data.lie === 'forge') shown = s.seat;
    } else mine = data.lie === 'nudge' ? LIES.nudge(seat, x, data.at) : LIES[data.lie](seat, x);
    const out = floats(mine), a = new Int32Array(honest.out.buffer), b = new Int32Array(out.buffer);
    page.postMessage({ at: 'lied', out, differ: b.reduce((n, v, i) => n + (v === a[i] ? 0 : 1), 0), where: parted(honest, mine), weight });
  } else {
    const [a, b] = data.first ? [mine, honest] : [honest, mine], forged = shown && settle(program, model, x, a, b, { shown }), got = settle(program, model, x, a, b);
    page.postMessage(got ? { at: 'judged', caught: got.verdict === (data.first ? 2 : 1), units: got.judge, transactions: got.transactions, refused: !!forged && forged.refused !== 0 && forged.verdict === 0 } : { at: 'same' });
  }
};
