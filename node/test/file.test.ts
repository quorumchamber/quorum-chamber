import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { get, request } from 'node:http';
import { after, before, test } from 'node:test';
import { answered, askedOf, fileOf, isName } from '../src/real/file.ts';
import { lineFor, textOf, unwrapped, words, type Grabbed } from '../src/read/grab.ts';
import { randomChamber } from './random-moe.ts';

const web = new URL('../../web/src/', import.meta.url), here = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const carol = readFileSync(new URL('../../web/public/carol.txt', import.meta.url), 'utf8');
const open = (s: string | Buffer, more = false) => { const p = fileOf(Buffer.from(s as string), more); assert.ok(typeof p !== 'string', p as string); return p as Grabbed; };
const why = (s: string | Buffer) => { const p = fileOf(Buffer.from(s as string)); assert.equal(typeof p, 'string'); return p as string; };
/** A text with its lines broken at a width, as in a mail. */
const fold = (t: string, wide: number) => t.split('\n').map((p) => p.split(' ').reduce((l, w) => (l.length && l.at(-1)!.length + w.length < wide ? [...l.slice(0, -1), `${l.at(-1)} ${w}`] : [...l, w]), [] as string[]).join('\n')).join('\n');

test('the floor looks a file through with the same code as the page', () => {
  for (const f of ['grab', 'lookup', 'holder']) assert.equal(here(`../src/read/${f}.ts`), readFileSync(new URL(`lib/${f}.ts`, web), 'utf8'), f);
  const number = (f: string) => /export const A_TEXT = ([\d_]+);/.exec(readFileSync(new URL(`lib/${f}.ts`, web), 'utf8'))?.[1];
  assert.ok(number('grab')); assert.equal(number('grab'), number('ask'));
});

test('lines broken at the width of a page are paragraphs again, and nothing else is touched', () => {
  const some = carol.slice(0, 20_000).trimEnd();
  assert.equal(unwrapped(fold(some, 72)), some);
  assert.equal(unwrapped(fold(some, 72).replace(/\n/g, '\r\n')), some);
  const same = (name: string, t: string) => assert.equal(unwrapped(t), t, name);
  same('whole paragraphs', some);
  same('a table', Array.from({ length: 30 }, (_, i) => `${i},Ann Example,${i * 40}.00,due by the third of the month,not paid`).join('\n'));
  same('a log', Array.from({ length: 30 }, (_, i) => `2026-12-27 11:0${i % 10}:12 seat ${i} answered its call to the floor in ${i} milliseconds`).join('\n'));
  same('a poem', Array.from({ length: 12 }, () => 'The road was long and all the lamps were out along the shore,\nAnd nobody would tell us what the harbour bell was for').join('\n'));
  const back = unwrapped('the members of the coun-\ncil met and the well-\nknown builder spoke of the har-\nbour. A well-known name is good to\n'.split('\n').map((l) => l && `and so it went on and on and on until ${l}`).join('\n').repeat(4).replace(/\nand so it went on and on and on until (cil|known|bour)/g, '\n$1 and so it went on and on and on until'));
  assert.ok(back.includes('council and') && back.includes('well-known and') && back.includes('harbour and'), back);
  const list = unwrapped(`${'the council of the town met on tuesday and spoke about the\n'.repeat(10)}- the first point of the evening was the new harbour wall, which\nhad fallen into the sea`);
  assert.ok(list.includes('\n- the first point') && list.includes('which had fallen'));
});

test('a file is taken as words, and what has none says how to get them out', () => {
  assert.match(why('%PDF-1.7\n%âãÏÓ'), /pdftotext report\.pdf - \| curl -T -/);
  assert.match(why(Buffer.from('504b0304140006000800', 'hex')), /textutil -convert txt/); assert.match(why('{\\rtf1\\ansi hello}'), /textutil/);
  for (const none of ['', ' \n\n', '12 34 56', '...']) assert.match(why(none), /^Send a text along: curl -T report\.txt/);
  assert.match(why(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 65, 66])), /not a text/);
  assert.equal(open(Buffer.from('\ufeffZoë paid. She was late, and she said so to everybody.', 'utf16le')).text, 'Zoë paid. She was late, and she said so to everybody.');
  assert.match(open(Buffer.from('Zo\xeb and Ren\xe9e paid 40 euros for the caf\xe9 on Tuesday.', 'latin1')).text, /^Zoë and Renée/);
  assert.equal(open('\ufeffAnn paid on Tuesday.').text, 'Ann paid on Tuesday.');
});

test('a page gives its words and not its menus, scripts or list of sources', () => {
  const p = (i: number) => `<p>Paragraph ${i} says that a <a href="/x">ship</a> left the harbour &amp; nobody aboard knew how long it would take&#46;</p>`;
  const page = open(`<!DOCTYPE html><html><head><title>Ships &mdash; a\nstory</title><style>p{color:red}</style></head><body><nav><a href=1>Everything about our harbour shop</a></nav><script>const a = "<p>never shown to anybody at all</p>";</script><main><h1>Ships</h1><ul><li><a href=2>Another story about something else</a></li></ul>${Array.from({ length: 20 }, (_, i) => p(i)).join('\n')}<!-- a note nobody should see in here --><p>The captain\nwas <b>Ada</b> Example, 1 < 2 as she said.</p><h2>References</h2><p>B. Example, The other book about ships, 1999.</p></main><footer>All rights reserved by the harbour shop</footer></body></html>`);
  assert.equal(page.title, 'Ships — a story');
  assert.ok(page.text.startsWith('Paragraph 0 says that a ship left the harbour & nobody aboard knew how long it would take.\nParagraph 1 '), page.text.slice(0, 200));
  assert.ok(page.text.endsWith('The captain was Ada Example, 1 < 2 as she said.'), page.text.slice(-200));
  assert.match(why('<html><body><div id="root"></div><script src="app.js"></script></body></html>'), /no words in that page/);
  // A source that goes on and on without ever closing anything is given up on at once.
  for (const bad of ['<html><script ', '<html><', '<html><a>', '<html><!--', '<html>&#', '<html><title', '<html><article>']) {
    const t = performance.now(); fileOf(Buffer.from(bad.repeat(150_000))); assert.ok(performance.now() - t < 1500, bad);
  }
});

test('one thing in a whole book is looked out for, and without a question it is summed up', () => {
  const book = open(fold(carol, 70)), one = askedOf(book, 'How many shillings a week does the clerk get?');
  assert.ok(words(book) > 25_000 && !book.cut && one.read < 900, `${words(book)} ${one.read}`);
  assert.ok(/fifteen shillings/i.test(one.content) && one.content.startsWith('From a text:\n\n') && one.content.endsWith('Question: How many shillings a week does the clerk get?'));
  assert.ok(askedOf(book, '').content.endsWith('Question: Sum it up in three sentences.'));
  assert.equal(askedOf(open('Ann signed it.'), '').ask, 'Sum it up in one sentence.');
  assert.ok(open(carol.repeat(5)).cut && open('Ann paid.', true).cut);
  const says = answered(book, one.ask, one.read, 'He earns fifteen shillings a week, says Scrooge.\x1b[2J', 4100);
  assert.match(says, /^\n {2}He earns fifteen shillings a week, says Scrooge\.\[2J\n\n {2}Closest line: “/); assert.match(says, /Looked through 2\d,\d{3} words and read the \d{3} that matter\. 4\.1 s\n {2}A small open model wrote the answer, so check what matters\.\n\n$/);
  assert.ok(says.split('\n').every((l) => l.length <= 78));
  const note = textOf('Ann paid.'); assert.match(answered(note, 'Who paid?', 2, 'Ann.', 900), /Read all 2 words\. 0\.9 s/);
  assert.match(answered(book, 'Sum it up.', 1700, 'A miser is visited.', 9000), /Read how it begins, 1,700 of 2\d,\d{3} words\./);
});

test('the line under an answer is found by its words when it has no name or number', () => {
  const book = open(`Mr. Klipspringer played the piano for the guests until the lamps went out.\n${carol}\nYou always have a green light that burns all night at the end of your dock.\nDoctor T. J. Example watched the road from a billboard over the ashes.`);
  assert.equal(lineFor(book, 'What color is the light at the end of the dock?', 'The light at the end of the dock is green.'), 'You always have a green light that burns all night at the end of your dock.');
  assert.equal(lineFor(book, 'What does Klipspringer play?', 'The text states that Mr. Klipspringer plays the piano.'), 'Mr. Klipspringer played the piano for the guests until the lamps went out.', 'and Mr. ends no sentence');
  assert.match(lineFor(book, 'Who is on the billboard?', 'Answer: Doctor T. J. Example.')!, /^Doctor T\. J\. Example watched/);
  for (const no of ['The text you provided does not contain the name of the dog.', 'It is not in the text.', 'Yes.']) assert.equal(lineFor(book, 'What was the name of the dog?', no), null, no);
});

test('the name curl puts behind an address is no question', () => {
  for (const p of ['/ask/report.txt', '/ask/my%20report.pdf', '/ask/who+signed+it/lease.md', '/ask/page.html']) assert.ok(isName(p), p);
  for (const p of ['/ask/', '/ask', '/ask/what+is+in+report.txt', '/ask/who+signed+it', '/ask/what+is+node.js']) assert.ok(!isName(p), p);
});

let room: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { room = await randomChamber(); });
after(async () => { await room.close(); });
const note = 'The council met on Tuesday. Paula Reyes signed the lease for the harbour, and Tom Hale paid the first 400 euros.';
const send = (path: string, body: string | Buffer = note, method = 'PUT') => fetch(`${room.url}/ask${path}`, { method, body: body as BodyInit });

test('a file sent to /ask/ is answered from, whether it has a question or not', async () => {
  for (const [path, method] of [['/who+signed+it?test', 'PUT'], ['/who+signed+it?test', 'POST'], ['?test', 'PUT'], ['/lease.txt?test', 'PUT']]) {
    const back = await send(path, note, method), said = await back.text();
    assert.equal(back.status, 200, said); assert.match(back.headers.get('content-type')!, /^text\/plain/);
    // Random weights write nonsense. What stands around it is ours.
    assert.match(said, /^\n {2}[\s\S]*\n {2}Read all 21 words\. \d+\.\d s\n {2}A small open model wrote the answer, so check what matters\.\n\n$/);
  }
  for (const [body, says] of [['', /Send a text along/], ['%PDF-1.4', /pdftotext/]] as const) {
    const no = await send('/who?test', body), said = await no.text();
    assert.equal(no.status, 400); assert.match(said, says); assert.ok(said.startsWith('\n  ') && said.endsWith('\n\n'));
  }
  assert.equal((await send('/table/who?test', 'Ann owes 40.')).status, 200, 'a table is still a table');
  const plain = await new Promise<string>((done) => get(`${room.url}/ask`, { headers: { accept: '*/*' } }, (r) => { let b = ''; r.on('data', (d) => (b += d)).on('end', () => done(b)); }));
  assert.match(plain, /curl -T report\.txt https:\/\/quorumchamber\.com\/ask\/who\+signed\+it/);
});

test('eight files at a time, and one whose sender left makes room', { timeout: 60_000 }, async () => {
  const chamber = room.floor.chamber!, ask = chamber.ask.bind(chamber);
  let go = () => {};
  const gate = new Promise<void>((ok) => (go = ok));
  chamber.ask = async (...a) => { await gate; return ask(...a); };
  const stop = new AbortController(), left = fetch(`${room.url}/ask/who?test`, { method: 'PUT', body: note, signal: stop.signal }).catch(() => null);
  const seven = Array.from({ length: 7 }, (_, i) => send(`/who+is+number+${i}?test`));
  const files = () => (room.floor as unknown as { files: number }).files;
  while (files() < 8) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await send('/who?test')).status, 429);
  stop.abort(); await left; go();
  assert.deepEqual((await Promise.all(seven)).map((r) => r.status), Array(7).fill(200));
  chamber.ask = ask;
  while (files() > 0) await new Promise((r) => setTimeout(r, 5));
  // One that is cut off while it is still being sent.
  const half = request(`${room.url}/ask/who?test`, { method: 'PUT', headers: { 'content-length': '5000' } });
  half.on('error', () => {}); half.write('The council'); await new Promise((r) => setTimeout(r, 50)); half.destroy();
  while (files() > 0) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await send('/who?test')).status, 200);
});
