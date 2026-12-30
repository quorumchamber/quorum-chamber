// One core's worth of the try-a-seat test. Loads its own copies of the seat, says which kernel it settled on, then
// answers calls for as long as it is told to and reports how many. One worker may do the same on the graphics card.
import { Card } from './gpu.ts';
import { madeUpInput, madeUpSeat, print, runnable, TrialSeat, type Held, type Kernel } from './trial.ts';

export type Ask = { do: 'load'; copies: number; kernel?: Kernel; blob?: Uint8Array<ArrayBuffer> } | { do: 'run'; ms: number } | { do: 'card'; ms: number };
export type Tell = { at: 'ready'; kernel: Kernel; print: string } | { at: 'running'; calls: number; ms: number } | { at: 'ran'; calls: number; ms: number; print?: string } | { at: 'none' };

const page = self as unknown as { postMessage(m: Tell): void; onmessage: ((e: MessageEvent<Ask>) => void) | null };
const input = madeUpInput();
let seat: TrialSeat | null = null, held: Held[] = [];

const timed = (t: TrialSeat, h: Held, ms: number) => {
  const from = performance.now();
  let n = 0;
  while (performance.now() - from < ms) { t.answer(h, input); n++; }
  return n / (performance.now() - from);
};

/** A browser won't say what chip it is on, so each kernel gets a short run after a warm-up and the quickest stays. */
function quickest(blob: Uint8Array): Kernel {
  let best: Kernel = 'plain', speed = 0;
  for (const k of runnable()) {
    const t = new TrialSeat(k), h = t.hold(blob);
    timed(t, h, 180);
    const v = timed(t, h, 120);
    if (v > speed) { best = k; speed = v; }
  }
  return best;
}

/** A card is slow to start and quick once busy, so it gets as many calls at once as it can answer in a blink. */
async function onCard(ms: number) {
  const MOST = 256, BLINK = 80, card = await Card.open(MOST);
  if (!card) return page.postMessage({ at: 'none' });
  const seat = card.hold(madeUpSeat()), first = await print((await card.answer(seat, [input]))[0]);
  let some = 8;
  for (;;) {
    const from = performance.now();
    await card.answer(seat, Array(some).fill(input));
    if (some === MOST || performance.now() - from > BLINK / 2) break;
    some *= 2;
  }
  const from = performance.now();
  let calls = 0, told = from, last = first;
  for (let now = from; now - from < ms; now = performance.now()) {
    const got = await card.answer(seat, Array(some).fill(input));
    calls += some;
    if (now - told > 100) { told = now; page.postMessage({ at: 'running', calls, ms: now - from }); last = await print(got[some - 1]); if (last !== first) break; }
  }
  page.postMessage({ at: 'ran', calls, ms: performance.now() - from, print: last });
  card.gpu.destroy();
}

page.onmessage = async ({ data }) => {
  if (data.do === 'card') return void onCard(data.ms).catch(() => page.postMessage({ at: 'none' }));
  if (data.do === 'load') {
    const blob = data.blob ?? madeUpSeat(), kernel = data.kernel ?? quickest(blob);
    seat = new TrialSeat(kernel);
    // Several copies at different addresses, so a call reads memory the way a machine full of seats does.
    held = Array.from({ length: data.copies }, () => seat!.hold(blob));
    page.postMessage({ at: 'ready', kernel, print: await print(seat.answer(held[0], input)) });
    return;
  }
  const from = performance.now();
  let calls = 0, told = from;
  for (let now = from; now - from < data.ms; now = performance.now()) {
    seat!.answer(held[calls % held.length], input);
    calls++;
    if (now - told > 100) { told = now; page.postMessage({ at: 'running', calls, ms: now - from }); }
  }
  page.postMessage({ at: 'ran', calls, ms: performance.now() - from });
};
