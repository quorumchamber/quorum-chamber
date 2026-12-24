import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { count } from '../devtools/subjects-core.ts';
import { getSubjects, leansOn } from '../../web/src/lib/subjects.ts';

const at = (path: string) => new URL(`../../${path}`, import.meta.url);
const read = async () => {
  globalThis.fetch = (async () => new Response(readFileSync(at('web/public/olmoe.subjects.json')))) as typeof fetch;
  return getSubjects();
};

test('an answer from the live demo leans on the seats of what it was asked about', async () => {
  const is = await read(), { answers } = JSON.parse(readFileSync(at('docs/olmoe/answers-live.json'), 'utf8')) as { answers: { asked: string; about: string | null; calls: string }[] };
  const on = (a: (typeof answers)[number]) => { const l = leansOn(is, Buffer.from(a.calls, 'base64')); return l && is.names[l.subject]; };
  for (const a of answers.filter((x) => x.about)) assert.equal(on(a), a.about, a.asked);
  for (const asked of ['Who are you?', 'What is the capital of France?', 'Give me three tips for learning the guitar.']) assert.equal(on(answers.find((a) => a.asked === asked)!), null, `${asked} is about none of the twelve`);
});

test('the texts lean on their own subject, and all of them together on none', async () => {
  const is = await read(), texts = count(JSON.parse(gunzipSync(readFileSync(at('docs/olmoe/topics-raw.json.gz'))).toString())), all = new Uint32Array(1024);
  for (const t of texts) {
    t.calls.forEach((c, s) => { all[s] += c; });
    const l = leansOn(is, t.calls);
    assert.equal(l && is.names[l.subject], t.topic);
    assert.ok(l!.lift >= 2.2 && l!.share > 0 && l!.share < 1);
  }
  assert.equal(leansOn(is, all), null);
  assert.equal(leansOn(is, new Uint32Array(1024)), null, 'no calls, no subject');
});
