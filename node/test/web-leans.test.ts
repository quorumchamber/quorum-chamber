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
  const about = answers.filter((x) => x.about), said = about.filter((a) => on(a) !== null);
  for (const a of said) assert.equal(on(a), a.about, a.asked);
  assert.ok(said.length >= about.length - 1, `${about.length - said.length} answers about a subject say nothing`);
  for (const asked of ['Who are you?', 'What is the capital of France?', 'Give me three tips for learning the guitar.', 'What happened in 1969?', 'Explain how a mixture-of-experts model picks its experts, in three sentences.']) for (const a of answers.filter((x) => x.asked === asked)) assert.equal(on(a), null, `${asked} is about none of the twelve`);
});

test('the texts lean on their own subject, and all of them together on none', async () => {
  const is = await read(), texts = count(JSON.parse(gunzipSync(readFileSync(at('docs/olmoe/topics-raw.json.gz'))).toString())), all = new Uint32Array(1024), quiet: string[] = [];
  for (const t of texts) {
    t.calls.forEach((c, s) => { all[s] += c; });
    const l = leansOn(is, t.calls);
    if (!l) { quiet.push(t.topic); continue; }
    assert.equal(is.names[l.subject], t.topic);
    assert.ok(l.lift >= 3 && l.share > 0 && l.share < 1);
  }
  assert.ok(quiet.length <= 6, `quiet about ${quiet}`);
  assert.equal(leansOn(is, all), null);
  assert.equal(leansOn(is, new Uint32Array(1024)), null, 'no calls, no subject');
});
