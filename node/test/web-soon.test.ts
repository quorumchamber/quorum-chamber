// The page's side of an answer that is begun before Ask: kept while the question stands, handed over once, thrown away otherwise.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { Soon, pauseAfter, worthBeginning } = await import(new URL('../../web/src/lib/soon.ts', import.meta.url).href);
type On = Record<string, (d?: unknown) => void>;
function floor() {
  const calls: { body: any; on: On; signal: AbortSignal; end: () => void; fail: (e: Error) => void }[] = [], went: string[] = [];
  const soon = new Soon('page0001', (body: unknown, on: On, signal: AbortSignal) => new Promise<void>((end, fail) => { calls.push({ body, on, signal, end, fail }); signal.addEventListener('abort', () => fail(Object.assign(new Error('left'), { name: 'AbortError' }))); }), (id: string) => went.push(id));
  return { soon, calls, went };
}
const q = (content: string, seed = 's1') => ({ messages: [{ role: 'user', content }], maxTokens: 400, temperature: 0.7, seed }), without = ({ seed: _, ...a }: ReturnType<typeof q>) => a;

test('what came before Ask is handed over at once, in order, and the rest as it comes', async () => {
  const { soon, calls, went } = floor(), heard: string[] = [], on = Object.fromEntries(['start', 'token', 'done'].map((n) => [n, (d: any) => heard.push(`${n}${d.i ?? ''}`)]));
  let first = 0;
  soon.begin(q('Why is it dark?'), () => first++);
  soon.begin(q('Why is it dark?', 's2'), () => first++);
  assert.equal(calls.length, 1, 'the same question is begun once');
  assert.equal(calls[0].body.soon, 'page0001');
  calls[0].on.start({}); calls[0].on.token({ i: 1 }); calls[0].on.token({ i: 2 });
  assert.equal(first, 1);
  const got = soon.take(without(q('Why is it dark?')))!;
  assert.deepEqual([got.seed, got.words, went.join()], ['s1', 2, 'page0001']);
  const over = got.listen(on, new AbortController().signal);
  assert.deepEqual(heard, ['start', 'token1', 'token2']);
  calls[0].on.token({ i: 3 }); calls[0].on.done({}); calls[0].end();
  await over;
  assert.deepEqual(heard.slice(3), ['token3', 'done']);
  assert.equal(soon.take(without(q('Why is it dark?'))), null, 'it is handed over once');
});

test('another question, a busy floor or a broken line give nothing, and the first is called off', async () => {
  const { soon, calls, went } = floor();
  soon.begin(q('Why is it dark?'), () => {});
  assert.equal(soon.take(without(q('Why is it dark at night?'))), null);
  assert.ok(calls[0].signal.aborted);
  soon.begin(q('One more thing?'), () => {}); calls[1].on.busy();
  assert.equal(soon.take(without(q('One more thing?'))), null);
  soon.begin(q('And this?'), () => {}); calls[2].on.token({ i: 1 }); calls[2].on.error({ message: 'x' });
  assert.equal(soon.take(without(q('And this?'))), null);
  soon.begin(q('Or that?'), () => {}); calls[3].fail(new Error('network')); await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(soon.take(without(q('Or that?'))), null);
  soon.begin(q('First of two?'), () => {}); soon.begin(q('Second of two?'), () => {});
  assert.ok(calls[4].signal.aborted && !calls[5].signal.aborted);
  assert.equal(went.length, 0, 'the floor is told only of answers somebody waits for');
});

test('asked on one page and read on the next: told once, and only what was there at Ask counts as ready', () => {
  const { soon, calls, went } = floor(), asked = without(q('Why is it dark?')), heard: number[] = [];
  assert.equal(soon.press(asked), false, 'nothing was begun');
  soon.begin(q('Why is it dark?'), () => {}); calls[0].on.token({ i: 1 });
  assert.equal(soon.press(asked), true);
  calls[0].on.token({ i: 2 });
  const got = soon.take(asked)!;
  void got.listen({ token: (d: any) => heard.push(d.i) }, new AbortController().signal);
  assert.deepEqual([got.words, went.length, heard.join()], [1, 1, '1,2']);
  soon.begin(q('And at noon?'), () => {});
  assert.equal(soon.press(asked), false); assert.ok(calls[1].signal.aborted, 'another question calls it off');
});

test('Stop reaches the answer', async () => {
  const { soon, calls } = floor(), stop = new AbortController();
  soon.begin(q('Go on then?'), () => {});
  const over = soon.take(without(q('Go on then?')))!.listen({}, stop.signal);
  stop.abort();
  assert.ok(calls[0].signal.aborted);
  await assert.rejects(over, { name: 'AbortError' });
});

test('the floor is told of Ask once it has heard of the answer, never before', () => {
  const { soon, calls, went } = floor(), asked = without(q('Why is it dark?'));
  soon.begin(q('Why is it dark?'), () => {});
  assert.ok(soon.press(asked)); assert.equal(went.length, 0, 'the question itself is still on its way');
  calls[0].on.queue({ position: 0 }); calls[0].on.start({});
  assert.equal(went.join(), 'page0001');
});

test('an answer the floor lets go of is asked for again with the same dice, and goes on where it stopped', async () => {
  for (const [ready, how] of [[0, 'busy'], [2, 'end'], [2, 'error'], [1, 'fail']] as const) {
    const { soon, calls, went } = floor(), heard: number[] = []; let done = 0;
    soon.begin(q('Why is it dark?', 'dice'), () => {});
    const over = soon.take(without(q('Why is it dark?')))!.listen({ token: (d: any) => heard.push(d.i), done: () => done++, error: () => assert.fail('nobody has to hear of it') }, new AbortController().signal);
    for (let i = 1; i <= ready; i++) calls[0].on.token({ i });
    if (how === 'busy') calls[0].on.busy(); if (how === 'error') calls[0].on.error({ message: 'x' });
    if (how === 'fail') calls[0].fail(new Error('network')); else calls[0].end();
    await new Promise((ok) => setTimeout(ok, 0));
    assert.equal(calls.length, 2, how); assert.deepEqual([calls[1].body.soon, calls[1].body.seed], [undefined, 'dice']);
    for (let i = 1; i <= 4; i++) calls[1].on.token({ i });
    calls[1].on.done({}); calls[1].end(); await over;
    assert.deepEqual([heard.join(), done, went.length], ['1,2,3,4', 1, how === 'busy' ? 0 : 1], how);
  }
  const { soon, calls } = floor();
  soon.begin(q('And then?'), () => {}); calls[0].on.token({ i: 1 }); calls[0].end(); await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(soon.take(without(q('And then?'))), null, 'one that ended before Ask is no answer');
});

test('when it breaks a second time, that is told', async () => {
  const { soon, calls } = floor();
  soon.begin(q('Go on then?'), () => {});
  const over = soon.take(without(q('Go on then?')))!.listen({}, new AbortController().signal);
  calls[0].fail(new Error('network')); await new Promise((ok) => setTimeout(ok, 0)); calls[1].fail(new Error('gone'));
  await assert.rejects(over, /gone/);
});

test('only a short question of two words or more is begun, sooner when it looks finished', () => {
  assert.deepEqual(['Why?', 'Whyever', 'Why now?', `${'long '.repeat(70)}`].map(worthBeginning), [false, false, true, false]);
  assert.ok(pauseAfter('Why is it dark?') < pauseAfter('Why is it da') && pauseAfter('He said "why?"') === pauseAfter('Why?'));
});

test('a question goes out as plain text, so a browser sends it without asking the floor for leave first', async () => {
  const { chat, post } = await import(new URL('../../web/src/lib/floor.ts', import.meta.url).href), real = globalThis.fetch, sent: Request[] = [];
  globalThis.fetch = (async (u: string, o: RequestInit) => { sent.push(new Request(u, o)); return new Response('', { headers: { 'content-type': 'text/event-stream' } }); }) as typeof fetch;
  try { await chat({ messages: [{ role: 'user', content: 'Hi é' }] }, {}); await post('/v1/go', { id: 'page0001' }); await chat({ messages: [] }, {}, undefined, 'qrm_key'); } finally { globalThis.fetch = real; }
  assert.deepEqual(sent.map((r) => [...r.headers.keys()].join()), ['content-type', 'content-type', 'authorization,content-type']);
  assert.ok(sent.every((r) => r.headers.get('content-type')!.startsWith('text/plain')));
  assert.equal((await sent[0].json()).messages[0].content, 'Hi é');
});
