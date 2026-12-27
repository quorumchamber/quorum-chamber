// How often GLM has to go round its seats to put 24 messy notes into tables, if it says what is right: a token at a time,
// with the guesses the floor makes in any conversation, and with a form (src/glm/filling.ts). No weights and no seats are
// needed for that, only its tokenizer. One time round is 75 waits, one for every layer that has seats.
//   npx tsx devtools/glm-form.ts <tokenizer.json of GLM-5.2> [out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { AHEAD, Ahead } from '../src/ahead.ts';
import { Alphabet, Pen, Source, askedFor, formOf } from '../src/form.ts';
import { GLM_STOPS, chatTokens } from '../src/glm/chat.ts';
import { Filling } from '../src/glm/filling.ts';
import { GLM_FLOOR } from '../src/glm/floor.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';

export type Note = { name: string; columns: string[]; text: string; rows: string[][] };
type Letters = Pick<Tokenizer, 'encode' | 'encodeText' | 'bytesOf' | 'size' | 'marks' | 'stream'>;
const STOP = GLM_STOPS[0], MOST = 480;

export const schemaOf = (n: Note) => ({ type: 'array', items: { type: 'object', properties: Object.fromEntries(n.columns.map((c) => [c, { type: 'string' }])) } });
/** The right answer, as JSON without spaces: the shortest way to put it. */
export const answerOf = (n: Note) => JSON.stringify(n.rows.map((r) => Object.fromEntries(n.columns.map((c, i) => [c, r[i]]))));

/** Times round the seats when a word waits for the one before it, except for guesses that turn out right. `ahead` 0: no guesses. */
export function plain(tok: Letters, n: Note, ahead: number) {
  const prompt = chatTokens(tok, [{ role: 'user', content: `${n.text}\n\n${askedFor(schemaOf(n))}` }]), want = [...tok.encodeText(answerOf(n)), STOP], guesser = new Ahead(ahead);
  let said = 1, trips = 0;
  for (; said < want.length; trips++) {
    const guess = guesser.guess([...prompt, ...want.slice(0, said)], want.length - said - 1);
    let right = 0;
    while (right < guess.length && guess[right] === want[said + right]) right++;
    guesser.learn(guess.length, right);
    said += right + 1;
  }
  return { trips, tokens: want.length - 1 };
}

/** The same with a form. The model says the next piece of the right answer whenever it is asked. */
export function formed(tok: Letters, abc: Alphabet, n: Note) {
  const want = Buffer.from(answerOf(n)), pen = new Pen(formOf(schemaOf(n)), abc, new Source(n.text)), said: number[] = [], ahead = new Ahead(AHEAD);
  const lead: number[] = [];
  for (let id; (id = pen.next(MOST - lead.length)) !== undefined;) lead.push(id);
  const f = new Filling(pen, MOST - lead.length, [STOP]), bytes = (ids: number[]) => Buffer.concat(ids.map((i) => tok.bytesOf(i)));
  const wants = () => {
    const rest = want.subarray(bytes([...lead, ...said]).length).toString(), logits = new Float64Array(tok.size);
    logits[rest ? tok.encodeText(rest)[0] : STOP] = 1;
    return logits;
  };
  said.push(f.draw(0, wants()).next);
  let trips = 0;
  /** What every trip brought, the first of them the question's own. */
  const pieces = [[...lead, said[0]]];
  /** The end of the form goes out by itself, and the answer with it. */
  const end = () => { const tail = f.rest(said.length, said.at(-1)!).map((d) => d.next); said.push(...tail); pieces.at(-1)!.push(...tail); };
  end();
  for (; said.at(-1) !== STOP; trips++) {
    const guess = f.guess(said, MOST - lead.length - said.length - 1, ahead, []);
    let right = 0;
    for (let k = 0; ; k++) {
      const { next } = f.draw(said.length, f.asked(k) ? wants() : undefined);
      said.push(next);
      if (next === STOP || next !== guess[k]) break;
      right++;
    }
    ahead.learn(...f.tally(right));
    pieces.push(said.slice(-right - 1));
    end();
  }
  const text = bytes([...lead, ...said.slice(0, -1)]).toString();
  if (text !== want.toString()) throw new Error(`${n.name}: ${text}`);
  return { trips, tokens: lead.length + said.length - 1, given: lead.length + f.given, ...ahead.tally, pieces: pieces.map((p) => p.filter((id) => id !== STOP).map((id) => bytes([id]).toString())) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const tok = new Tokenizer(JSON.parse(readFileSync(process.argv[2], 'utf8'))), abc = new Alphabet(tok, GLM_STOPS), notes = JSON.parse(readFileSync(new URL('../test/fixtures/notes.json', import.meta.url), 'utf8')) as Note[];
  const all = notes.map((n) => ({ name: n.name, rows: n.rows.length, columns: n.columns.length, one: plain(tok, n, 0), guessed: plain(tok, n, AHEAD), form: formed(tok, abc, n) }));
  for (const a of all) console.log(`${a.name.padEnd(12)} ${a.rows}×${a.columns}  ${a.one.trips} -> ${a.guessed.trips} -> ${a.form.trips}  (${a.form.tokens} tokens, ${a.form.given} given, ${a.form.right}/${a.form.tried} guesses right)`);
  const sum = (pick: (a: (typeof all)[number]) => number) => all.reduce((s, a) => s + pick(a), 0), total = { one: sum((a) => a.one.trips), guessed: sum((a) => a.guessed.trips), form: sum((a) => a.form.trips), tokens: sum((a) => a.form.tokens), given: sum((a) => a.form.given), cells: sum((a) => a.rows * a.columns) }, seated = GLM_FLOOR.layers - GLM_FLOOR.dense;
  console.log(total, `waits: ${total.one * seated} -> ${total.guessed * seated} -> ${total.form * seated}`);
  if (process.argv[3]) writeFileSync(process.argv[3], `${JSON.stringify({ day: new Date().toISOString().slice(0, 10), waits: seated, total, notes: all }, null, 1)}\n`);
}
