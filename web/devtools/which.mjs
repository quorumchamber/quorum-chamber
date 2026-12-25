// How often the live demo calls each seat when it answers "Which seat are you?", so the page can tell which seat a line
// calls more than usual. It asks the public floor a hundred lines, two at a time, and takes about five minutes.
//   node web/devtools/which.mjs            measure, and write src/data/which.json
//   node web/devtools/which.mjs try "..."  the seat of a line, with the numbers measured before
import { readFileSync, writeFileSync } from 'node:fs';
import { pick, question, seatsOf, unpack, SEATS } from '../src/lib/which.ts';

const FLOOR = process.env.FLOOR ?? 'https://quorum-floor.onrender.com', DATA = new URL('../src/data/which.json', import.meta.url), KEPT = process.env.KEEP;
const LINES = `I love cooking pasta for my friends on Sundays
I play drums in a loud garage band
I trade memecoins at 3am and I regret nothing
I'm a nurse and I work night shifts
I write Rust and I hate meetings
I run marathons and complain about every one of them
My cat owns the apartment and I just pay rent
I teach high school chemistry
I collect old maps and get lost anyway
I'm building a startup in my mom's garage
I read three books at the same time and finish none
I grow tomatoes on my balcony
I'm a lawyer who wanted to be a painter
I drive a truck across the country and listen to podcasts
I haven't touched grass since 2021
I speak four languages and I'm shy in all of them
I surf before work every morning
I fix old motorcycles with my dad
I'm a mother of three and I need coffee
I study black holes for a living
I dance salsa on Fridays
I play chess online and lose to children
I'm a barista with a philosophy degree
I hold my bags and my friends
I take photos of strangers on the subway
I spend my weekends hiking in the mountains
I bake bread at five in the morning
I work in a bank and dream about the sea
I'm obsessed with GPUs and open models
I watch horror movies alone
I paint tiny soldiers for a hobby
I was a football player until my knee gave up
I ride my bike everywhere, even in the snow
I make beats in my bedroom
I'm a dentist and nobody is happy to see me
I believe in aliens and in good spreadsheets
I volunteer at a dog shelter
I'm learning Korean because of a drama
I sell flowers at the market
I love trains and timetables
I do my taxes in January for fun
I sleep until noon and work until four
I knit sweaters for my grandchildren
I'm a pilot who is afraid of spiders
I write poems and never show them to anyone
I'm studying for the bar exam and I'm tired
I run a small farm with twelve goats
gm
I'm an electrician and I sing on the ladder
I moved to a new country with one suitcase
I still write letters by hand
I lift weights and cry at cartoons
I have nine houseplants and they all have names
I work at the airport and never travel
I'm the youngest of six brothers
I play video games with my daughter every night
I can't swim but I live by the ocean
I'm a data scientist who trusts her gut
I drink too much coffee and talk too fast
I restore old furniture and sell it online
I'm a firefighter and I cook for the whole station
I love rainy days and long novels
I've been sober for two years
I run a tiny coffee shop with my sister
I'm retired and I finally learned the piano
I watch every football match with my grandfather
I'm a student and I live on noodles
I code at night and sleep in class
I translate books that nobody reads
I'm a tailor and I judge your sleeves
I love numbers more than people
I spend all my money on concert tickets
I climb rocks because it makes my head quiet
I'm a vet and my own dog ignores me
I sell houses and rent mine
I meditate for ten minutes and check my phone twice
I'm a teacher and I miss the summer already
I bought the top and I'm still here
I want to see every national park
I fall asleep to documentaries about sharks
I'm a beekeeper on a roof in the city
I make candles and burn dinner
I skate badly and happily
I've read the terms and conditions once
I'm a chef who eats cereal for dinner
I count birds with my neighbors on Saturdays
I started running at fifty
I'm a judge at a very small baking contest
I build keyboards I never type on
I send my mother a photo of the sky every day
I work from home and talk to the fridge
I'm an accountant with a drum kit
I plan every trip and cancel half of them
I love museums and hate crowds
I make maps of places that don't exist
I am a night guard and I read the stars
I drive a taxi and know everyone's secrets
I'm bad at goodbyes
I like old computers better than new ones
I just want to be left alone with my garden`.split('\n');

async function ask(line) {
  const res = await fetch(`${FLOOR}/v1/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: question(line), maxTokens: 60, temperature: 0 }) });
  if (!res.ok) throw new Error(`the floor answered ${res.status}`);
  const words = [];
  let buf = '', text = '';
  for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
    buf += part;
    for (let cut; (cut = buf.indexOf('\n\n')) >= 0; buf = buf.slice(cut + 2)) {
      const block = buf.slice(0, cut), ev = /^event: (.*)$/m.exec(block)?.[1], d = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null');
      if (ev === 'error') throw new Error(d.message);
      if (ev === 'token') { words.push(seatsOf(d.e)); text += d.text; }
    }
  }
  return { line, text: text.trim(), words };
}
const all = async (lines) => { const todo = [...lines], got = []; await Promise.all([0, 1].map(async () => { while (todo.length) got.push(await ask(todo.shift())); })); return got; };

if (process.argv[2] === 'try') {
  const usual = unpack(JSON.parse(readFileSync(DATA, 'utf8')).usual);
  for (const a of await all(process.argv.slice(3))) console.log(JSON.stringify({ ...pick(a.words, usual), line: a.line, text: a.text }));
} else {
  const got = await all(LINES), count = new Array(SEATS).fill(0), words = got.reduce((n, a) => n + a.words.length, 0);
  for (const a of got) for (const w of a.words) for (const s of w) count[s]++;
  const usual = Buffer.from(count.map((c) => Math.min(200, Math.round((c / words) * 200)))).toString('base64');
  writeFileSync(DATA, `${JSON.stringify({ model: 'OLMoE-1B-7B-0125-Instruct', lines: got.length, words, usual })}\n`);
  if (KEPT) writeFileSync(KEPT, JSON.stringify(got));
  const table = unpack(usual), seats = got.map((a) => pick(a.words, table)?.seat);
  console.log(`${got.length} lines, ${words} words, ${new Set(seats).size} different seats`);
}
