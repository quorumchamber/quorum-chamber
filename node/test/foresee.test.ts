import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foresee, vocabOf, wordsIn, type Foreseen } from '../src/real/foresee.ts';
import { forward, loadFloor, LocalExperts, seatCount, Session } from '../src/real/moe.ts';
import { Arena } from '../src/real/arena.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { C, Random, randomChamber } from './random-moe.ts';

// Twelve tokens and a model that says what a table tells it to.
const WORDS = ['My', ' cat', ' plays', ' acc', 'ordion', ',', ' fetch', ' Cat', ' fet', 'ching', '.', ' dog'], tok = { decode: (ids: number[]) => ids.map((i) => WORDS[i]).join('') };
const v = vocabOf(tok, WORDS.length), id = (w: string) => WORDS.indexOf(w);
const wants = (...order: string[]) => Float64Array.from(WORDS, (w) => (order.includes(w) ? 10 - 3 * order.indexOf(w) : 0));
async function run(text: string[], after: Float64Array[], on: Record<string, Float64Array> = {}) {
  const ids = text.map(id), out: Foreseen[] = [], asked: string[] = [];
  for await (const w of foresee({ ids, after, vocab: v, say: tok.decode, branch: (k) => { let s = tok.decode(ids.slice(0, k)); return async (t) => { s += WORDS[t]; asked.push(s); return on[s] ?? wants('.'); }; } })) out.push(w);
  return { out, asked };
}

test('words are cut where a space starts a token, and the marks stay on the word before', () => {
  assert.deepEqual(wordsIn(['My', ' cat', ' acc', 'ordion', '.'].map(id), v), [[0, 1], [1, 2], [2, 5]]);
});

test('the first word is given, a right guess is seen, and a wrong one is finished until it is a word', async () => {
  const { out, asked } = await run(['My', ' cat', ' plays', ' acc', 'ordion', '.'], [wants(), wants(' cat', ' dog'), wants(' plays'), wants(' fet', ' acc'), wants('ordion'), wants('.')], { 'My cat plays fet': wants('ching'), 'My cat plays fetching': wants('.') });
  assert.deepEqual(out.map((w) => [w.word, w.given ?? false, w.seen, w.said]), [['My', true, false, undefined], ['cat', false, true, undefined], ['plays', false, true, undefined], ['accordion.', false, false, 'fetching']]);
  assert.deepEqual(asked, ['My cat plays fet', 'My cat plays fetching']);
  assert.ok(out[1].chance > 0.9 && out[3].chance < 0.1 && out[3].sure! > 0.9);
});

test('capitals and a comma it would have put first cost nothing, and a word it thought was over keeps what was right', async () => {
  const { out } = await run(['My', ' cat', ' plays', ' acc', 'ordion'], [wants(), wants(' Cat'), wants(',', ' plays'), wants(' acc'), wants(' dog')]);
  assert.deepEqual(out.map((w) => [w.seen, w.said]), [[false, undefined], [true, undefined], [true, undefined], [false, 'acc']]);
});

test('a real pass gives what reading word by word would have given', async () => {
  const a = new Arena(), src = new Random(), f = await loadFloor(a, src, C), experts = new LocalExperts(a, C), t = new Tokenizer(await src.readJson('tokenizer.json')), all = vocabOf(t, C.vocab);
  await experts.load(src, Array.from({ length: seatCount(C) }, (_, i) => i));
  const ids = t.encodeText('My cat plays the accordion'), mind = new Session(C), after = (await forward(a, f, mind, [C.bos, ...ids], experts.call, true)).after;
  const words: Foreseen[] = [], slow: string[] = [];
  for await (const w of foresee({ ids, after, vocab: all, say: (x) => t.decode(x), branch: (k) => { const s = mind.copy(k + 1); return async (x) => (await forward(a, f, s, [x], experts.call)).logits; } })) words.push(w);
  for (const [from] of wordsIn(ids, all).slice(1)) {
    const l = (await forward(a, f, new Session(C), [C.bos, ...ids.slice(0, from + 1)], experts.call)).logits;
    slow.push(t.decode([l.indexOf(Math.max(...l))]));
  }
  assert.equal(words.map((w) => w.word).join(' '), 'My cat plays the accordion');
  assert.equal(slow.length, 4);
  for (const [i, w] of words.slice(1).entries()) if (!w.seen && w.said!.length) assert.ok(w.word[0] === slow[i] || w.said!.startsWith(slow[i].trim()), `${w.word}: ${w.said} / ${slow[i]}`);
});

test('the floor reads a sentence in line with the questions, counts its calls and refuses what it can’t read', async () => {
  const { floor, url, close } = await randomChamber(), send = (body: unknown) => fetch(`${url}/v1/foresee`, { method: 'POST', body: JSON.stringify(body) });
  try {
    const before = floor.status().seatCalls.total, res = await send({ text: '  My cat\n plays , fetch ' }), events = (await res.text()).split('\n\n').filter(Boolean).map((e) => { const [, name, data] = /^event: (\w+)\ndata: (.*)$/s.exec(e)!; return { name, data: JSON.parse(data) }; });
    const words = events.filter((e) => e.name === 'word').map((e) => e.data as Foreseen), done = events.at(-1)!;
    assert.deepEqual(words.map((w) => w.word), ['My', 'cat', 'plays', ',', 'fetch']);
    assert.deepEqual(words.map((w) => [!!w.given, !!w.mark]), [[true, false], [false, false], [false, false], [false, true], [false, false]]);
    assert.equal(done.name, 'done');
    assert.deepEqual([done.data.of, done.data.seen], [3, words.filter((w) => w.seen).length]);
    assert.equal(floor.status().seatCalls.total - before, done.data.calls);
    assert.equal(done.data.checked, done.data.identical);
    assert.equal(floor.contexts.size, 0);
    for (const [body, why] of [[{ text: 'one' }, /two words/], [{ text: 'word '.repeat(80) }, /keep it under 64/], [{}, /two words/]] as const) {
      const no = await send(body);
      assert.equal(no.status, 400);
      assert.match((await no.json()).error, why);
    }
  } finally { await close(); }
});
