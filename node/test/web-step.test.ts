import assert from 'node:assert/strict';
import { test } from 'node:test';

test('a page a search opened out of sight counts nobody until it is shown', async () => {
  const asked: string[] = [], doc = Object.assign(new EventTarget(), { prerendering: true });
  Object.assign(globalThis, { document: doc, window: { location: { hostname: 'quorumchamber.com' } }, fetch: (u: string) => { asked.push(u.split('/').at(-1)!); return Promise.resolve(new Response()); } });
  const { step } = await import(String(new URL('../../web/src/lib/step.ts', import.meta.url)));
  step('home'); step('fromsearch');
  assert.deepEqual(asked, []);
  doc.prerendering = false; doc.dispatchEvent(new Event('prerenderingchange'));
  assert.deepEqual(asked, ['home', 'fromsearch']);
  step('home'); step('touched');
  assert.deepEqual(asked, ['home', 'fromsearch', 'touched']);
});
