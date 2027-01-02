// Answers that fill in a form: what may come next, what is given, and that an answer is whole whenever it has to end.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Alphabet, anyObject, BadForm, formOf, Pen, sketch, Source, type Form } from '../src/form.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { Arena } from '../src/real/arena.ts';
import { forward, generate, loadFloor, LocalExperts, seatCount, seeded, Session, Together } from '../src/real/moe.ts';
import { C, Random } from './random-moe.ts';

/** Every byte by itself, and some of the longer pieces a model's words are made of. TOKENIZER=<file> tries a real model's. */
const PIECES = ['","', '":"', '":', '"},{"', '"}', '{"', 'item', 'price', 'null', 'card', 'cash', ' lamp', '1', '12', '":[', '":["', '":[]', 'people'].map((s) => s.replaceAll(' ', '\u0120'));
async function small() {
  const j = await new Random().readJson<{ model: { vocab: Record<string, number>; merges: string[] } }>('tokenizer.json');
  let id = Math.max(...Object.values(j.model.vocab), 300);
  for (const p of PIECES) for (let n = 2; n <= p.length; n++) if (!(p.slice(0, n) in j.model.vocab)) { j.model.vocab[p.slice(0, n)] = ++id; j.model.merges.push(`${p.slice(0, n - 1)} ${p[n - 1]}`); }
  return j;
}
const tok = new Tokenizer(process.env.TOKENIZER ? JSON.parse(readFileSync(process.env.TOKENIZER, 'utf8')) : await small());
const END = tok.marks[0], abc = new Alphabet(tok, [END]);
const ONE = Array.from({ length: tok.size }, (_, id) => id).filter((id) => !tok.marks.includes(id) && tok.bytesOf(id).length === 1);
const ROWS = {
  type: 'array',
  items: { type: 'object', properties: { item: { type: 'string' }, price: { type: ['number', 'null'] }, how: { enum: ['card', 'cash'] } }, required: ['item', 'price', 'how'], additionalProperties: false },
};

/** Writes what somebody wants said, as far as the form lets it: the longest token of it that fits, or a token drawn by luck. */
function write(form: Form, want: string | null, most = 400, seed = 'a') {
  const pen = new Pen(form, abc), out: number[] = [], rand = seeded(seed);
  while (out.length < most) {
    const id = pen.full ? END : pen.next(most - out.length);
    if (id !== undefined) { out.push(id); if (id === END) break; continue; }
    let said = -1;
    if (want === null) for (let tries = 0; said < 0; tries++) { const id = tries < 3_000 ? Math.floor(rand() * tok.size) : tries - 3_000; if (pen.fits(id)) said = id; else assert.ok(tries < 3_000 + tok.size, 'nothing fits'); }
    else {
      const rest = Buffer.from(want).subarray(out.reduce((n, t) => n + tok.bytesOf(t).length, 0)), clean = tok.encodeText(rest.toString())[0];
      if (!rest.length) said = END;
      else for (const id of [...(rest.toString().startsWith('\ufffd') ? [] : [clean]), ...ONE.filter((id) => tok.bytesOf(id)[0] === rest[0])]) if (said < 0 && pen.fits(id)) said = id;
      assert.ok(said >= 0 && pen.fits(said), `that may not come after ${JSON.stringify(tok.decode(out).slice(-30))}`);
    }
    out.push(pen.take(said));
    if (said === END) break;
  }
  return { text: tok.decode(out.filter((t) => t !== END)), pen, tokens: out };
}

test('a table comes out as it was meant, in the tokens the model reads it as, and what the form knows is given', () => {
  const want = '[{"item":"oak shelf","price":45.5,"how":"card"},{"item":"a \\"good\\" lamp, für 3 €","price":null,"how":"cash"}]';
  const { text, pen, tokens } = write(formOf(ROWS), want);
  assert.equal(text, want);
  assert.equal(JSON.parse(text).length, 2);
  assert.deepEqual(tokens, [...tok.encode(want), END]);
  assert.ok(pen.given > tokens.length / 4, `${pen.given} of ${tokens.length} given`);
  assert.equal(pen.cut, false);
});

test('a list that may be empty is opened by the model, with the token it would say there', () => {
  const people = (least?: number) => formOf({ type: 'object', properties: { people: { type: 'array', items: { type: 'string' }, ...(least && { minItems: least }) } }, required: ['people'] });
  const givenOf = (pen: Pen) => { const ids: number[] = []; for (let id; (id = pen.next(300)) !== undefined;) ids.push(id); return new TextDecoder().decode(Uint8Array.from(ids.flatMap((id) => Array.from(abc.of(id)!)))); };
  const one = (text: string) => { const ids = tok.encode(text); assert.equal(ids.length, 1, text); return ids[0]; };
  const pen = new Pen(people(), abc);
  assert.equal(givenOf(pen), '{"people');
  assert.ok(pen.fits(one('":["')) && pen.fits(one('":[]')) && pen.fits(one('":[')));
  pen.take(one('":["'));
  const { text } = ((p) => { let t = '{"people":["'; for (const id of tok.encode('ann","bo"]}')) { assert.ok(p.fits(id)); p.take(id); t += new TextDecoder().decode(abc.of(id)!); for (let g; (g = p.next(300)) !== undefined;) t += new TextDecoder().decode(abc.of(g)!); if (p.full) break; } return { text: t }; })(pen);
  assert.deepEqual(JSON.parse(text), { people: ['ann', 'bo'] });
  assert.equal(givenOf(new Pen(people(1), abc)), '{"people":["');
});

test('a field that may be a string or null is opened by the model, with the quote it would say there', () => {
  const form = formOf({ type: 'object', properties: { order: { type: ['string', 'null'] } }, required: ['order'] });
  const givenOf = (pen: Pen) => { const ids: number[] = []; for (let id; (id = pen.next(300)) !== undefined;) ids.push(id); return new TextDecoder().decode(Uint8Array.from(ids.flatMap((id) => Array.from(abc.of(id)!)))); };
  const one = (text: string) => { const ids = tok.encode(text); assert.equal(ids.length, 1, text); return ids[0]; };
  const pen = new Pen(form, abc);
  assert.equal(givenOf(pen), '{"order');
  assert.ok(pen.fits(one('":"')) && pen.fits(one('":')));
  pen.take(one('":"'));
  let text = '{"order":"';
  for (const id of tok.encode('5521"}')) { assert.ok(pen.fits(id)); pen.take(id); text += new TextDecoder().decode(abc.of(id)!); for (let g; (g = pen.next(300)) !== undefined;) text += new TextDecoder().decode(abc.of(g)!); if (pen.full) break; }
  assert.deepEqual(JSON.parse(text), { order: '5521' });
  const none = new Pen(form, abc);
  givenOf(none);
  none.take(one('":'));
  assert.ok(none.fits(one('null')));
  none.take(one('null'));
  let rest = ''; for (let g; (g = none.next(300)) !== undefined;) rest += new TextDecoder().decode(abc.of(g)!);
  assert.equal(rest, '}');
});

test('whatever is drawn, by a hundred kinds of luck, is JSON in the form', () => {
  const forms: [string, Form, (v: any) => void][] = [
    ['rows', formOf(ROWS), (v) => { assert.ok(Array.isArray(v)); for (const r of v) { assert.deepEqual(Object.keys(r), ['item', 'price', 'how']); assert.ok(['card', 'cash'].includes(r.how)); assert.ok(r.price === null || typeof r.price === 'number'); } }],
    ['nested', formOf({ $defs: { P: { type: 'object', properties: { n: { type: 'integer' }, ok: { type: 'boolean' } } } }, type: 'object', properties: { all: { type: 'array', items: { $ref: '#/$defs/P' }, minItems: 1, maxItems: 3 }, name: { type: 'string', maxLength: 5 } } }),
      (v) => { assert.ok(v.all.length >= 1 && v.all.length <= 3); assert.ok([...v.name].length <= 5); for (const p of v.all) { assert.ok(Number.isInteger(p.n)); assert.equal(typeof p.ok, 'boolean'); } }],
    ['any object', anyObject(), (v) => assert.ok(typeof v === 'object' && v && !Array.isArray(v))],
    ['one of three', formOf({ enum: ['yes', 'no', 3] }), (v) => assert.ok(['yes', 'no', 3].includes(v))],
  ];
  for (const [name, form, right] of forms) for (let i = 0; i < 25; i++) {
    const { text, pen } = write(form, null, 60 + 12 * i, `${name}${i}`);
    let v: unknown;
    try { v = JSON.parse(text); } catch { assert.fail(`${name} ${i}: ${JSON.stringify(text)}`); }
    // One that had to be closed early is still the right shape.
    if (name !== 'one of three' || !pen.cut) right(v);
  }
});

test('the rest of a field is read ahead in the text, and a guess is never more than a guess', () => {
  const text = 'Ana Ruiz (ana.ruiz@tiles.example) paid 1,150.40 and\n Bo Lind, bo@freight.example, paid 88.', form = formOf({ type: 'array', items: { type: 'object', properties: { who: { type: 'string' }, mail: { type: 'string' }, paid: { type: 'string' } } } });
  const want = '[{"who":"Ana Ruiz","mail":"ana.ruiz@tiles.example","paid":"1,150.40"},{"who":"Bo Lind","mail":"bo@freight.example","paid":"88"}]';
  const plain = write(form, want).tokens, pen = new Pen(form, abc, new Source(text)), out: number[] = [];
  const draw = () => { const id = pen.full ? END : pen.next(999); if (id === undefined) { const said = plain[out.length]; assert.ok(pen.fits(said)); assert.equal(pen.take(said), said); out.push(said); return said; } out.push(id); return id; };
  let trips = 0, next = draw();
  while (next !== END) {
    trips++;
    for (let id; !pen.full && (id = pen.next(999)) !== undefined;) out.push(id);
    const guess = pen.guess(28);
    next = draw();
    for (const g of guess) { if (next !== g.id || next === END) break; next = draw(); }
  }
  assert.deepEqual(out, plain);
  assert.equal(tok.decode(out.slice(0, -1)), want);
  assert.ok(trips < plain.length / 5, `${trips} trips for ${plain.length} tokens`);
});

test('where a field begins and ends in a text', () => {
  const s = new Source('The hotel was 318.00, wifi 12.\n14 Mill Lane, two bedrooms; mail tom.reyes@x.example.'), cut = (begun: string, words?: number, from = 0) => { const at = s.find(begun, from); return at < 0 ? null : s.text.slice(at, s.end(at, at + begun.length, words)); };
  assert.equal(cut('3'), '318.00'); assert.equal(cut('ifi'), null); assert.equal(cut('12'), '12'); assert.equal(cut('14 Mill'), '14 Mill Lane');
  assert.equal(cut('to'), 'tom.reyes@x.example'); assert.equal(cut('two', 2), 'two bedrooms'); assert.equal(cut('HOTEL'), 'hotel'); assert.equal(cut('18.00'), null);
});

test('a sum is found whether its thousands are written together or not, and the answer goes on from there', () => {
  const s = new Source('Invoice 2041: $1,280, nine days late. 12 in all; then 3,975.50 from Omni, 1,200,300 in total'), read = (begun: string, from = 0) => { const c = s.cut(begun, from); return c && c.source.text.slice(c.at, c.source.end(c.at, c.at + begun.length, 1)); };
  assert.equal(read('128'), '1280'); assert.equal(read('1,2'), '1,280'); assert.equal(read('39'), '3975.50'); assert.equal(read('1200'), '1200300');
  assert.equal(read('12'), '12', 'what stands there as it is comes first'); assert.equal(read('77'), null);
  const { source, at } = s.cut('3975', 0)!;
  assert.ok(s.text.slice(s.here(source, at)).startsWith('3,975.50')); assert.ok(s.text.slice(s.here(source, at + 7)).startsWith(' from Omni'));
});

test('letters as they are written come first', () => {
  const s = new Source('It leaves at 9 for LHR, tonight Tigers play'), word = (begun: string) => s.text.slice(s.find(begun, 0)).split(/[ ,]/)[0];
  assert.deepEqual(['L', 'T', 'l', 'TON'].map(word), ['LHR', 'Tigers', 'leaves', 'tonight']);
});

test('what is asked about a text is not more of it', () => {
  const s = new Source('Ana owes 40.\n\nBo owes 1,250.\n\nWrite a row for each thing in the text above.'), after = (what: string) => s.text.indexOf(what) + what.length, c = s.cut('125', 0)!;
  assert.ok(s.more(after('40'))); assert.ok(!s.more(after('1,250')));
  assert.equal(c.source.text.slice(c.at, c.source.end(c.at, c.at + 3, undefined)), '1250'); assert.ok(!c.source.more(c.at + 4));
  assert.ok(new Source('Make a list of these.\n\nAna owes 40. Bo owes 1,250.').more(35), 'asked first, the text comes last');
  assert.ok(new Source('Ana owes 40. Bo owes 50 as well').more(12));
});

test('a real run comes out the same with guesses and without, to the last number', async () => {
  const a = new Arena(), src = new Random(), f = await loadFloor(a, src, C), all = new LocalExperts(a, C), bytes = new Tokenizer(await src.readJson('tokenizer.json')), letters = new Alphabet(bytes, C.eos), text = [...'abcdefghijklmnopqrstuvwxyz0123456789'].join(' ');
  await all.load(src, Array.from({ length: seatCount(C) }, (_, i) => i), 4);
  const form = formOf({ type: 'array', items: { type: 'object', properties: { a: { type: 'string', maxLength: 6 }, b: { type: 'string', maxLength: 3 } } }, minItems: 3, maxItems: 5 });
  let tried = 0;
  for (const seed of ['1', '2', '3']) {
    const run = (ahead: number) => generate(a, f, bytes.encode(text), async (_l, x, jobs) => all.answer(x, jobs), { maxNew: 300, temperature: 1.2, topP: 0.95, seed, ahead, pen: new Pen(form, letters, new Source(text)) }), [with8, without] = [await run(8), await run(0)];
    assert.deepEqual(with8.tokens, without.tokens); assert.equal(with8.fingerprint, without.fingerprint);
    assert.ok(JSON.parse(bytes.decode(with8.tokens.slice(0, -1))).length >= 3);
    tried += with8.ahead.tried;
  }
  assert.ok(tried > 0, 'some guesses were tried');
});

test('the opening of a form is read with the end of the question, and nothing is asked that it already says', async () => {
  const a = new Arena(), src = new Random(), f = await loadFloor(a, src, C), all = new LocalExperts(a, C), bytes = new Tokenizer(await src.readJson('tokenizer.json')), letters = new Alphabet(bytes, C.eos);
  await all.load(src, Array.from({ length: seatCount(C) }, (_, i) => i), 4);
  const form = formOf({ type: 'array', items: { type: 'object', properties: { name: { type: 'string', maxLength: 6 } } }, minItems: 1, maxItems: 2 }), experts = async (_l: number, x: Parameters<typeof all.answer>[0], jobs: Parameters<typeof all.answer>[1]) => all.answer(x, jobs);
  for (const [text, together] of [['Who came?', new Together(a, f)], ['Who came? '.repeat(9), undefined], ['Who came? '.repeat(9), new Together(a, f)]] as const) {
    const prompt = bytes.encode(text), read: number[] = [], said: number[] = [], given: boolean[] = [];
    const r = await generate(a, f, prompt, experts, { maxNew: 60, temperature: 0, topP: 1, seed: 'x', ahead: 8, together, pen: new Pen(form, letters, new Source(text)) }, (s) => {
      if (s.prefill) read.push(...s.routes.map((_, k) => s.index + k)); else { said.push(s.token); given.push(!!s.given); assert.equal(s.routes[0].length, C.layers); }
    });
    assert.ok(read.length === prompt.length && read.at(-1) === prompt.length - 1);
    assert.deepEqual(said, r.tokens.slice(0, said.length));
    assert.equal(bytes.decode(said.slice(0, given.indexOf(false))), '[{"name":"');
    // Read again from the first letter in one go: the numbers behind every word it was asked for are the ones in the fingerprint.
    const after = (await forward(a, f, new Session(C), [...prompt, ...r.tokens], experts, true)).after, fp = createHash('sha256');
    for (const [k] of r.tokens.entries()) if (!given[k] && k < said.length) fp.update(new Uint8Array(after[prompt.length - 1 + k].buffer));
    assert.equal(r.fingerprint, fp.digest('hex'));
  }
});

test('nothing outside the form fits', () => {
  const pen = new Pen(formOf(ROWS), abc);
  assert.equal(pen.next(300) === undefined || pen.given > 0, true);
  for (const bad of ['Sure', ' Here', '```', ' {']) assert.equal(pen.fits(tok.encodeText(bad)[0]), false, bad);
  for (const id of tok.marks) assert.equal(pen.fits(id), false);
  assert.equal(pen.fits(END), false);
});

test('letters of several bytes may be cut anywhere between tokens, and never end half', () => {
  const want = '"日本語 🦊 é"', { text } = write(formOf({ type: 'string' }), want);
  assert.equal(text, want);
  for (let most = 24; most < 60; most++) JSON.parse(write(formOf({ type: 'string' }), null, most, `cut${most}`).text);
});

test('a schema this floor cannot keep to is turned down, in words that say why', () => {
  const no = (s: unknown, why: RegExp) => assert.throws(() => formOf(s), (e: Error) => e instanceof BadForm && why.test(e.message), JSON.stringify(s));
  no({ type: 'string', pattern: '^a' }, /pattern/);
  no({ type: 'number', minimum: 0 }, /minimum/);
  no({ type: 'object', properties: { a: { type: 'date' } } }, /"a": type "date"/);
  no({ $defs: { T: { type: 'object', properties: { t: { $ref: '#/$defs/T' } } } }, $ref: '#/$defs/T' }, /contains itself/);
  no({ type: 'object', properties: { a: { type: 'string' } }, additionalProperties: { type: 'string' } }, /named in properties/);
  no({ type: ['string', 'null'], minimum: 2 }, /minimum/);
  no({ type: 'array', items: { type: 'string' }, minItems: 5000 }, /minItems/);
  formOf({ type: ['string', 'null'], maxLength: 4 });
});

test('the model is shown the form in plain words', () => {
  assert.equal(sketch(ROWS), '[{"item": text, "price": number or null, "how": "card" or "cash"}, ...]');
  assert.equal(sketch({ type: 'object', properties: { when: { type: 'string', description: 'the day' } } }), '{"when": text (the day)}');
});
