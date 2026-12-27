// A form filled in by GLM, as far as that can be told from its tokens alone: how often it has to be asked, and what is asked.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { answerOf, formed, plain, schemaOf, type Note } from '../devtools/glm-form.ts';
import { AHEAD, Ahead } from '../src/ahead.ts';
import { Alphabet, Pen, Source, formOf } from '../src/form.ts';
import { GLM_STOPS } from '../src/glm/chat.ts';
import { Filling } from '../src/glm/filling.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { Random } from './random-moe.ts';

const read = (f: string) => JSON.parse(readFileSync(new URL(`fixtures/${f}`, import.meta.url), 'utf8'));
/** Some of GLM's own tokens, and every single byte. */
async function some() {
  const t = read('glm-tokenizer.json').tokenizer, bytes = Object.keys((await new Random().readJson<{ model: { vocab: Record<string, number> } }>('tokenizer.json')).model.vocab).filter((k) => [...k].length === 1);
  for (const b of bytes) t.model.vocab[b] ??= Math.max(...Object.values(t.model.vocab as Record<string, number>)) + 1;
  return t;
}
// TOKENIZER=<file> takes all of them.
const tok = new Tokenizer(process.env.TOKENIZER ? JSON.parse(readFileSync(process.env.TOKENIZER, 'utf8')) : await some()), abc = new Alphabet(tok, GLM_STOPS), notes = read('notes.json') as Note[];

test('24 notes become tables in under half the times round the seats, and every table is the one it meant', (t) => {
  let one = 0, form = 0;
  for (const n of notes) {
    const a = plain(tok, n, AHEAD), b = formed(tok, abc, n); // it throws when the table isn't the right one
    assert.ok(b.trips < a.trips, n.name);
    one += a.trips; form += b.trips;
  }
  t.diagnostic(`${one} -> ${form}`);
  assert.equal(notes.length, 24);
  assert.ok(form < one / 2, `${one} -> ${form}`);
});

test('the form stands again as it stood after any token, and the rest comes out the same', () => {
  const n = notes[0], want = Buffer.from(answerOf(n)), most = 480, stop = GLM_STOPS[0], f = new Filling(new Pen(formOf(schemaOf(n)), abc, new Source(n.text)), most, [stop]), ids: number[] = [];
  const wants = () => { const rest = want.subarray(Buffer.concat(ids.map((i) => tok.bytesOf(i))).length).toString(), l = new Float64Array(tok.size); l[rest ? tok.encodeText(rest)[0] : stop] = 1; return l; };
  const on = () => { while (ids.at(-1) !== stop) { f.guess(ids, most - ids.length - 1, new Ahead(AHEAD), []); ids.push(f.draw(ids.length, wants()).next); } };
  on();
  const whole = [...ids], given = f.given;
  for (const at of [0, 1, 7, 20, 41, whole.length - 1]) { ids.length = at; on(); assert.deepEqual(ids, whole); assert.equal(f.given, given); }
});

test('before the form begins the model thinks, and it is brought back when that takes too long', () => {
  const end = tok.marks[0], word = tok.encodeText('a')[0], make = () => new Filling(new Pen(formOf({ type: 'object', properties: { a: { type: 'boolean' } } }), abc), 60, [GLM_STOPS[0]], { token: end, by: 5 });
  const wants = (id: number) => { const l = new Float64Array(tok.size); l[id] = 2; l[word] = 1; return l; };
  const long = make(), said: number[] = [];
  while (said.at(-1) !== end) said.push(long.draw(said.length, wants(word)).next);
  assert.deepEqual(said, [...Array(5).fill(word), end]);
  // It can't end its answer while it thinks, and may stop thinking when it likes.
  const short = make();
  assert.equal(short.draw(0, wants(GLM_STOPS[0])).next, word);
  assert.equal(short.draw(1, wants(end)).next, end);
  assert.equal(Buffer.from(tok.bytesOf(short.draw(2, undefined).next)).toString()[0], '{');
});
