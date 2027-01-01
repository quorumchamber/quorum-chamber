// quorum ask --glm: GLM-4.7-Flash's words as they come, then how fast and how many of its seats the answer called.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askGlm } from '../src/asking.ts';

const said = (events: [string, unknown][], status = 200) => (async (_url: string | URL | Request, init?: RequestInit) => {
  assert.deepEqual(JSON.parse(String(init?.body)), { messages: [{ role: 'user', content: 'Name a planet.' }] });
  // Padding comments and blocks cut at odd places, the way a network hands them over.
  const whole = `: ${' '.repeat(40)}\n\n` + events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
  const parts = whole.match(/[\s\S]{1,7}/g)!;
  return new Response(new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); } }), { status });
}) as typeof fetch;
const screen = () => { let s = ''; return { out: { write: (x: string) => ((s += x), true), isTTY: false } as never, seen: () => s }; };

test('the words come out as they arrive, and the last line counts the seats the answer called', async () => {
  const { out, seen } = screen();
  await askGlm('Name a planet.', out, undefined, said([
    ['queue', { position: 1 }], ['start', { read: 9 }],
    ['word', { text: 'Mer', calls: [{ layer: 0, seats: [0, 5, 9, 63] }, { layer: 1, seats: [64, 70, 71, 100] }] }],
    ['word', { text: 'cury.', calls: [{ layer: 0, seats: [0, 1, 2, 3] }] }],
    ['word', { text: '', stop: true, calls: [{ layer: 0, seats: [0, 1, 2, 3] }] }],
    ['done', { words: 2, ms: 1500, firstMs: 1000 }],
  ]));
  const [before, last] = seen().split('\n\n');
  assert.equal(before, '  1 question is ahead of yours\nMercury.');
  assert.match(last, /^ {2}GLM-4\.7-Flash · 2 words · 2\.0 a second after the first · \d+\.\d s to the first · 16 seat calls to 11 of its 2,944 seats, on one Quorum server\n$/);
});

test('busy, resting, cut short and stopped are each said plainly', async () => {
  const { out } = screen();
  await assert.rejects(askGlm('Name a planet.', out, undefined, said([], 429)), /answering as many as it can/);
  await assert.rejects(askGlm('Name a planet.', out, undefined, said([], 503)), /resting right now/);
  await assert.rejects(askGlm('Name a planet.', out, undefined, said([['word', { text: 'Mer' }]])), /before the end/);
  await assert.rejects(askGlm('Name a planet.', out, undefined, said([['error', { message: 'too long' }]])), /stopped: too long/);
  await assert.rejects(askGlm('Name a planet.', out, undefined, (async () => { throw new Error('offline'); }) as typeof fetch), /cannot be reached/);
});

test('on a screen the answer breaks between words at the edge, and the counts take two lines', async () => {
  let s = '';
  const out = { write: (x: string) => ((s += x), true), isTTY: true, columns: 21 } as never;
  await askGlm('Name a planet.', out, undefined, said([
    ['word', { text: 'Jupiter' }], ['word', { text: ' is' }], ['word', { text: ' the' }], ['word', { text: ' largest' }], ['word', { text: ' planet.' }],
    ['done', { words: 5, ms: 1000, firstMs: 200 }],
  ]));
  const [answer, counts] = s.split('\n\n');
  assert.deepEqual(answer.split('\n'), ['Jupiter is the', 'largest planet.']);
  assert.equal(counts.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter(Boolean).length, 2);
});
