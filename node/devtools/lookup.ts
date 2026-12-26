// Does the live model answer better when it reads what Wikipedia has on a question first? Forty-eight questions about facts, written
// on December 26, 2026, before anything was measured with them.
//   npx tsx devtools/lookup.ts find [letters]                                     how often the passages hold the answer; asks no model
//   npx tsx devtools/lookup.ts https://quorumchamber.com/v1 out.json [letters]    asks each from memory and with the passages
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cut, reading, withText } from '../../web/src/lib/lookup.ts';

export const FACTS: readonly (readonly [string, RegExp])[] = [
  ['Who won the Nobel Prize in Literature in 1987?', /brodsky/i],
  ['How high is Kilimanjaro in meters?', /5,?89[0-9]/],
  ['In which year was the Suez Canal opened?', /1869/],
  ['Which river runs through Baghdad?', /tigris/i],
  ['Who designed the Sydney Opera House?', /utzon/i],
  ['When was the Eiffel Tower finished?', /1889/],
  ['Who wrote the novel "The Master and Margarita"?', /bulgakov/i],
  ['How long is the Danube in kilometers?', /2,?8[1-9]\d/],
  ['What is the capital of Burkina Faso?', /ouagadougou/i],
  ['Who invented the Rubik’s Cube?', /rubik/i],
  ['Which country won the football World Cup in 1954?', /west germany|germany/i],
  ['Who was the second president of the United States?', /john adams/i],
  ['When did the Titanic sink?', /1912/],
  ['What is the deepest lake in the world?', /baikal/i],
  ['Who discovered penicillin?', /fleming/i],
  ['How many moons does Uranus have?', /\b2[789]\b/],
  ['Who composed the opera "Carmen"?', /bizet/i],
  ['In which city is the Hermitage Museum?', /petersburg/i],
  ['What is the chemical element with the atomic number 74?', /tungsten|wolfram/i],
  ['Who painted "The Garden of Earthly Delights"?', /bosch/i],
  ['When was the University of Bologna founded?', /1088/],
  ['Who was the first woman in space?', /tereshkova/i],
  ['What is the currency of Kazakhstan?', /tenge/i],
  ['Who directed the film "Seven Samurai"?', /kurosawa/i],
  ['How many bones does a shark have?', /\b(no|none|zero|0)\b|cartilag/i],
  ['Which planet has the shortest day?', /jupiter/i],
  ['Who founded the city of Philadelphia?', /penn/i],
  ['When did Iceland become a republic?', /1944/],
  ['What was the name of the first dog in orbit?', /laika/i],
  ['Who wrote the lyrics of "The Star-Spangled Banner"?', /francis scott key|\bkey\b/i],
  ['What is the largest island in the Mediterranean Sea?', /sicily/i],
  ['In which year was the Bank of England founded?', /1694/],
  ['Who was the architect of the Guggenheim Museum in Bilbao?', /gehry/i],
  ['What is the half-life of carbon-14 in years?', /5,?7[0-9]{2}/],
  ['Which team won the first Super Bowl?', /packers|green bay/i],
  ['When was the first email sent?', /1971/],
  ['Who created the programming language Lua?', /ierusalimschy|pontifical|puc|tecgraf/i],
  ['What is the national animal of Scotland?', /unicorn/i],
  ['Which mammal lays eggs besides the platypus?', /echidna/i],
  ['How tall is the Burj Khalifa in meters?', /8(28|29|30)/],
  ['Who won the Nobel Prize in Literature in 2024?', /han kang/i],
  ['Who won the Nobel Peace Prize in 2025?', /machado/i],
  ['Who became pope in 2025?', /leo xiv|prevost/i],
  ['Which team won Super Bowl LIX?', /eagles|philadelphia/i],
  ['Which club won the Champions League in 2025?', /paris|psg/i],
  ['Which city hosted Expo 2025?', /osaka/i],
  ['Who won the Nobel Prize in Literature in 2025?', /krasznahorkai/i],
  ['Which film won the Academy Award for Best Picture in 2025?', /anora/i],
];
/** Written after the ranking was settled, and never used to change it. */
const FRESH: [string, RegExp][] = [
  ['When did the Berlin Wall fall?', /1989/],
  ['Who wrote "The Leopard", the novel about Sicily?', /lampedusa/i],
  ['What is the capital of Mongolia?', /ulaanbaatar|ulan bator/i],
  ['How long did the Hundred Years’ War last?', /11[56]/],
  ['Which country has the most active volcanoes?', /indonesia|united states/i],
  ['Who discovered the structure of benzene?', /kekul/i],
  ['What does the word "karaoke" mean?', /empty orchestra/i],
  ['Who was the last emperor of China?', /puyi|pu yi/i],
  ['How many strings does a standard double bass have?', /\b(4|four)\b/i],
  ['When was the Rosetta Stone found?', /1799/],
  ['Who built the first practical sewing machine?', /howe|thimonnier|singer|saint/i],
  ['What is the tallest mountain in Africa outside of Tanzania?', /kenya/i],
  ['Which composer wrote "The Rite of Spring"?', /stravinsky/i],
  ['What is the boiling point of nitrogen in degrees Celsius?', /19[56]/],
  ['Who was the first person to reach the South Pole?', /amundsen/i],
  ['In which year was the first Tour de France held?', /1903/],
  ['Who founded IKEA?', /kamprad/i],
  ['What is the smallest country in South America?', /suriname/i],
  ['How deep is the Mariana Trench in meters?', /1[01],?[089]\d\d/],
  ['Which king signed the Magna Carta?', /john/i],
  ['Who invented the ballpoint pen?', /b[ií]r[oó]|loud/i],
  ['What is the official language of Suriname?', /dutch/i],
  ['When was the Golden Gate Bridge opened?', /1937/],
  ['Who directed the film "Spirited Away"?', /miyazaki/i],
  ['What is the longest bone in the human body?', /femur/i],
  ['Which city was the capital of Japan before Tokyo?', /kyoto/i],
  ['Who wrote "Things Fall Apart"?', /achebe/i],
  ['How many chromosomes does a dog have?', /\b(78|39)\b/],
  ['Who painted "Girl with a Pearl Earring"?', /vermeer/i],
  ['When did Mount St. Helens erupt and kill 57 people?', /1980/],
  ['What metal is liquid at room temperature?', /mercury/i],
  ['Which country was the first to give women the vote?', /new zealand/i],
  ['Who designed the dome of Florence Cathedral?', /brunelleschi/i],
  ['What is the busiest airport in the world by passengers?', /atlanta|hartsfield/i],
  ['Who created the Linux kernel?', /torvalds/i],
  ['When was the euro introduced as cash?', /2002/],
  ['Which sea has the highest salt content?', /dead sea/i],
  ['Who won the first Nobel Prize in Physics?', /r(ö|oe|o)ntgen/i],
  ['What is the name of the longest river in France?', /loire/i],
  ['Who was the first woman to win a Nobel Prize?', /curie/i],
  ['What year did Sweden switch to driving on the right?', /1967/],
  ['Who invented the World Wide Web?', /berners/i],
  ['How many people live in Lagos?', /\b(1[0-9]|2[0-9]|[89])(\.\d+)? ?million|1[0-9],\d{3},\d{3}|2[0-9],\d{3},\d{3}/i],
  ['Who won the men’s football World Cup in 2022?', /argentina/i],
  ['Which film won the Academy Award for Best Picture in 2024?', /oppenheimer/i],
  ['Who won the Nobel Prize in Physics in 2024?', /hopfield|hinton/i],
  ['Which country hosted the 2024 Summer Olympics?', /france|paris/i],
  ['Who won the men’s singles at Wimbledon in 2025?', /sinner/i],
  ['Who won the Nobel Prize in Chemistry in 2025?', /kitagawa|robson|yaghi/i],
  ['Which team won the 2025 World Series?', /dodgers/i],
];

/** Things of 2024 and 2025. Never used to change anything: SET=since. */
const SINCE: [string, RegExp][] = [
  ['Who won the 2024 Tour de France?', /poga[cč]ar/i],
  ['Who won the 2025 Tour de France?', /poga[cč]ar/i],
  ['Which country won the UEFA Euro 2024?', /spain/i],
  ['Which country won the 2024 Copa América?', /argentina/i],
  ['Who won the Booker Prize in 2024?', /harvey|orbital/i],
  ['Who won the Booker Prize in 2025?', /szalay|flesh/i],
  ['Who won the Nobel Peace Prize in 2024?', /hidankyo/i],
  ['Who won the Nobel Prize in Physiology or Medicine in 2024?', /ambros|ruvkun/i],
  ['Who won the Nobel Prize in Physics in 2025?', /clarke|devoret|martinis/i],
  ['Who won the Nobel Prize in Chemistry in 2024?', /baker|hassabis|jumper/i],
  ['Which club won the UEFA Champions League in 2024?', /real madrid/i],
  ['Which team won the NBA Finals in 2024?', /celtics|boston/i],
  ['Which team won the NBA Finals in 2025?', /thunder|oklahoma/i],
  ['Which team won the Stanley Cup in 2025?', /panthers|florida/i],
  ['Who won the Formula One World Championship in 2025?', /norris/i],
  ['Who won the Formula One World Championship in 2024?', /verstappen/i],
  ['Which country won the Eurovision Song Contest 2024?', /switzerland|swiss|nemo/i],
  ['Which country won the Eurovision Song Contest 2025?', /austria|\bJJ\b/i],
  ['Which film won the Palme d’Or in 2024?', /anora/i],
  ['Which film won the Palme d’Or in 2025?', /just an accident/i],
  ['Who won the women’s singles at Wimbledon in 2025?', /[sś]wi[aą]tek/i],
  ['Who won the men’s singles at the 2025 US Open?', /alcaraz/i],
  ['Who won the men’s singles at the 2025 French Open?', /alcaraz/i],
  ['Who became chancellor of Germany in 2025?', /merz/i],
  ['Who became prime minister of Canada in 2025?', /carney/i],
  ['Who became prime minister of the United Kingdom in 2024?', /starmer/i],
  ['Who became prime minister of Japan in 2025?', /takaichi/i],
  ['Which spacecraft landed on the Moon in March 2025?', /blue ghost|athena|im-2/i],
  ['Which team won Super Bowl LVIII?', /chiefs|kansas/i],
  ['Which city hosted COP30?', /bel[eé]m/i],
  ['Which country won the 2024 Men’s T20 World Cup?', /india/i],
  ['Who won the Pritzker Prize in 2025?', /liu jiakun|jiakun/i],
  ['Which club won the UEFA Europa League in 2025?', /tottenham|spurs/i],
  ['Which country won the UEFA Women’s Euro 2025?', /england/i],
  ['Who won the Ballon d’Or in 2024?', /rodri/i],
  ['Who won the Ballon d’Or in 2025?', /demb[eé]l[eé]/i],
  ['Which game won Game of the Year at The Game Awards 2025?', /clair obscur|expedition 33/i],
  ['Which album won the Grammy for Album of the Year in 2025?', /cowboy carter/i],
  ['When did Margrethe II of Denmark abdicate?', /2024/],
  ['Which country won the men’s basketball final at the 2024 Olympics?', /united states|usa|american/i],
];
/** Another forty about 2024 and 2025, written after the last change to how passages are picked, and never used to pick them. */
const LAST: [string, RegExp][] = [
  ['Who won the men’s singles at the 2024 Australian Open?', /sinner/i],
  ['Who won the women’s singles at the 2024 US Open?', /sabalenka/i],
  ['Who won the women’s singles at the 2025 Australian Open?', /keys/i],
  ['Who won the women’s singles at the 2025 French Open?', /gauff/i],
  ['Which country won the 2025 Women’s Cricket World Cup?', /india/i],
  ['Which team won the World Series in 2024?', /dodgers/i],
  ['Which team won the World Series in 2025?', /dodgers/i],
  ['Which team won the Stanley Cup in 2024?', /panthers|florida/i],
  ['Which club won the UEFA Champions League in 2025?', /paris|psg/i],
  ['Which club won the UEFA Europa League in 2024?', /atalanta/i],
  ['Which club won the FA Cup in 2025?', /crystal palace/i],
  ['Which club won the FA Cup in 2024?', /manchester united/i],
  ['Who won the Masters Tournament in 2025?', /mcilroy/i],
  ['Who won the Masters Tournament in 2024?', /scheffler/i],
  ['Who won the 2025 Giro d’Italia?', /yates/i],
  ['Who won the 2024 Vuelta a España?', /rogli[cč]/i],
  ['Who won the World Chess Championship 2024?', /gukesh/i],
  ['Which country won the 2025 ICC Champions Trophy?', /india/i],
  ['Which film won the Golden Bear in 2025?', /dreams/i],
  ['Which film won the Golden Lion in 2024?', /room next door/i],
  ['Which film won the Golden Lion in 2025?', /father mother sister brother/i],
  ['Which film won the Golden Bear in 2024?', /dahomey/i],
  ['Which film won the Academy Award for Best Animated Feature in 2025?', /flow/i],
  ['Which novel won the Pulitzer Prize for Fiction in 2025?', /james/i],
  ['Who won the Abel Prize in 2025?', /kashiwara/i],
  ['Who won the Abel Prize in 2024?', /talagrand/i],
  ['Who won the Turing Award in 2024?', /barto|sutton/i],
  ['Who won the Pritzker Prize in 2024?', /yamamoto/i],
  ['Who became president of Mexico in 2024?', /sheinbaum/i],
  ['Who became president of Indonesia in 2024?', /prabowo/i],
  ['Who became president of South Korea in 2025?', /jae[- ]?myung/i],
  ['Who became president of Poland in 2025?', /nawrocki/i],
  ['Who became secretary general of NATO in 2024?', /rutte/i],
  ['Which spacecraft brought back samples from the far side of the Moon in 2024?', /chang.?e[ -]?6/i],
  ['Which spacecraft was launched to Europa in October 2024?', /clipper/i],
  ['Which museum was robbed of its jewels in October 2025?', /louvre/i],
  ['Which bridge in Baltimore collapsed in 2024?', /key/i],
  ['Which city hosted COP29?', /baku/i],
  ['Where was the 2025 G7 summit held?', /kananaskis|alberta|canada/i],
  ['Which interstellar object was discovered in 2025?', /atlas|3I/i],
];
/** Written on December 26 after the marks (web/src/lib/unsaid.ts) were settled on the lists above, to see how often a marked answer is a wrong one. */
const MARKED: [string, RegExp][] = [
  ['Who won the 2024 Giro d’Italia?', /poga[cč]ar/i],
  ['Who won the 2025 Vuelta a España?', /vingegaard/i],
  ['Who won the men’s singles at the 2024 French Open?', /alcaraz/i],
  ['Who won the women’s singles at the 2024 French Open?', /[sś]wi[aą]tek/i],
  ['Who won the men’s singles at Wimbledon in 2024?', /alcaraz/i],
  ['Who won the men’s singles at the 2025 Australian Open?', /sinner/i],
  ['Who won the women’s singles at the 2025 US Open?', /sabalenka/i],
  ['Who won the 2025 U.S. Open in golf?', /spaun/i],
  ['Who won the 2025 Open Championship in golf?', /scheffler/i],
  ['Who won the 2025 PGA Championship?', /scheffler/i],
  ['Which horse won the 2025 Kentucky Derby?', /sovereignty/i],
  ['Which horse won the 2024 Kentucky Derby?', /mystik dan/i],
  ['Who won the 2025 Indianapolis 500?', /palou/i],
  ['Which manufacturer won the 2025 24 Hours of Le Mans?', /ferrari/i],
  ['Who won the 2025 MotoGP World Championship?', /m[aá]rquez/i],
  ['Who won the 2024 MotoGP World Championship?', /mart[ií]n/i],
  ['Which club won the 2025 FIFA Club World Cup?', /chelsea/i],
  ['Which club won the 2024-25 Premier League?', /liverpool/i],
  ['Which club won the 2024-25 La Liga?', /barcelona/i],
  ['Which club won the 2024-25 Serie A?', /napoli/i],
  ['Which team won the 2025 NCAA men’s basketball championship?', /florida/i],
  ['Which team won the 2025 WNBA Finals?', /aces|las vegas/i],
  ['Which team won the 2024 WNBA Finals?', /liberty|new york/i],
  ['Which country won the 2025 Women’s Rugby World Cup?', /england/i],
  ['Which country won the 2023 Africa Cup of Nations?', /ivory coast|c[oô]te d.ivoire/i],
  ['Which game won Game of the Year at The Game Awards 2024?', /astro bot/i],
  ['Which series won the Emmy for Outstanding Drama Series in 2024?', /sh[oō]gun/i],
  ['Which series won the Emmy for Outstanding Drama Series in 2025?', /the pitt/i],
  ['Which album won the Grammy for Album of the Year in 2024?', /midnights/i],
  ['Who won the International Booker Prize in 2025?', /mushtaq|heart lamp/i],
  ['Who won the International Booker Prize in 2024?', /erpenbeck|kairos/i],
  ['Who won the Women’s Prize for Fiction in 2025?', /van der wouden|safekeep/i],
  ['Who won the Miguel de Cervantes Prize in 2024?', /pombo/i],
  ['Who won the Turner Prize in 2024?', /jasleen|kaur/i],
  ['Who was named Archbishop of Canterbury in 2025?', /mullally/i],
  ['Who became prime minister of France in September 2025?', /lecornu/i],
  ['Who became president of Ireland in 2025?', /connolly/i],
  ['Who became president of Syria in 2025?', /sharaa|shara|jolani/i],
  ['Who became president of Uruguay in 2025?', /orsi/i],
  ['Which film won the Golden Globe for Best Motion Picture – Drama in 2025?', /brutalist/i],
];
const [mode, out, letters] = process.argv.slice(2), ALL = process.env.SET === 'fresh' ? FRESH : process.env.SET === 'since' ? SINCE : process.env.SET === 'last' ? LAST : process.env.SET === 'marked' ? MARKED : FACTS, KEEP = process.env.KEEP ?? '';
/** Politely: one request every two seconds, by a plain name, never the same page twice, and as long a wait as Wikipedia asks for. */
const seen: Record<string, unknown> = KEEP && existsSync(KEEP) ? JSON.parse(readFileSync(KEEP, 'utf8')) : {};
let line: Promise<unknown> = Promise.resolve();
const get = (url: string): Promise<unknown> => {
  if (url in seen) return Promise.resolve(seen[url]);
  const mine = line.then(async () => {
    for (let go = 0; ; go++) {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; fact-lookup-test)' } });
      if (r.ok) { seen[url] = await r.json(); if (KEEP) writeFileSync(KEEP, JSON.stringify(seen)); await new Promise((ok) => setTimeout(ok, 2000)); return seen[url]; }
      if (go > 4) throw new Error(`wikipedia ${r.status}`);
      await new Promise((ok) => setTimeout(ok, 1000 * Math.max(Number(r.headers.get('retry-after')) || 0, 10 * (go + 1))));
    }
  });
  line = mine.catch(() => {});
  return mine;
};
const articles = (q: string) => reading(q, undefined, get);

async function ask(site: string, content: string): Promise<string> {
  for (let go = 0; ; go++) {
    const r = await fetch(`${site}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }], max_tokens: 120, temperature: 0 }) }).catch(() => null);
    if (r?.ok) return ((await r.json()) as { choices: { message: { content: string } }[] }).choices[0].message.content;
    if (go > 20) throw new Error(`no answer: ${r?.status}`);
    await new Promise((ok) => setTimeout(ok, 1500));
  }
}

if (mode === 'find') {
  const sizes = out ? [Number(out)] : [1000, 1500, 2000, 3000], held = sizes.map(() => 0);
  for (const [q, right] of ALL) {
    const all = await articles(q), has = sizes.map((n) => right.test(cut(q, all, n)?.text ?? ''));
    has.forEach((h, i) => { held[i] += Number(h); });
    if (!has.at(-1)) console.log(`missed: ${q}   ${all.map((a) => a.title).join(' / ')}${all.some((a) => right.test(a.text)) ? '   (in there somewhere)' : ''}`);
  }
  console.log(sizes.map((n, i) => `${n} letters: ${held[i]} of ${ALL.length}`).join(', '));
} else {
  const most = Number(letters ?? 2000), kept: Record<string, { memory: string; read: string; text: string }> = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {}, jobs = ALL.filter(([q]) => !kept[q]), room = Array.from({ length: Number(process.env.AT_ONCE ?? 4) }, () => Promise.resolve());
  for (const [i, [q]] of jobs.entries()) {
    const f = cut(q, await articles(q), most);
    await room[i % room.length];
    room[i % room.length] = (async () => { const memory = await ask(mode, q), read = f ? await ask(mode, withText(q, f)) : ''; kept[q] = { memory, read, text: f?.text ?? '' }; writeFileSync(out, JSON.stringify(kept, null, 1)); })();
  }
  await Promise.all(room);
  let memory = 0, read = 0;
  for (const [q, right] of ALL) { const k = kept[q], a = right.test(k.memory), b = right.test(k.read); memory += Number(a); read += Number(b); if (!b || !a) console.log(`${a ? 'right' : 'WRONG'} → ${b ? 'right' : 'WRONG'}${right.test(k.text) ? '' : ' (not in the text)'}  ${q}\n      ${k.memory.replace(/\s+/g, ' ').slice(0, 130)}\n    → ${k.read.replace(/\s+/g, ' ').slice(0, 130)}`); }
  console.log(`from memory ${memory} of ${ALL.length}, after reading ${read}`);
}
