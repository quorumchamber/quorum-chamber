// A prompt read several chunks at a time: experts that answer in any order, and the words' numbers are what one word at a time gives.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Arena } from '../src/real/arena.ts';
import { forward, loadFloor, LocalExperts, prefill, seatCount, Session, type ExpertCall } from '../src/real/moe.ts';
import { C, Q, Random } from './random-moe.ts';

const bits = (v: Float64Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex');
const text = Array.from({ length: 83 }, (_, i) => (i * 37) % 250);

for (const c of [C, Q]) {
  const ready = (async () => {
    const a = new Arena(), src = new Random(c), f = await loadFloor(a, src, c), ex = new LocalExperts(a, c);
    await ex.load(src, [...Array(seatCount(c)).keys()]);
    const s = new Session(c);
    for (const t of text) await forward(a, f, s, [t], ex.call);
    return { a, f, ex, next: bits((await forward(a, f, s, [9], ex.call)).logits) };
  })();

  test(`${c.name}: chunks under way together leave the same memory behind as one word at a time`, async () => {
    const { a, f, ex, next } = await ready;
    let flying = 0, most = 0, n = 0;
    const late: ExpertCall = async (l, x, jobs) => {
      most = Math.max(most, ++flying);
      const out = ex.answer(x, jobs);
      await new Promise((r) => setTimeout(r, (n = (n * 29 + 11) % 7)));
      flying--;
      return out;
    };
    for (const chunk of [7, 16, 64, 200]) {
      const s = new Session(c), steps: number[] = [];
      const r = await prefill(a, f, s, text, late, chunk, (step) => { steps.push(step.index); assert.equal(s.pos, step.index + step.routes.length); assert.ok(step.routes.every((w) => w.length === c.layers)); });
      assert.deepEqual(steps, Array.from({ length: Math.ceil(text.length / chunk) }, (_, i) => i * chunk));
      assert.equal(r!.logits.length, c.vocab);
      assert.deepEqual([s.pos, s.tokens], [text.length, text]);
      assert.ok(s.workMs > 0);
      assert.equal(bits((await forward(a, f, s, [9], ex.call)).logits), next, `${chunk} to a chunk`);
    }
    assert.ok(most > 1, 'never two at once');
  });

  test(`${c.name}: when one chunk fails the whole reading ends, with that reason, and nothing is left under way`, async () => {
    const { a, f, ex } = await ready, s = new Session(c);
    let calls = 0, under = 0;
    const breaks: ExpertCall = async (l, x, jobs) => {
      under++;
      try {
        await new Promise((r) => setTimeout(r, 2));
        if (++calls === 6) throw new Error('that machine went away');
        return ex.answer(x, jobs);
      } finally { under--; }
    };
    await assert.rejects(prefill(a, f, s, text, breaks, 8), /that machine went away/);
    assert.equal(under, 0);
    assert.equal(s.pos % 8, 0);
    assert.equal(s.tokens.length, s.pos);
    await assert.rejects(prefill(a, f, new Session(c), text, ex.call, 8, () => { throw new Error('the asker left'); }), /the asker left/);
  });
}
