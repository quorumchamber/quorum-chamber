import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { asksForAll, button, clean, front, given, HEAD, lineFor, opening, read, words } from '../../web/src/lib/grab.ts';

const para = (n: number) => `Paragraph ${n} says that a ship left the harbour of town number ${n} with a load of salt, and that nobody aboard knew how long the crossing would take them.`;
const long = Array.from({ length: 90 }, (_, i) => (i === 70 ? 'The captain of the third ship was Ada Example, who had sailed since she was eleven years old.' : para(i))).join('\n');

/** Runs the button's code on a made-up page and gives back what it opened. */
const press = (page: { title?: string; marked?: string; parts?: string[]; body?: string; blocked?: boolean }) => {
  const did: { to?: string; name?: string } = {}, w: Record<string, unknown> = {
    document: { title: page.title ?? 'A page', querySelectorAll: () => (page.parts ?? []).map((innerText) => ({ innerText })), body: { innerText: page.body ?? '' } },
    getSelection: () => page.marked ?? '', JSON, String,
    open: (to: string, name: string) => { if (page.blocked) return null; Object.assign(did, { to, name }); return {}; },
  };
  w.location = { hostname: 'www.example.org', set href(to: string) { did.to = to; did.name = w.name as string; } };
  const at = button('https://quorumchamber.com');
  assert.ok(at.startsWith('javascript:') && !/\s/.test(at));
  vm.runInNewContext(decodeURIComponent(at.slice(11)), w);
  return did;
};

test('the button takes the longest article of a page to the live chamber, and leaves the menus', () => {
  const did = press({ title: ' Ships  of salt ', parts: ['short', `Home\nMenu\n${long}`], body: `everything else\n${long}` }), g = read(did.name!)!;
  assert.equal(did.to, 'https://quorumchamber.com/live/?page');
  assert.equal(g.title, 'Ships of salt'); assert.equal(g.host, 'example.org');
  assert.ok(g.text.startsWith('Paragraph 0') && !g.text.includes('Menu'));
  assert.ok(words(g) > 2000);
});

test('what is marked goes first, a page without an article gives all it has, and a blocked window is no obstacle', () => {
  assert.deepEqual(read(press({ marked: para(1), parts: [long] }).name!)!.part, true);
  assert.ok(read(press({ parts: ['too short'], body: long }).name!)!.text.includes('Ada Example'));
  const did = press({ parts: [long], blocked: true });
  assert.equal(did.to, 'https://quorumchamber.com/live/?page'); assert.ok(read(did.name!)!.text.length > 5000);
});

test('a window with another name, or a broken one, brings nothing', () => {
  for (const n of ['', 'main', 'quorum:', 'quorum:{}', 'quorum:[1,2,3]', 'quorum:["a","b","c"]']) assert.equal(read(n), null, n);
});

test('a page is given once, and one thing on a long page is looked out for', () => {
  const g = read(press({ title: 'Ships', parts: [long] }).name!)!, all = given(g, 'Sum it up in three sentences.', false)!, one = given(g, 'Who was the captain of the third ship?', true)!;
  assert.equal(all.text, opening(g).text); assert.ok(all.keep && all.text.length <= HEAD + 10);
  assert.equal(given(g, 'What is the main point?', true), null);
  assert.ok(!all.text.includes('Ada Example')); assert.ok(one.text.includes('Ada Example') && !one.keep && one.text.length < 2800);
  assert.match(lineFor(g, 'Who was the captain of the third ship?', 'Ada Example.')!, /Ada Example/);
  assert.equal(lineFor(g, 'Sum it up.', 'Ada Example.'), null);
  const short = { ...g, text: para(1) };
  assert.ok(given(short, 'Who left?', false)!.keep); assert.equal(given(short, 'Who left?', true), null);
  assert.ok(front(all).endsWith('Question: '));
});

test('a question about the whole is told from a question about one thing', () => {
  for (const q of ['Sum it up in three sentences.', 'What is the main point?', 'tldr', 'Explain it to a ten-year-old.', 'Summarize this page', 'What should I remember from it?', 'What is this about?']) assert.ok(asksForAll(q), q);
  for (const q of ['Who was the captain?', 'What does it say about salt?', 'How many ships left?', 'When was it built?']) assert.ok(!asksForAll(q), q);
});

test('lines of a word or two are left out', () => assert.equal(clean('Home\nMenu\u00a0 item\nA sentence that is long enough to say something.\nA sentence that is long enough to say something.\nShare'), 'A sentence that is long enough to say something.'));

test('what a paper cites at its end is left out, and an appendix after it stays', () => {
  const cited = Array.from({ length: 12 }, (_, i) => `[${i}]\nA. Backlund and L. Petersson (2025)\nByteScale: training on more than 12,000 gpus, part ${i}.`).join('\n');
  const g = read(press({ title: 'Ships', parts: [`${long}\nReferences\n${cited}\nAppendix AHyper-Parameters\nThe rudder of every ship was nine meters long in this study.`] }).name!)!;
  assert.ok(!g.text.includes('12,000')); assert.ok(g.text.includes('nine meters')); assert.ok(g.all.includes('12,000'));
  const early = read(press({ title: 'Ships', parts: [`References\n${long}`] }).name!)!;
  assert.ok(early.text.length > 5000);
});
