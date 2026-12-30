// The link that makes the live model write an answer again (web/src/lib/again.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { checkOf, linkOf, marksOf, messagesOf, newSeed, postOf, readLink, TEMPERATURE, MOST, toldFor } = await import(new URL('../../web/src/lib/again.ts', import.meta.url).href);
const words = '"Keep shining. Your light guides ships safely to shore."'.split(' '), print = 'c2582214d7cfaccf31268ce0812b104f275df11d1e206ec9e9212a97548cf0d0';
const run = { q: 'What would you tell a lighthouse keeper, 100% & more #1?', seed: 'k3n8x2', max: 160, print, marks: marksOf(words, (w: string) => w.length / 2), told: 'plain' };

test('a link brings back what went into it, and never the answer', () => {
  const link = linkOf(run);
  assert.deepEqual(readLink(link.slice(link.indexOf('#'))), run);
  assert.ok(link.startsWith('/again/#') && link.length < 260);
  for (const w of words.map((x: string) => x.replace(/\W/g, '')).filter((x: string) => x.length > 2 && !run.q.includes(x))) assert.ok(!link.includes(w), w);
  assert.deepEqual(readLink(linkOf({ ...run, q: '\ub4f1\ub300\uc9c0\uae30\uc5d0\uac8c \ubb50\ub77c\uace0 \ud560\ub798? 🌊' }).split('#')[1])!.q, '\ub4f1\ub300\uc9c0\uae30\uc5d0\uac8c \ubb50\ub77c\uace0 \ud560\ub798? 🌊');
});

test('a link remembers what the model was told, and one from before links did still gets the first words', () => {
  const read = (l: string) => readLink(l.split('#')[1])!;
  assert.equal(read(linkOf(run)).told, 'plain');
  assert.equal(read(linkOf({ ...run, told: 'first' })).told, 'first');
  assert.ok(!linkOf({ ...run, told: 'first' }).includes('&i='), 'the old kind looks as it always did');
  const race = JSON.parse(readFileSync(new URL('../../web/src/data/race.json', import.meta.url), 'utf8'));
  assert.deepEqual(messagesOf('hi', 'first'), [{ role: 'system', content: race.intro }, { role: 'user', content: 'hi' }]);
  assert.equal(messagesOf('hi', 'plain')[0].content, 'You are a helpful assistant.');
  assert.equal(toldFor('What is Quorum?'), 'first');
  assert.equal(toldFor('Why is the sky blue?'), 'plain');
  const at = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.equal(at('../src/real/ofUs.ts'), at('../../web/src/lib/ofUs.ts'), 'the floor and the page tell the questions apart the same way');
});

test('a link that was cut short, stretched or made up is not one', () => {
  const p = new URLSearchParams(linkOf(run).split('#')[1]), but = (k: string, v: string | null) => { const c = new URLSearchParams(p); if (v === null) c.delete(k); else c.set(k, v); return readLink(`#${c}`); };
  assert.ok(but('q', 'Another question'));
  for (const [k, v] of [['q', ''], ['q', 'x'.repeat(401)], ['s', null], ['s', 'a b'], ['s', 'x'.repeat(65)], ['m', '0'], ['m', '201'], ['m', '1.5'], ['f', p.get('f')!.slice(1)], ['f', `${p.get('f')!.slice(0, 42)}_`], ['w', ''], ['w', 'abc'], ['w', 'ab'.repeat(201)]] as [string, string | null][]) assert.equal(but(k, v), null, `${k}=${v}`);
  assert.equal(readLink(''), null);
  assert.equal(readLink('#ask'), null);
});

test('a word is ticked off by what it is and where it stands', () => {
  assert.equal(checkOf('light', 3), checkOf('light', 3));
  const seen = new Set(Array.from({ length: 400 }, (_, i) => checkOf('light', i)));
  assert.ok(seen.size > 56, `${seen.size} of 64`);
  let slips = 0;
  for (let i = 0; i < 6400; i++) if (checkOf(`word${i}`, 7) === checkOf('light', 7)) slips++;
  assert.ok(slips > 50 && slips < 170, `${slips} of 6,400, about 100 expected`);
  assert.deepEqual(marksOf(['a', 'x'.repeat(99)], (w: string) => w.length).map((m: { wide: number }) => m.wide), [4, 63]);
});

test('seeds are ones the floor takes, and the page asks the way the live page does', () => {
  for (let i = 0; i < 50; i++) assert.match(newSeed(), /^[\w-]{12}$/);
  const floor = readFileSync(new URL('../src/real/floor-server.ts', import.meta.url), 'utf8'), live = readFileSync(new URL('../../web/src/components/RealChamber.tsx', import.meta.url), 'utf8');
  assert.ok(floor.includes(`Number(temperature ?? ${TEMPERATURE})`));
  // It asks for longer answers than a link does, so a link is offered for those that are no longer than one may be (test/long.test.ts).
  assert.ok(live.includes('t.toks.length <= MOST && <Resend') && live.includes('max: MOST'));
  assert.equal(MOST, 160);
});

test('a post on X carries the question, our name and the link that answers it again', () => {
  const link = 'https://quorumchamber.com/again/#q=x';
  const url = new URL(postOf('What is a mixture-of-experts model?', link));
  assert.equal(url.origin + url.pathname, 'https://x.com/intent/post');
  assert.equal(url.searchParams.get('url'), link);
  const text = url.searchParams.get('text')!;
  assert.ok(text.includes('“What is a mixture-of-experts model?”'), text);
  assert.ok(text.includes('@quorumchamber'), text);
  assert.ok(!text.includes(link), 'the link goes once, as the url');
  const long = 'Why do the ' + 'very '.repeat(40) + 'long questions get cut?';
  const cut = new URL(postOf(long, link)).searchParams.get('text')!.match(/“(.*)”/s)![1];
  assert.ok(cut.endsWith('…') && cut.length <= 101 && !/\s…$/.test(cut), cut);
  assert.ok(long.startsWith(cut.slice(0, -1)), 'cut at a word, from the start');
  const total = new URL(postOf(long, link)).searchParams.get('text')!.length + 1 + 23;
  assert.ok(total <= 280, `fits in a post with the link: ${total}`);
});
