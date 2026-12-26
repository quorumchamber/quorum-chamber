import assert from 'node:assert/strict';
import { test } from 'node:test';
import { about, askable, cut, keywords, lookUp, openings, passages, rank, restsOn, searchFor, urlOf, wikiFront, withText, worthLooking, type Article } from '../../web/src/lib/lookup.ts';

const danube: Article = {
  title: 'Danube',
  text: 'The Danube is a river in Europe, the second-longest after the Volga. It flows through Central and Southeastern Europe.\nOriginating in Germany, the Danube flows southeast for 2,850 km (1,770 mi), passing through or bordering ten countries. Its drainage basin amounts to 817,000 km2.\n\n== History ==\nThe Romans called it Danubius, and it was a frontier of their empire for centuries.\n\n== References ==\nSomebody (1999). How long is the Danube? 9,999 km.',
};
const delta: Article = { title: 'Danube Delta', text: 'The Danube Delta is the second largest river delta in Europe, after the Volga Delta, and is the best preserved on the continent.' };
const volga: Article = { title: 'Volga', text: 'The Volga is the longest river in Europe. It is 3,531 km long and flows through central Russia into the Caspian Sea.' };

test('a question is searched for by its own words, without the small ones', () => {
  assert.deepEqual(keywords('How long is the Danube in kilometers?'), ['Danube', 'kilometers']);
  assert.deepEqual(keywords('Who painted "Girl with a Pearl Earring"?'), ['painted', 'Girl', 'Pearl', 'Earring']);
});

test('sentences with decimals, brackets and quotes stay whole', () => {
  const [p] = passages({ title: 'Prize', text: 'The 1987 prize went to Joseph Brodsky (1940–1996) "for an all-embracing authorship." He was 47.5 years old.' });
  assert.match(p.text, /authorship\." He was 47\.5 years old\.$/);
  assert.equal(p.lines.length, 2);
});

test('nothing after the references of an article is read', () => {
  assert.ok(!passages(danube).some((p) => p.text.includes('9,999')));
});

test('the article whose whole name stands in the question comes first, and the sentence with the answer is in', () => {
  assert.equal(about('How long is the Danube?', [delta, volga, danube])?.title, 'Danube');
  assert.equal(about('How big is the Danube Delta?', [danube, delta])?.title, 'Danube Delta');
  assert.equal(about('Which river is the longest?', [danube, delta]), null);
  const f = cut('How long is the Danube?', [delta, volga, danube], 2000)!;
  assert.match(f.text, /2,850 km/);
  assert.ok(f.from.some((x) => x.url === 'https://en.wikipedia.org/wiki/Danube'));
});

test('no more is handed over than asked for', () => {
  for (const most of [250, 400, 700]) { const f = cut('How long is the Danube?', [danube, delta, volga], most); assert.ok(f && f.text.length <= most + 60, `${f?.text.length} for ${most}`); }
  assert.equal(cut('How long is the Danube?', [], 2000), null);
});

test('a year in a title tells one prize from the next', () => {
  const of = (year: number, who: string): Article => ({ title: `${year} Nobel Prize in Literature`, text: `The ${year} Nobel Prize in Literature was awarded to ${who} for a body of work.` });
  const best = rank('Who won the Nobel Prize in Literature in 1987?', [of(1986, 'Wole Soyinka'), of(1987, 'Joseph Brodsky'), of(1988, 'Naguib Mahfouz')].flatMap(passages))[0];
  assert.match(best.p.text, /Brodsky/);
});

test('the article of that year is what a question is about, and its opening says who won', () => {
  const pad = (n: number) => Array.from({ length: n }, (_, i) => `The award has a long history and many rules, of which this is number ${i + 1}, and voting for it is done by journalists.`).join(' ');
  const general = { title: 'Golden Boot', text: `The Golden Boot is an award for the best player of the year. ${pad(9)}` };
  const year = { title: '2024 Golden Boot', text: `The 2024 Golden Boot was the 68th annual ceremony. ${pad(4)} The winner was Ada Example, who had not won before. ${pad(3)}` };
  const q = 'Who won the Golden Boot in 2024?';
  assert.equal(about(q, [general, year])?.title, '2024 Golden Boot');
  assert.match(cut(q, [general, year], 1500)!.text, /Ada Example/);
  assert.equal(about('Who won the Golden Boot in 2023?', [general, year])?.title, 'Golden Boot');
});

test('the line an answer rests on shares a name or a number with it that the question did not have', () => {
  const f = cut('How long is the Danube?', [danube, delta], 2000)!;
  assert.match(restsOn('How long is the Danube?', 'The Danube is 2850 kilometers long.', f)!.sentence, /^Originating in Germany, .* 2,850 km/);
  assert.equal(restsOn('How long is the Danube?', 'The Danube is 77 kilometers long.', f), null);
  assert.equal(restsOn('How long is the Danube?', 'The Danube is long.', f), null);
});

test('only questions an encyclopedia could settle are offered', () => {
  for (const q of ['Who became pope in 2025?', 'How high is Kilimanjaro in meters?', 'In which city is the Hermitage?', 'when did the Titanic sink', 'Is Pluto a planet?']) assert.ok(askable(q), q);
  for (const q of ['Write a short poem about six computers.', 'How do I center a div in CSS?', 'What is your name?', 'Go on from where you stopped.', 'hi', 'What is it?', `What is ${'x'.repeat(320)}?`]) assert.ok(!askable(q), q);
});

test('a question that points back takes the one before it along', () => {
  assert.equal(searchFor('When was it built?', 'Who designed the Eiffel Tower?'), 'Who designed the Eiffel Tower? When was it built?');
  assert.equal(searchFor('When did the Titanic sink?', 'Who designed the Eiffel Tower?'), 'When did the Titanic sink?');
});

test('looking up asks for the openings, then for whole articles, and never for more than four things', async () => {
  const asked: URLSearchParams[] = [], all = [danube, delta, volga];
  const get = async (url: string) => {
    const u = new URL(url); asked.push(u.searchParams);
    assert.equal(u.hostname, 'en.wikipedia.org'); assert.equal(u.searchParams.get('origin'), '*');
    const t = u.searchParams.get('titles');
    return { query: { pages: t ? all.filter((a) => a.title === t).map((a) => ({ title: a.title, extract: a.text })) : all.map((a, i) => ({ title: a.title, index: i + 1, extract: a.text.split('\n')[0] })) } };
  };
  const f = (await lookUp('How long is the Danube in kilometers?', 2000, undefined, get))!;
  assert.match(f.text, /2,850 km/);
  assert.ok(asked.length <= 4 && asked.some((a) => a.get('titles') === 'Danube'));
  assert.match(withText('How long is it?', f), /^From Wikipedia:\n\n[\s\S]+\n\nQuestion: How long is it\?$/);
  assert.equal(await lookUp('How long is the Danube?', 2000, undefined, async () => ({})), null);
  await assert.rejects(lookUp('How long is the Danube?', 2000, undefined, async () => { throw new Error('429'); }));
});

test('an address survives brackets, commas and accents', () => {
  assert.equal(urlOf('Lua (programming language)'), 'https://en.wikipedia.org/wiki/Lua_(programming_language)');
  assert.equal(urlOf('Opera House, Sydney'), 'https://en.wikipedia.org/wiki/Opera_House,_Sydney');
  assert.equal(urlOf('Jørn Utzon'), 'https://en.wikipedia.org/wiki/J%C3%B8rn_Utzon');
});

test('the ship is meant before the film of the same name, and a page of names is none', async () => {
  const ship = { title: 'Titanic', text: 'Titanic was a British ocean liner that sank in the early hours of 15 April 1912 after striking an iceberg.' }, film = { title: 'Titanic (1997 film)', text: `Titanic is a 1997 American epic romance film directed by James Cameron. ${'It is long. '.repeat(40)}` };
  assert.equal(about('When did the Titanic sink?', [film, ship])?.title, 'Titanic');
  const pages = [{ title: 'Mercury', index: 1, extract: 'Mercury most commonly refers to:\n\nMercury (planet), the closest planet to the Sun' }, { title: 'Mercury (planet)', index: 2, extract: 'Mercury is the first planet from the Sun. The name refers to the Roman god.' }];
  assert.deepEqual((await openings('What is Mercury made of?', undefined, async () => ({ query: { pages } }))).map((a) => a.title), ['Mercury (planet)']);
});

test('looked up without a press: questions of fact, no sums, no code, no letters', () => {
  for (const q of ['Which city hosted Expo 2025?', 'Who won the 2024-25 NBA title?', 'How many people live in Peru?', 'When was GPT-4 released?', 'What is a black hole?']) assert.ok(worthLooking(q), q);
  for (const q of ['What is 17 times 24?', 'What is 15% of 240, plus 12?', 'What does this print? print(3)', 'How many times is the letter r in the word strawberry?', 'Which Linux command shows the last lines of a file?', 'Write a poem about rain.', 'What should I cook?']) assert.ok(!worthLooking(q), q);
  const f = { text: 'Osaka\nIt is a city.', from: [] };
  assert.equal(withText(' Where? ', f), `${wikiFront(f)}Where?`);
});

test('of two companies by one name the larger article says who runs it, whichever the search puts first', async () => {
  const box = (who: string) => `{{Infobox company\n| name = Apple\n| key_people = [[${who}]] ([[CEO]])\n}}`;
  const pages = [{ title: 'Apple Corps', index: 1, extract: 'Apple Corps is a company founded in London in 1968 by the members of the Beatles.', length: 60_000, box: box('Tom Greene') }, { title: 'Apple Inc.', index: 2, extract: 'Apple Inc. is an American technology company with its seat in Cupertino, California.', length: 276_000, box: box('John Ternus') }];
  for (const order of [pages, [...pages].reverse()]) {
    const get = async (url: string) => {
      const p = new URL(url).searchParams;
      if (p.get('generator')) return { query: { pages: order.map((x, i) => ({ title: x.title, index: i + 1, extract: x.extract })) } };
      if (p.get('prop')!.includes('revisions')) return { query: { pages: order.map((x) => ({ title: x.title, length: x.length, revisions: [{ slots: { main: { content: x.box } } }] })) } };
      const x = order.find((y) => y.title === p.get('titles'))!;
      return { query: { pages: [{ title: x.title, extract: x.extract }] } };
    };
    const found = await lookUp('Who is the CEO of Apple?', 1500, undefined, get);
    assert.match(found!.text, /^Apple Inc\.\nThe CEO is John Ternus\./);
    assert.doesNotMatch(found!.text, /Greene/);
  }
});
