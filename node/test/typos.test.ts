import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASK, bar, bare, crossedOut, inside, mend, mended, steps, stretches, type Mend } from '../src/real/typos.ts';
import { vocabOf } from '../src/real/foresee.ts';
import { randomChamber } from './random-moe.ts';

test('a word put right is told from another word', () => {
  const same = (a: string, b: string) => bar(a, b) < Infinity;
  for (const [a, b] of [['recieved', 'received'], ['dont', 'don\'t'], ['alot', 'a lot'], ['there', 'they\'re'], ['witch', 'which'], ['brake', 'break'], ['teached', 'taught'], ['i', 'I'], ['september', 'September'], ['should', 'shoulder'].reverse(), ['is', 'are']]) assert.ok(same(a, b), `${a} ${b}`);
  for (const [a, b] of [['brings', 'attracts'], ['fry', 'sauté'], ['Thanks', 'thanks'], ['v2', 'v3'], ['ten', '10'], ['in', 'find'], ['big', 'large']]) assert.ok(!same(a, b), `${a} ${b}`);
  for (const [a, b] of [['colour', 'color'], ['organise', 'organize'], ['neighbours', 'neighbors'], ['centre', 'center'], ['travelling', 'traveling'], ['yoghurt', 'yogurt'], ['programme', 'program']]) assert.ok(!same(a, b) && !same(b, a), `${a} is as good as ${b}`);
  assert.ok(bar('recieved', 'received') < bar('teached', 'taught') && bar('this', 'these') > bar('its', 'it\'s'));
  for (const [a, b] of [['town', 'the'], ['Mine', 'My'], ['this', 'tea']]) assert.equal(bar(a, b, true), Infinity, `${a} is a word as it is`);
  assert.deepEqual([steps('teh', 'the'), steps('kitten', 'sitting'), steps('', 'ab')], [1, 3, 2]);
  assert.deepEqual([bare('“there,”'), bare('don’t'), bare('...')], [['“', 'there', ',”'], ['', 'don’t', ''], ['...', '', '']]);
});

test('what somebody denies stays denied', () => {
  for (const [a, b] of [['dont', 'does'], ['doesnt', 'does'], ['cant', 'can'], ["won't", 'would'], ['didnt', 'did'], ['dosent', 'does'], ['wasent', 'was'], ['hadent', 'had']]) assert.equal(bar(a, b), Infinity, `${a} ${b}`);
  for (const [a, b] of [['does', "doesn't"], ['want', "won't"], ['can', "can't"], ['would', "wouldn't"]]) assert.equal(bar(a, b, true), Infinity, `${a} ${b}`);
  for (const [a, b] of [['dont', "doesn't"], ['dont', "don't"], ['dosent', "doesn't"], ['cant', "can't"], ['wasent', "wasn't"], ['diferent', 'different'], ['sent', 'send'], ['an', 'a'], ['runned', 'run']]) assert.ok(bar(a, b) < Infinity, `${a} ${b}`);
  assert.ok(bar('not', 'now') > bar('no', 'not') && bar('now', 'know') < bar('not', 'know'));
});

test('a comma behind a wrong word is not wrong', () => {
  assert.deepEqual([inside('monday,', 'Monday,'), inside('“beleive”', '"believe"'), inside('alot', 'a lot'), inside('is', ''), inside('some one.', 'someone.')], [[0, 'Monday', 1], [1, 'believe', 1], [0, 'a lot', 0], [0, '', 0], [0, 'someone', 1]]);
});

test('a text falls apart at its sentences, and every word knows where it stood', () => {
  const text = 'Hi Anna,\n\nit’s late. Is “this”  right? Yes\n- milk\n- eggs', parts = stretches(text);
  assert.deepEqual(parts.map((p) => p.text), ['Hi Anna,', 'it\'s late.', 'Is "this" right?', 'Yes', '- milk', '- eggs']);
  for (const p of parts) assert.deepEqual(p.words.map((w) => text.slice(w.from, w.to).replace(/’/g, '\'').replace(/[“”]/g, '"')).join(' '), p.text);
  assert.deepEqual(stretches(' \n '), []);
  assert.ok(stretches('word '.repeat(300)).every((p) => p.words.length <= 80));
});

test('what is put right goes where it belongs', () => {
  const text = 'the the cat sat in in garden';
  assert.equal(mended(text, [{ from: 4, to: 7, now: '' }, { from: 19, to: 21, now: '' }, { from: 22, to: 22, now: 'the' }]), 'the cat sat in the garden');
  assert.equal(mended(text, []), text);
});

/** A model that knows one right sentence by heart: it wants its next token whatever it has read, and what it reads is kept. */
async function told(wrong: string, right: string, likes: (word: string) => number = () => 0, more: string[] = []): Promise<{ fixes: Mend[]; reads: number[] }> {
  const words = [...new Set([...wrong.matchAll(/ ?[\p{L}']+|[^\p{L}\s]/gu), ...right.matchAll(/ ?[\p{L}']+|[^\p{L}\s]/gu)].map((m) => m[0]).concat(more))], idsOf = (t: string) => [...t.matchAll(/ ?[\p{L}']+|[^\p{L}\s]/gu)].map((m) => words.indexOf(m[0]));
  const goal = idsOf(right), size = words.length + 1, vocab = vocabOf({ decode: ([id]: number[]) => words[id] ?? '\n' }, size), had: number[] = [], reads: number[] = [];
  // Where it stands in the right sentence: as far as what it has read agrees with it, word for word or misspelled.
  const wants = (read: number[]) => Float64Array.from({ length: size }, (_, id) => (id === (goal[read.length] ?? size - 1) ? 12 : likes(words[id] ?? '')));
  const fixes: Mend[] = [];
  const ids = idsOf(wrong), after = [wants([]), ...ids.map((id) => { had.push(id); return wants(had); })];
  for await (const m of mend({ ids, after, vocab, say: (t) => t.map((id) => words[id] ?? '\n').join(''), spell: idsOf, mind: {
    pos: () => had.length, back: (n) => { had.length = n; },
    read: async (ids) => { reads.push(ids.length); return ids.map((id) => { had.push(id); return wants(had); }); },
    aside: (at) => { const on = had.slice(0, at); return async (id) => { on.push(id); return wants(on); }; },
  } })) fixes.push(m);
  return { fixes, reads };
}

test('in a terminal the wrong word is crossed out and the right one stands behind it', () => {
  const text = 'I dont know a a man too small', fixes = [{ from: 24, to: 24, now: 'who is' }, { from: 2, to: 6, now: 'don\'t' }, { from: 14, to: 15, now: '' }], gray = (s: string) => `\x1b[9;38;5;245m${s}\x1b[0m`, green = (s: string) => `\x1b[1;38;5;42m${s}\x1b[0m`;
  const said = crossedOut(text, fixes);
  assert.equal(said, `I ${gray('dont')} ${green('don\'t')} know a ${gray('a')} man too ${green('who is')} small`);
  assert.equal(crossedOut(text, []), text);
});

test('only the wrong words are written, with the marks that stood around them', async () => {
  const { fixes, reads } = await told('We recieved it, thanks too you.', 'We received it, thanks to you.');
  assert.deepEqual(fixes.map((f) => [f.word, f.words, f.now]), [[1, 1, 'received'], [4, 1, 'to']]);
  // The word put right and what comes after it, each time.
  assert.deepEqual(reads, [7, 3]);
  assert.deepEqual((await told('It was broken, again.', 'It was broken again.')).fixes, [], 'its commas are not ours');
});

test('two words that are one, one that is two, one too many and one too few', async () => {
  assert.deepEqual((await told('Ask some one else.', 'Ask someone else.')).fixes.map((f) => [f.word, f.words, f.now]), [[1, 2, 'someone']]);
  assert.deepEqual((await told('We have alot left.', 'We have a lot left.')).fixes.map((f) => [f.word, f.words, f.now]), [[2, 1, 'a lot']]);
  assert.deepEqual((await told('No, I dont', 'No, I do not', () => 0, [' don\'t'])).fixes.map((f) => [f.word, f.words, f.now]), [[2, 1, 'don\'t']]);
  assert.deepEqual((await told('It is is late now.', 'It is late now.')).fixes.map((f) => [f.word, f.words, f.now]), [[2, 1, '']]);
  assert.deepEqual((await told('He sat in garden today.', 'He sat in the garden today.')).fixes.map((f) => [f.word, f.words, f.now]), [[3, 0, 'the']]);
});

test('a word like “dont” is put right even where the model would have said the opposite', async () => {
  for (const likes of [0, 11.5]) assert.deepEqual((await told('The old pump dont start', 'The old pump does start', (w) => (w === ' dont' ? likes : 0), [' don\'t'])).fixes.map((f) => [f.word, f.now]), [[3, 'don\'t']]);
});

test('another word is not a typo, however much the model would like it', async () => {
  assert.deepEqual((await told('Bread brings rats.', 'Bread attracts rats.')).fixes, []);
  assert.deepEqual((await told('Thx for the ride.', 'Thanks for the ride.')).fixes, [], 'short for something');
  // Its favorite is another word, but the one that sounds alike comes right behind.
  assert.deepEqual((await told('A room witch gets sun.', 'A room that gets sun.', (w) => (w === ' which' ? 9 : 0), [' which'])).fixes.map((f) => f.now), ['which']);
  assert.deepEqual((await told('A room witch gets sun.', 'A room that gets sun.', (w) => (w === ' which' ? 1 : 0), [' which'])).fixes, [], 'not when it is hardly likelier');
});

test('the floor says where the typos are, all at once or one by one', async () => {
  const { url, close } = await randomChamber();
  try {
    const text = 'hello there my good friend. We have a a dog.\n\nSecond part here now.', send = (body: unknown, path = '/v1/typos') => fetch(`${url}${path}`, { method: 'POST', body: JSON.stringify(body) });
    const events = (await (await send({ text })).text()).split('\n\n').filter(Boolean).map((e) => { const [, name, data] = /^event: (\w+)\ndata: (.*)$/s.exec(e)!; return { name, data: JSON.parse(data) }; });
    assert.deepEqual([events[0].name, events[1].name, events.at(-1)!.name], ['queue', 'start', 'done']);
    assert.equal(events[1].data.parts, stretches(text).length);
    assert.equal(events.filter((e) => e.name === 'part').length, 3);
    const fixes = events.filter((e) => e.name === 'fix').map((e) => e.data), done = events.at(-1)!.data;
    assert.ok(fixes.some((f) => f.now === '' && text.slice(f.from, f.to) === 'a'), 'the same word twice');
    assert.deepEqual([done.fixes, done.checked], [fixes.length, done.identical]);
    const whole = await (await send({ text, stream: false })).json();
    assert.equal(whole.text, mended(text, fixes));
    assert.deepEqual(whole.fixes.map((f: { was: string; from: number; to: number }) => f.was), whole.fixes.map((f: { from: number; to: number }) => text.slice(f.from, f.to)));
    // `curl -T letter.txt`: the file goes up as it is and comes back as text, with everything around the typos where it was.
    const letter = `\n${text}\n\n`, put = (body: string, how = '', method = 'PUT') => fetch(`${url}/ask/typos${how}`, { method, body });
    for (const method of ['PUT', 'POST']) {
      const back = await put(letter, '?test', method);
      assert.match(back.headers.get('content-type')!, /^text\/plain/);
      assert.equal(await back.text(), mended(letter, (await (await send({ text: letter, stream: false })).json()).fixes));
    }
    const shown = await (await put(text, '?show&test')).text();
    assert.equal(shown, crossedOut(text, fixes));
    assert.equal((await fetch(`${url}/ask/typos`, { headers: { accept: 'text/html' }, redirect: 'manual' })).status, 302, 'a question that is only the word still goes to the page');
    for (const [body, why] of [['  \n', /curl -T letter.txt/], ['x '.repeat(3000), /up to 4000 letters, and this one has 6000/]] as const) {
      const no = await put(body), said = await no.text();
      assert.deepEqual([no.status, said.endsWith('\n'), said.startsWith('{')], [400, true, false]);
      assert.match(said, why);
    }
    const site = (await (await send({ text }, '/site/v1/typos')).text()).split(/(?<=\ndata: [^\n]*\n\n)/);
    for (const p of site) assert.ok(Buffer.byteLength(p) >= 4096);
    for (const [body, why] of [[{}, /must be JSON/], [{ text: ' ' }, /must be JSON/], [{ text: 'x '.repeat(3000) }, /4000 letters/]] as const) {
      const no = await send(body);
      assert.equal(no.status, 400);
      assert.match((await no.json()).error, why);
    }
    assert.ok(ASK.endsWith('\n\n'));
  } finally { await close(); }
});
