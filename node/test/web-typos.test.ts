// /typos/: the page cuts a text where the floor cuts it, reads every sentence once, and puts right only what was marked.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as floor from '../src/real/typos.ts';

const web = new URL('../../web/src/', import.meta.url), { batches, CODE, isOpen, mended, MOST_LETTERS, readAll, sentencesOf, TRIES } = await import(new URL('lib/typos.ts', web).href);
type Fix = { from: number; to: number; now: string; sure: number };

test('the page cuts a text exactly where the floor does', () => {
  assert.equal(MOST_LETTERS, floor.MOST_LETTERS);
  for (const text of [...TRIES.map((t: { text: string }) => t.text), 'Hi Anna,\n\nit’s late. Is “this”  right? Yes\n- milk\n- eggs', ' \n ', 'word '.repeat(300), 'One… two.\n\n\n3. three', '“Go!” she said.'])
    assert.deepEqual(sentencesOf(text).map(({ from, to }: Fix) => [from, to]), floor.stretches(text).map((p) => [p.words[0].from, p.words.at(-1)!.to]), text.slice(0, 40));
  for (const s of sentencesOf(TRIES[0].text)) assert.equal(TRIES[0].text.slice(s.from, s.to), s.text);
});

test('what stands on the page before anybody has typed belongs to its text', () => {
  const kept = JSON.parse(readFileSync(new URL('data/typos.json', web), 'utf8')) as { said: Fix[][] }, some = sentencesOf(TRIES[0].text);
  assert.equal(kept.said.length, some.length);
  const marks = some.flatMap((s: { from: number }, i: number) => kept.said[i].map((f) => ({ ...f, from: s.from + f.from, to: s.from + f.to })));
  assert.deepEqual(marks.map((f: Fix) => [TRIES[0].text.slice(f.from, f.to), f.now]), [['brocken', 'broken'], ['recieved', 'received'], ['Its', 'It\'s'], ['befor', 'before'], ['beleive', 'believe'], ['then', 'than']]);
  assert.equal(mended(TRIES[0].text, marks), floor.mended(TRIES[0].text, marks));
});

test('a sentence is still being written until something closes it', () => {
  const last = (text: string) => isOpen(text, sentencesOf(text).at(-1));
  assert.deepEqual([last('It works. I beleive'), last('It works. I beleive so.'), last('He said “go.”  '), last('Dear Sam,')], [true, false, false, true]);
  assert.equal(isOpen('One. Two', sentencesOf('One. Two')[0]), false);
});

test('every sentence is read once, and its marks come back to it wherever it stood', async () => {
  const some = ['I beleive you.', 'Teh end.', 'I beleive you.', 'x'.repeat(5000)], sent: string[] = [], got = new Map<string, Fix[]>();
  await readAll(some, async (text: string, on: { fix(f: Fix): void; part(p: object): void; done(): void }) => {
    sent.push(text);
    const [a, b] = floor.stretches(text), of = (p: floor.Stretch) => ({ from: p.words[0].from, to: p.words.at(-1)!.to }), at = text.indexOf('Teh'), be = text.indexOf('beleive');
    on.fix({ from: at, to: at + 3, now: 'The', sure: 1 }); on.part(of(b));
    on.fix({ from: be, to: be + 7, now: 'believe', sure: 1 }); on.part(of(a)); on.done();
  }, (s: string, fixes: Fix[]) => got.set(s, fixes));
  assert.deepEqual(sent, ['I beleive you.\n\nTeh end.']);
  assert.deepEqual([...got], [['Teh end.', [{ from: 0, to: 3, now: 'The', sure: 1 }]], ['I beleive you.', [{ from: 2, to: 9, now: 'believe', sure: 1 }]]]);
  assert.ok(batches(Array.from({ length: 40 }, (_, i) => `${i} ${'word '.repeat(40)}`)).every((b: { text: string }) => b.text.length <= MOST_LETTERS));
  await assert.rejects(readAll(['x'], async () => {}, () => {}), /cut short/);
});

test('the lines to copy ask the right address', () => {
  for (const c of Object.values(CODE) as string[]) assert.match(c, /https:\/\/quorumchamber\.com\/(v1|ask)\/typos/);
});

test('the word “fix” puts the copied text right, and leaves it alone when nobody answers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-fix-')), was = 'I “dont” mind,\n\n  100% teh $color `x`.\n';
  const floor = createServer(async (q, r) => { let s = ''; for await (const c of q) s += c; r.statusCode = s.includes('teh') && q.method === 'PUT' ? 200 : 400; r.end(r.statusCode === 200 ? s.replace('teh', 'the') : 'no\n'); });
  await new Promise<void>((r) => floor.listen(0, '127.0.0.1', r));
  const line = CODE['Mac terminal'].replace(/https:\S+?(?=\))/, `http://127.0.0.1:${(floor.address() as { port: number }).port}/ask/typos`);
  const fix = (copied: string) => new Promise<{ code: number | null; said: string; now: string }>((done) => {
    writeFileSync(join(dir, 'board'), copied);
    // A clipboard of its own: nobody's real one is touched.
    const sh = spawn('bash', ['-c', `pbpaste() { cat board; }\npbcopy() { cat > next; mv next board; }\n${line}\nfix`], { cwd: dir });
    let said = ''; sh.stdout.on('data', (d) => { said += d; }); sh.on('close', (code) => done({ code, said, now: readFileSync(join(dir, 'board'), 'utf8') }));
  });
  try {
    const right = was.replace('teh', 'the').trimEnd();
    assert.deepEqual(await fix(was), { code: 0, said: `${right}\n`, now: right });
    const none = await fix('nothing here');
    assert.deepEqual([none.code !== 0, none.said, none.now], [true, '', 'nothing here']);
  } finally { floor.close(); rmSync(dir, { recursive: true }); }
});
