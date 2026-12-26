import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { along, asksForAll, button, clean, front, given, HEAD, leadFor, lineFor, NOTHING, opening, read, sure, typeOn, words, type Grabbed, type Typed } from '../../web/src/lib/grab.ts';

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

/** The question goes into the box letter by letter, and what is to be read is looked at after every one. */
const type = (g: Grabbed, q: string, from: Typed = NOTHING, had = false, talk = false) => {
  const leads: string[] = []; let t = from;
  for (let i = 1; i <= q.length; i++) { t = typeOn(g, t, q.slice(0, i), false); const { lead } = leadFor(g, t, had, talk); if (lead !== leads.at(-1)) leads.push(lead); }
  t = typeOn(g, t, q, true); const { lead } = leadFor(g, t, had, talk); if (lead !== leads.at(-1)) leads.push(lead);
  return { t, leads };
};
const books = (() => {
  const line = (i: number) => `Shelf ${i} of the library holds ${i % 7 ? 'maps' : 'letters'} from the years when ${['wool', 'salt', 'tin', 'silk', 'grain'][i % 5]} was carried over the ${['northern', 'eastern', 'western'][i % 3]} road, and ${i % 11 ? 'nobody' : 'a clerk'} has counted them since the ${['flood', 'fire', 'war', 'frost'][i % 4]}.`;
  return read(press({ title: 'The library', parts: [Array.from({ length: 120 }, (_, i) => (i === 83 ? 'The clerk who counted the silk letters after the fire was Bela Example, and he found four hundred and twelve of them.' : line(i))).join('\n')] }).name!)!;
})();

test('while a question is typed, what was read of the page stays in front and the next passages go after it', () => {
  const q = 'How many silk letters did the clerk find after the fire?', { t, leads } = type(books, q);
  assert.equal(leads[0], front(opening(books)), 'how the page begins, until a word says something');
  const own = leads.slice(1).map((l) => l.slice(0, l.lastIndexOf('\n\nQuestion: ')));
  assert.ok(own.length >= 2);
  for (let i = 1; i < own.length; i++) assert.ok(own[i].startsWith(own[i - 1]), `reading ${i} goes on from the one before`);
  assert.ok(own[0].length < 1500, 'the first word is worth only a little reading');
  for (const line of given(books, q, false)!.text.split('\n')) assert.ok(own.at(-1)!.includes(line), 'all that the whole question needs is there');
  assert.ok(own.at(-1)!.includes('Bela Example') && own.at(-1)!.length < 6000);
  assert.equal(along(books, t, false)!.text.length + 'From a web page:\n\n'.length, own.at(-1)!.length);
  assert.equal(typeOn(books, t, q, true), t); assert.equal(typeOn(books, t, '', true), NOTHING);
});

test('a question put in the box in one go gets what it always got, and another question starts over', () => {
  const q = 'Who counted the silk letters?', one = typeOn(books, NOTHING, q, true);
  assert.equal(front(along(books, one, false)!), front(given(books, q, false)!));
  const next = typeOn(books, type(books, 'Which road was the tin carried over?').t, q, true);
  assert.deepEqual(next.got, one.got);
  const sum = typeOn(books, one, 'Sum it up in three sentences.', true);
  assert.equal(sum.got.length, 0); assert.ok(along(books, sum, false)!.keep); assert.equal(along(books, sum, true), null);
});

test('after an answer only the talk is read again until the next question says what it is about', () => {
  const { leads } = type(books, 'And who counted the letters?', NOTHING, false, true);
  assert.equal(leads[0], 'From a web page:\n\n'); assert.ok(leads[1].startsWith('From a web page:\n\nThe library\n'));
  assert.deepEqual(leadFor(books, NOTHING, false, true), { lead: 'From a web page:\n\n', found: false, part: false });
});

test('a word counts once it is finished, and a corrected one is not taken back', () => {
  assert.equal(sure('', 'How'), ''); assert.equal(sure('', 'How many '), 'How many '); assert.equal(sure('How many ', 'How many to'), 'How many ');
  assert.equal(sure('How many tok', 'How many toke'), 'How many tok'); assert.equal(sure('How many tokens', 'How many token'), 'How many tokens');
  assert.equal(sure('How many tokens', 'Who wrote '), 'Who wrote ');
});
