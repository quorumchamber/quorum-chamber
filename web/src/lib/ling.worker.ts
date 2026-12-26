// Reads one expert of Ling-3.3-flash from its makers' files, packs it to four bits and asks it the same made-up thing over
// and over for a moment, all away from the page.
import { Checkpoint } from './checkpoint';
import { HIDDEN, INTER, LING_REPO, limitOf, packLing, whereIs } from './ling';
import { TrialSeat, madeUpInput, runnable } from './trial';

/** `copies`: how many times it's put in memory, so that a call has to fetch its weights the way a full machine does. */
export type Pick = { layer: number; expert: number; copies: number; base?: string };
export type News = { at: 'read'; bytes: number } | { at: 'pack' } | { at: 'ask' } | { at: 'ran'; blob: Uint8Array<ArrayBuffer>; readMs: number; packMs: number; ms: number; calls: number } | { at: 'failed'; why: string };

const page = self as unknown as { postMessage(m: News, move?: Transferable[]): void; onmessage: ((e: MessageEvent<Pick>) => void) | null };

page.onmessage = async ({ data: { layer, expert, copies, base = LING_REPO } }) => {
  try {
    const from = new Checkpoint(base), { file, from: a, to: b } = whereIs(layer, expert), t0 = performance.now();
    let bytes = 0, told = 0;
    from.heard = (n) => { bytes += n; if (bytes - told > 200_000) { told = bytes; page.postMessage({ at: 'read', bytes }); } };
    const raw = await from.get(file, a, b), t1 = performance.now();
    page.postMessage({ at: 'pack' });
    const blob = packLing(raw), t2 = performance.now(), input = madeUpInput().subarray(0, HIDDEN), limit = limitOf(layer);
    page.postMessage({ at: 'ask' });
    const run = (t: TrialSeat, ms: number, of: number) => {
      const held = Array.from({ length: of }, () => t.hold(blob)), warm = performance.now() + ms / 3;
      let calls = 0;
      while (performance.now() < warm) t.answer(held[calls++ % of], input, limit);
      const began = performance.now();
      calls = 0;
      do t.answer(held[calls++ % of], input, limit); while (performance.now() - began < ms);
      return { calls, ms: performance.now() - began };
    };
    // A browser won't say what chip it is on, so every kernel gets a short go and the quickest is timed.
    const tried = runnable().map((k) => ({ k, ...run(new TrialSeat(k, HIDDEN, INTER), 90, 1) })).sort((p, q) => p.ms / p.calls - q.ms / q.calls), { calls, ms } = run(new TrialSeat(tried[0].k, HIDDEN, INTER), 900, copies);
    page.postMessage({ at: 'ran', blob, readMs: t1 - t0, packMs: t2 - t1, ms: ms / calls, calls }, [blob.buffer]);
  } catch (e) {
    page.postMessage({ at: 'failed', why: (e as Error).message });
  }
};
