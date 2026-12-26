import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asksNow, boxes, fromBox, holder, saysNow } from '../../web/src/lib/holder.ts';
import { cut, lookUp } from '../../web/src/lib/lookup.ts';

const OFFICE = `{{Short description|Head of state of Poland}}\n{{Infobox official post\n| post = President\n| body = Poland\n| incumbent_since = 6 August 2025\n| incumbent = [[Karol Nawrocki]]\n}}\n{{Politics of Poland}}\n\nThe '''president of Poland''' is the [[head of state]] of [[Poland]].`;

test('a question about today is told from one about the past', () => {
  for (const q of ['Who is the president of Poland?', "Who's the CEO of Apple?", 'who is Apple’s CEO', 'Who is the coach of Real Madrid?', 'Who is currently the richest person?', 'What is the latest iPhone?']) assert.equal(asksNow(q), true, q);
  for (const q of ['Who was the president of Poland?', 'Who was the second president of the United States?', 'Who is the first president of Poland?', 'Who is the author of Dune?', 'Who won Expo 2025?', 'When did the Titanic sink?', 'Who was king in 1066?']) assert.equal(asksNow(q), false, q);
});

test('the box at the top of an article says who holds a post', () => {
  assert.equal(holder('Who is the president of Poland?', OFFICE), 'The incumbent is Karol Nawrocki, since 6 August 2025.');
  assert.equal(holder('Who is the mayor of London?', '{{Infobox official post\n| incumbent = [[Sadiq Khan|The Lord Khan of Tooting]]<ref name="a">x | y</ref>\n| incumbent_since = {{start date|2016|05|09|df=yes}}\n}}'), 'The incumbent is Sadiq Khan, since 9 May 2016.');
  assert.equal(holder('Who is the mayor of New York City?', '{{Infobox official post\n| incumbent = [[Mayoralty of Zohran Mamdani|Zohran Mamdani]]\n| incumbentsince = January 1, 2026\n}}'), 'The incumbent is Zohran Mamdani, since January 1, 2026.');
  // A template in place of a name says nothing we can read.
  assert.equal(holder('Who is the pope?', '{{Infobox\n| incumbent = {{Current Pope}}\n| incumbent_note = {{Current Pope/Election Date}}\n}}'), null);
  assert.equal(holder('Who is the president of Poland?', 'No box here.'), null);
});

test('a company names its people by what they do, in every shape such a list comes in', () => {
  const apple = '{{Infobox company\n| name = Apple Inc.\n| key_people = {{Unbulleted list\n | [[Tim Cook]] ([[chairman]])\n | [[John Ternus]] ([[CEO]])\n }}\n| industry = x\n}}';
  assert.equal(holder('Who is the CEO of Apple?', apple), 'The CEO is John Ternus.');
  assert.equal(holder('Who is the chairman of Apple?', apple), 'The chairman is Tim Cook.');
  assert.equal(holder('Who is the CEO of Microsoft?', '{{Infobox company\n| key_people = {{ubl|[[Satya Nadella]] ([[chairman]] and [[Chief executive officer|CEO]])|[[Brad Smith (American lawyer)|Brad Smith]] ([[Vice-Chairman|vice chairman]])\n|Bill Gates<!-- not [[linked]] --> ([[adviser|technical adviser]])}}\n| x = y\n}}'), 'The CEO is Satya Nadella.');
  assert.equal(holder('Who is the CEO of OpenAI?', '{{Infobox company\n| key_people = {{Unbulleted list\n| [[Bret Taylor]] ([[Chair (officer)|chairman]])\n| Greg Brockman ([[President (corporate title)|president]] and CEO of Applications)<ref>{{Cite news|title=a|b=c}}</ref>\n| Sam Altman ([[Chief executive officer|CEO]])\n}}\n| x = y\n}}'), 'The CEO is Sam Altman.');
  assert.equal(holder('Who is the CEO of Nike?', '{{Infobox company\n| key_people = {{unbulleted list|class=nowrap|[[Philip Knight]]<br/>([[Chairperson|chairman]] emeritus)|[[Elliott Hill]] <br />([[President (corporate title)|president]] and [[Chief executive officer|CEO]])<ref>{{cite web |url=https://x.y |title=a}}</ref>}}\n| x = y\n}}'), 'The CEO is Elliott Hill.');
  assert.equal(holder('Who is the CEO of Coca-Cola?', '{{Infobox company\n| key_people = {{ubl|[[James Quincey]]<br />{{small|(Executive Chairman)}}|[[Henrique Braun]]<br />{{small|(CEO)}}|John Murphy<br />{{small|(President and CFO)}}}}\n| x = y\n}}'), 'The CEO is Henrique Braun.');
  assert.equal(holder('Who is the CEO of Netflix?', '{{Infobox company\n| key_people = {{Plainlist|\n* Jay Hoag ([[Chairman of the board|Chairman]])\n* [[Ted Sarandos]] ([[Chief executive officer|co-CEO]])\n* [[Greg Peters (businessman)|Greg Peters]] (co-CEO)\n}}\n| x = y\n}}'), 'The co-CEOs are Ted Sarandos and Greg Peters.');
  assert.equal(holder('Who is the CEO of Apple?', OFFICE), null);
});

test('a line put together from a box is told from one an article has', () => {
  for (const s of ['The incumbent is Karol Nawrocki, since 6 August 2025.', 'The CEO is John Ternus.', 'The head coach is JJ Redick.', 'The co-CEOs are Ted Sarandos and Greg Peters.']) { assert.equal(fromBox(s), true, s); assert.equal(saysNow(s), true, s); }
  for (const s of ['The incumbent president is Donald Trump, who assumed office on January 20, 2025.', 'Mark Carney is the current prime minister of Canada, taking office on March 14, 2025.']) assert.equal(fromBox(s), false, s);
});

test('a club names its coach', () => {
  assert.equal(holder('Who is the coach of Real Madrid?', '{{Infobox football club\n| chairman = [[Florentino Pérez]]\n| manager = [[José Mourinho]]\n| league = x\n}}'), 'The coach is José Mourinho.');
  assert.equal(holder('Who is the head coach of the Los Angeles Lakers?', '{{Infobox basketball club\n| president = [[Rob Pelinka]]\n| coach = [[JJ Redick]]\n}}'), 'The head coach is JJ Redick.');
});

test('an article says it in its own words too', () => {
  for (const s of ['The incumbent president is Donald Trump, who assumed office on January 20, 2025.', 'Mark Carney is the current prime minister of Canada, taking office on March 14, 2025.', 'Ternus is an executive who has been the chief executive officer (CEO) of Apple since September 1, 2026.', 'The current prime minister, Andy Burnham, has been married since 2000.', 'The coach is José Mourinho.', 'He is the CEO of Ford Motor Company, a board member of McDonald’s, and former board member of Harley-Davidson.', 'Elliott Hill, born 2 October 1963, is the president and CEO of Nike.']) assert.equal(saysNow(s), true, s);
  for (const s of ['The first president of Poland, Gabriel Narutowicz, was sworn in on 11 December 1922.', 'The incumbent wields both significant legislative and executive powers.', 'No incumbent prime minister has ever lost their own seat.', 'The president of Poland is the head of state of Poland.', 'She was the CEO of a modeling agency.']) assert.equal(saysNow(s), false, s);
});

test('today’s holder comes first, and the ones before stay out of the way', async () => {
  const past = 'The first president of Poland, Gabriel Narutowicz, was sworn in as president of the Second Polish Republic on 11 December 1922. He was elected by the National Assembly under the terms of the 1921 March Constitution.';
  const page = { title: 'President of Poland', extract: `The president of Poland, officially the president of the Republic of Poland, is the head of state of Poland.\n${past}\n${past.replace('first', 'next')}` }, asked: string[] = [];
  const get = async (url: string) => { const p = new URL(url).searchParams; asked.push(p.get('gsrsearch') ?? p.get('titles')!); return { query: { pages: p.get('rvprop') ? [{ title: page.title, revisions: [{ slots: { main: { content: OFFICE } } }] }] : [{ ...page, index: 1 }] } }; };
  const found = await lookUp('Who is the president of Poland?', 1500, undefined, get);
  assert.match(found!.text, /^President of Poland\nThe incumbent is Karol Nawrocki, since 6 August 2025\./);
  assert.ok(found!.text.length < 900);
  assert.equal(asked.length, 4);
  assert.ok(asked.some((a) => a === `president Poland ${new Date().getFullYear()}`));
  // A question about the past is read as it always was.
  assert.doesNotMatch((await lookUp('Who was the first president of Poland?', 1500, undefined, get))!.text, /incumbent/);
  assert.match(cut('Who was the first president of Poland?', [{ title: page.title, text: page.extract }], 1500)!.text, /Narutowicz/);
});

test('with the line from the box, no other person’s article goes along', () => {
  const found = cut('Who is the mayor of Berlin?', [{ title: 'Governing Mayor of Berlin', text: 'The incumbent is Kai Wegner, since 27 April 2023.\nThe official title Governing Mayor was introduced in the constitution of Berlin of 1948.' }, { title: 'Stefan Evers', text: 'Stefan Evers is a politician in Berlin. He has been serving as Deputy Governing Mayor of Berlin, a mayor beside the mayor of Berlin, since 2023.' }], 1500)!;
  assert.deepEqual(found.from.map((f) => f.title), ['Governing Mayor of Berlin']);
  assert.match(found.text, /Kai Wegner/);
});

test('a list or a season leads to its club, and a deputy or a second team is left out', () => {
  assert.deepEqual(boxes('Who is the manager of Liverpool?', ['List of Liverpool F.C. managers', 'Liverpool F.C. Women', 'Jürgen Klopp', '2026–27 Liverpool F.C. season', '2026–27 Premier League']), ['Liverpool F.C.', 'Jürgen Klopp']);
  assert.deepEqual(boxes('Who is the president of Switzerland?', ['Vice President of Switzerland', 'President of the Swiss Confederation', 'List of presidents of Switzerland']), ['President of the Swiss Confederation']);
  assert.deepEqual(boxes('Who is the CEO of Ford?', ['Katie Ford (CEO)', 'List of leaders of the Ford Motor Company']), ['Katie Ford (CEO)', 'Ford Motor Company']);
  assert.deepEqual(boxes('Who is the vice president of the United States?', ['Vice President of the United States']), ['Vice President of the United States']);
});
