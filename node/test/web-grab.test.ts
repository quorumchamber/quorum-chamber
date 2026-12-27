import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { along, asksForAll, button, clean, front, given, HEAD, isLong, leadFor, lettersFor, lineFor, NOTHING, opening, pasted, read, sentAbout, sure, typeOn, words, type Grabbed, type Had, type Typed } from '../../web/src/lib/grab.ts';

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
  const g = read(press({ title: 'Ships', parts: [long] }).name!)!, all = given(g, 'Sum it up in three sentences.', '')!, one = given(g, 'Who was the captain of the third ship?', 'all')!;
  assert.equal(all.text, opening(g).text); assert.ok(all.keep && all.text.length <= HEAD + 10);
  assert.equal(given(g, 'What is the main point?', 'all'), null);
  assert.ok(!all.text.includes('Ada Example')); assert.ok(one.text.includes('Ada Example') && !one.keep && one.text.length < 2800);
  assert.match(lineFor(g, 'Who was the captain of the third ship?', 'Ada Example.')!, /Ada Example/);
  assert.equal(lineFor(g, 'Sum it up.', 'Ada Example.'), null);
  const short = { ...g, text: para(1) };
  assert.ok(given(short, 'Who left?', '')!.keep); assert.equal(given(short, 'Who left?', 'all'), null);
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
const type = (g: Grabbed, q: string, from: Typed = NOTHING, had: Had = '', talk = false) => {
  const leads: string[] = []; let t = from;
  for (let i = 1; i <= q.length; i++) { t = typeOn(g, t, q.slice(0, i), false); const { lead } = leadFor(g, t, had, talk); if (lead !== leads.at(-1)) leads.push(lead); }
  t = typeOn(g, t, q, true); const { lead } = leadFor(g, t, had, talk); if (lead !== leads.at(-1)) leads.push(lead);
  return { t, leads };
};
const books = (() => {
  const line = (i: number) => `Shelf ${i} of the library holds ${i % 7 ? 'maps' : 'letters'} from the years when ${['wool', 'salt', 'tin', 'silk', 'grain'][i % 5]} was carried over the ${['northern', 'eastern', 'western'][i % 3]} road, and ${i % 11 ? 'nobody' : 'a clerk'} has counted them since the ${['flood', 'fire', 'war', 'frost'][i % 4]}.`;
  return read(press({ title: 'The library', parts: [Array.from({ length: 120 }, (_, i) => (i === 83 ? 'The clerk who counted the silk letters after the fire was Bela Example, and he found four hundred and twelve of them.' : line(i))).join('\n')] }).name!)!;
})();

test('a code project: the part whose heading says what it is for, one short answer, and the line that has its command', () => {
  const filler = Array.from({ length: 60 }, (_, i) => `=== Part ${i} ===\nAfter you install the extra number ${i}, it installs more of what the installed parts of it want installed.`).join('\n');
  const text = `The tool helps you.\n${filler}\n=== Install Tool ===\nUse this in the folder of your own: $ pip install Tool\n=== Later ===\nMore of this and that stands here, with a number 7.`, g = { title: 'Tool', host: 'github.com', text, all: text, code: true } as Grabbed;
  const q = 'How do I install it?', found = given(g, q, '')!; assert.match(found.text, /Install Tool: Use this in the folder of your own: \$ pip install Tool/);
  assert.ok(sentAbout(q, found).startsWith(front(found)) && sentAbout(q, found).endsWith(`${q} Answer in one to three sentences, with the exact command if the text gives one.`));
  assert.ok(sentAbout('What is it for?', found).endsWith('for? Answer in one to three sentences.')); assert.ok(sentAbout('List every part of it', found).endsWith('part of it'));
  assert.ok(sentAbout(q, { ...found, page: { ...g, code: undefined } }).endsWith(q), 'a web page is asked about the way it was');
  assert.equal(lineFor(g, q, 'Run `pip install tool` in your terminal.'), 'Install Tool: Use this in the folder of your own: $ pip install Tool');
});

test('while a question is typed, what was read of the page stays in front and the next passages go after it', () => {
  const q = 'How many silk letters did the clerk find after the fire?', { t, leads } = type(books, q);
  assert.equal(leads[0], front(opening(books)), 'how the page begins, until a word says something');
  const own = leads.slice(1).map((l) => l.slice(0, l.lastIndexOf('\n\nQuestion: ')));
  assert.ok(own.length >= 2);
  for (let i = 1; i < own.length; i++) assert.ok(own[i].startsWith(own[i - 1]), `reading ${i} goes on from the one before`);
  assert.ok(leads[0].startsWith(own[0].slice(0, 1200)), 'it starts with what has been read already');
  assert.ok(own[0].length < 2800, 'and the first word adds a little to that');
  assert.ok(own.at(-1)!.includes('Bela Example'), 'and the line it is about is there');
  assert.ok(own.at(-1)!.length - own.at(-2)!.length < 1000, 'little is left to read once the typing rests');
  assert.equal(along(books, t, '')!.text.length + 'From a web page:\n\n'.length, own.at(-1)!.length);
  assert.equal(typeOn(books, t, q, true), t); assert.equal(typeOn(books, t, '', true), NOTHING);
});

test('a question put in the box in one go gets what it always got, and another question starts over', () => {
  const q = 'Who counted the silk letters?', one = typeOn(books, NOTHING, q, true);
  assert.equal(front(along(books, one, '')!), front(given(books, q, '')!));
  const next = typeOn(books, type(books, 'Which road was the tin carried over?').t, q, true);
  assert.deepEqual(next.got, one.got);
  const sum = typeOn(books, one, 'Sum it up in three sentences.', true);
  assert.equal(sum.got.length, 0); assert.ok(along(books, sum, '')!.keep); assert.equal(along(books, sum, 'all'), null);
});

test('after an answer only the talk is read again until the next question says what it is about', () => {
  const { leads } = type(books, 'And who counted the letters?', NOTHING, '', true);
  assert.ok(leads[0].startsWith('From a web page:\n\nThe library\nShelf 0 of') && leads[0].length < 1600, 'how the page begins is read before the question is there');
  assert.ok(leads[1].startsWith(leads[0]) && leads[1].length > leads[0].length);
  // When that has been given in the talk, it isn't given twice.
  assert.deepEqual(leadFor(books, NOTHING, 'start', true), { lead: 'From a web page:\n\nThe library\n', found: false, part: false });
  const again = type(books, 'And who counted the letters?', NOTHING, 'start', true).leads.at(-1)!;
  assert.ok(!again.includes('Shelf 0 of') && again.length < 2200);
});

test('what stays of a page in the talk is how it begins, and a question with nothing to look for goes on from the one before', () => {
  const one = given(books, 'Who counted the silk letters?', '')!, stays = `From a web page:\n\n${one.stays}`;
  assert.ok(front(one).startsWith(stays) && stays.length < 1600 && !one.keep, 'so it has been read when the talk goes on');
  assert.equal(given(books, 'Who counted the silk letters?', 'start')!.stays, undefined);
  for (const q of ['Why?', 'Are you sure?']) { assert.equal(given(books, q, 'start'), null, q); assert.equal(leadFor(books, typeOn(books, NOTHING, q, true), 'start', true).lead, '', q); }
  // All that opens the page is more than how it begins, and somebody who wants the gist gets it.
  assert.ok(given(books, 'Sum it up in three sentences.', 'start')!.keep);
});

test('the best of the page for the whole question is always in there, whatever its first words had brought', () => {
  for (const q of ['How many silk letters did the clerk find after the fire?', 'Which road was the tin carried over?', 'Has anybody counted the maps since the flood?']) {
    const at = given(books, q, '')!.text.split('\n'), typed = along(books, type(books, q).t, '')!.text;
    for (const l of at) assert.ok(typed.includes(l), `${q}: ${l}`);
  }
});

test('a word counts once it is finished, and a corrected one is not taken back', () => {
  assert.equal(sure('', 'How'), ''); assert.equal(sure('', 'How many '), 'How many '); assert.equal(sure('How many ', 'How many to'), 'How many ');
  assert.equal(sure('How many tok', 'How many toke'), 'How many tok'); assert.equal(sure('How many tokens', 'How many token'), 'How many tokens');
  assert.equal(sure('How many tokens', 'Who wrote '), 'Who wrote ');
});

const told = 'The council met on Tuesday to decide what happens to the old ferry terminal, which has stood empty since the bridge opened. ';
test('a long text pasted on its own is something to ask about, and a message with its own question stays a message', () => {
  const text = `The old terminal\n\n${told.repeat(6)}\n\nPaula Reyes put the repair at 2.1 million.\n\n${told.repeat(6)}`, got = pasted(text)!;
  assert.equal(got.page.title, 'The old terminal'); assert.equal(got.page.host, ''); assert.equal(got.q, ''); assert.equal(got.page.all, text);
  assert.ok(!got.page.text.startsWith('The old terminal') && got.page.text.includes('Paula Reyes'), 'its heading is its name, and short lines stay');
  assert.equal(pasted(told.repeat(12))!.page.title, 'Your text');
  const huge = pasted(told.repeat(1200))!.page;
  assert.ok(huge.cut && huge.all.length === 120_000 && !got.page.cut, 'about forty pages are taken, and it says so');
  assert.equal(pasted('Is this true?'), null); assert.equal(pasted(told.repeat(5)), null, 'a paragraph is a message');
  for (const own of [`${text}\n\nWho is Paula Reyes?`, `Summarize this:\n\n${text}`, `${text}\n\nTranslate it into Spanish`]) assert.equal(pasted(own), null, own.slice(-30));
  assert.equal(pasted(text, 'Who wrote this?'), null, 'and so is one that lands beside a question');
  assert.equal(pasted(Array.from({ length: 60 }, (_, i) => `const row${i} = read(${i}); // the row\nif (!row${i}) {\n  return null;\n}`).join('\n')), null, 'code goes in as it is');
});

test('a pasted text of a few pages is read whole, and a longer one is looked through', () => {
  const few = pasted(told.repeat(70))!.page, sum = given(few, 'Sum it up in three sentences.', '')!;
  assert.ok(few.text.length > 2 * HEAD && !isLong(few)); assert.equal(sum.text.length, few.text.length + 'Your text\n'.length);
  assert.ok(front(sum).startsWith('From a text:\n\nYour text\nThe council'));
  const book = `${long}\n${long.replace(/Ada Example/g, 'Bo Example').replace(/town number/g, 'village number')}`, many = pasted(`${book}\n\nWho was the captain of the third ship?`)!;
  assert.equal(many.q, 'Who was the captain of the third ship?', 'its question goes into the box when both are too long for one message');
  assert.ok(isLong(many.page)); assert.equal(pasted(book, 'Who?')!.q, '');
  const one = given(many.page, many.q, '')!;
  assert.ok(one.text.includes('Example') && one.text.length < 4600);
  // The floor takes a message of 1,200 letters for a text, so none that opens one may be shorter.
  assert.ok(`From a text:\n\n${one.stays}`.length >= 1200);
  assert.ok(front(given(many.page, 'Sum it up.', '')!).length < 12_500);
});

test('the count of tokens is near enough to stay under what the floor takes', () => {
  assert.equal(lettersFor('a few words', 100), 11);
  for (const [t, most] of [['\uc2dc\uc758\ud68c\ub294 \ud654\uc694\uc77c\uc5d0 \ubaa8\uc5ec \uc774\uc57c\uae30\ud588\ub2e4. ', 2200], ['0x8f3a91c2 7731, 99.4%; ', 6000], [told, 13_500]] as const) {
    const at = lettersFor(t.repeat(2000), 2500);
    assert.ok(at < most && at > most / 2, `${t}: ${at}`);
  }
});
