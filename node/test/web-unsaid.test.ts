import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasAny, markedToks, marksIn, names, unsaid } from '../../web/src/lib/unsaid.ts';

const PAGE = 'The base model was trained on 28.5 trillion tokens by Zoë Åström in the United States. Eight cards were used, at −195.8 degrees, from 1908 to 2024. Italy sent 12,500 people.';
const off = (answer: string, q = '') => names(unsaid(answer, PAGE, q));

test('numbers and names that the page has are left alone, however they are written', () => {
  assert.deepEqual(off('Zoe Astrom trained it on 28.50 trillion tokens with 8 cards in the US.'), []);
  assert.deepEqual(off('It took 12500 Italian people. The coldest was -195.79 degrees, in the 1908s.'), []);
  assert.deepEqual(off('However, Therefore this is fine. I’ll say no more, Dr. Åström.'), []);
  assert.deepEqual(off('Tokens were counted. Cards too.'), []);
});

test('what the model brought along is marked where it stands', () => {
  const said = 'It was trained on 9 A100 GPUs by Volker Schlöndorff, who made The Lost Honour of Katharina Blum in 1975.', marks = unsaid(said, PAGE);
  assert.deepEqual(names(marks), ['9', 'A100 GPUs', 'Volker Schlöndorff', 'Lost Honour of Katharina Blum', '1975']);
  for (const m of marks) assert.equal(said.slice(m.from, m.to), m.text);
  assert.deepEqual(off('It went to Paul J. Crutzen, Eugene F. Stoermer and Paul J. Crutzen.'), ['Paul J. Crutzen', 'Eugene F. Stoermer']);
  assert.deepEqual(off('Maryam Mirzakhani won it.'), ['Maryam Mirzakhani']);
  assert.deepEqual(off('It cost 28.4 trillion.'), ['28.4']);
});

test('a name from the question is nothing it brought along, and neither is the counting of a list', () => {
  assert.deepEqual(off('Lisbon is a city.', 'Is Lisbon on it?'), []);
  assert.deepEqual(off('1. Tokens\n2. Cards\n**3.** People\n- Italy'), []);
  assert.deepEqual(off('The Tribe'), ['Tribe']);
});

test('the marks fall on the tokens they are on, without the space before', () => {
  const texts = ['It', ' has', ' ', '9', ' A', '100', ' cards', '.'], answer = texts.join('');
  assert.deepEqual(markedToks(texts, unsaid(answer, PAGE)), [false, false, false, true, true, true, false, false]);
  assert.equal(marksIn(answer, PAGE, 'q'), marksIn(answer, PAGE, 'q'));
  assert.notEqual(marksIn(answer, `${PAGE} 9 A100`, 'q').length, marksIn(answer, PAGE, 'q').length);
  assert.ok(hasAny('It was Italy in 1908.')); assert.ok(!hasAny('It is a page about boats.'));
});
