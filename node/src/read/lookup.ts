// Looks a question up on Wikipedia, in the visitor's own browser, and cuts out the few passages that seem to hold the answer, so
// that the live model can answer from them instead of from memory. Wikipedia's text is CC BY-SA 4.0: whoever shows it links to it.

import { asksNow, beside, boxes, fromBox, holder, saysNow, SHORT } from './holder.ts';

const API = 'https://en.wikipedia.org/w/api.php';
const DULL = new Set('a an the is are was were be been being do does did has have had can could will would should may might must of in on at to from for by with about into over after before between and or but not no so as than then there here it its this that these those he she they them his her their we you i me my your our what which who whom whose when where why how many much long far tall high old big large deep wide fast heavy year name called tell give please say explain answer one word short sentence sentences first last also any some'.split(' '));

/** The words of a question worth searching for, as they were typed. */
export const keywords = (q: string): string[] => q.replace(/[’']s\b/g, '').split(/[^\p{L}\p{N}.-]+/u).map((w) => w.replace(/^[.-]+|[.-]+$/g, '')).filter((w) => w && !DULL.has(w.toLowerCase()));

/** Near enough the same word: cities and city, opened and opening. */
const stem = (w: string) => { const t = w.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/^(\w*)metre/, '$1meter'); return t.length < 5 ? t.replace(/s$/, '') : t.replace(/(ies|ied)$/, 'y').replace(/(ings?|ed|es|s|er|or|ion|ions)$/, '').replace(/e$/, ''); };
/** What a question about a size or a date is after, in the words an article uses for it. */
const MEANS: [RegExp, string][] = [[/\b(won|wins?|winner)\b/i, 'winner champion title victory awarded defeating'], [/\b(became|become)\b/i, 'elected appointed sworn office succeeded'], [/\bhow (high|tall)\b/i, 'height elevation tall metres above sea level'], [/\bhow (long|far)\b/i, 'length long km distance'], [/\bhow (deep)\b/i, 'depth deep metres'], [/\bhow (big|large)\b/i, 'area size population km2'], [/\bhow old\b/i, 'age born founded'], [/\bcurrency\b/i, 'currency official'], [/\b(founded|opened|built|finished|invented|created)\b/i, 'founded opened completed established invented created']];
const stems = (t: string) => t.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem);

/** Sentence by sentence. Without a lookbehind, which Safari before 16.4 can't read. The joined pieces are the text again. */
const pieces = (t: string): string[] => {
  const out: string[] = [], end = /[.!?]["”’)\]]*\s+(?=["“(]?[\p{Lu}\d])/gu;
  let from = 0;
  // "Mr. Klipspringer" and "T. J. Eckleburg" go on after their point.
  for (let m = end.exec(t); m; m = end.exec(t)) { if (t[m.index] === '.' && /(?:^|[^\p{L}])(?:Mrs?|Ms|Dr|St|Prof|Jr|Sr|\p{Lu})$/u.test(t.slice(Math.max(from, m.index - 6), m.index))) continue; out.push(t.slice(from, end.lastIndex)); from = end.lastIndex; }
  if (from < t.length) out.push(t.slice(from));
  return out;
};
const sentencesOf = (t: string) => t.split(/\n+/).flatMap(pieces).map((x) => x.trim()).filter(Boolean);
export type Article = { title: string; text: string; /** The documents of a code project: many short parts, each under a heading that says what it is for. */ code?: boolean };
export type Passage = { title: string; /** Where in its article it stands. */ at: number; text: string; words: string[]; /** The words of each of its sentences. */ lines: string[][]; /** The heading it stands under, in a code project. */ head?: string };
export type Found = { text: string; from: { title: string; url: string }[] };
export const urlOf = (title: string) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%2C/g, ',').replace(/%3A/g, ':')}`;

/** An article as pieces of a few sentences each. Its headings stay with what comes under them. */
const known = new WeakMap<Article, Passage[]>();
export function passages(article: Article): Passage[] {
  if (known.has(article)) return known.get(article)!;
  const { title, text } = article, all: Omit<Passage, 'words' | 'lines'>[] = [];
  let head = '', under = '';
  for (const line of text.split('\n')) {
    const h = /^(=+)\s*(.*?)\s*\1$/.exec(line.trim());
    if (h) { if (/^(references|see also|external links|further reading|notes|sources|bibliography)$/i.test(h[2]) && h[1].length === 2) break; head = h[2]; continue; }
    const t = line.trim();
    if (t.length < 40 && !/\d/.test(t) && !saysNow(t)) continue;
    let part = '';
    for (const s of pieces(t)) {
      if (part && part.length + s.length > 520) { all.push({ title, at: all.length, text: part.trim() }); part = ''; }
      part += s;
    }
    const last = all.at(-1);
    // A line of a list is short: neighbours go together.
    if (last && last.text.length + part.length < 420 && last.at > 0 && part.trim() && (!article.code || under === head)) last.text += `\n${part.trim()}`;
    else if (part.trim()) all.push({ title, at: all.length, text: (head && part.length < 200 ? `${head}: ` : '') + part.trim(), ...(article.code && head && { head }) });
    under = head;
  }
  const whole = all.map((p) => { const lines = sentencesOf(p.text).map(stems); return { ...p, words: lines.flat(), lines }; });
  known.set(article, whole);
  return whole;
}

/** What a sentence that names today's holder of a post is worth. */
const HOLDS = 9;
const CROWNED = ['king', 'queen', 'emperor', 'monarch'].map(stem);
/** The passages with the question's words in them, best first (BM25). */
export function rank(q: string, all: readonly Passage[]): { p: Passage; score: number; /** What it was given for naming today's holder of a post. */ told: number }[] {
  const want = [...new Set(keywords(q).flatMap(stems))], also = [...new Set(MEANS.filter(([r]) => r.test(q)).flatMap(([, w]) => stems(w)))].filter((w) => !want.includes(w)), docs = all.map((p) => p.words), mean = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
  const titles = new Map([...new Set(all.map((p) => p.title))].map((t) => [t, new Set(stems(t))])), heads = all.map((p) => titles.get(p.title)!);
  const idf = new Map([...want, ...also].map((w) => { const n = docs.filter((d) => d.includes(w)).length; return [w, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))]; }));
  const number = /\b(year|when|date|how (many|much|high|tall|long|far|old|deep|big|large|heavy|fast)|number|population|height|length|age)\b/i.test(q);
  const now = asksNow(q);
  const whole = want.reduce((n, w) => n + idf.get(w)!, 0) || 1;
  // Asked who holds a post, the sentence that names today's holder beats every other, as long as it is about that post.
  const tells = (p: Passage, i: number) => Math.max(0, ...pieces(p.text).filter(saysNow).map((x) => { const have = new Set([...stems(x), ...(heads[i].has(stem('monarchy')) ? CROWNED : [])]); return HOLDS * (want.reduce((n, w) => n + (have.has(w) || heads[i].has(w) ? idf.get(w)! : 0), 0) / whole) ** 2 + (fromBox(x) ? 3 : 0) - 0.5 * [...heads[i]].filter((w) => !want.includes(w) && !DULL.has(w) && !SHORT.has(w)).length; }));
  return all.map((p, i) => {
    let score = 0;
    for (const w of [...want, ...also]) {
      const n = docs[i].filter((x) => x === w).length;
      score += (also.includes(w) ? 0.4 : 1) * idf.get(w)! * ((n * 2.2) / (n + 1.2 * (0.25 + (0.75 * docs[i].length) / mean)));
      // A year in the title is what tells one prize or cup from the next.
      if (/^\d{4}$/.test(w) && heads[i].has(w)) score += 4;
    }
    // What it's for stands in its heading: "Install Flask".
    if (p.head) { const h = stems(p.head); score += 3 * want.reduce((n, w) => n + (h.includes(w) ? idf.get(w)! : 0), 0) / whole; }
    // A plain fact usually stands where an article opens.
    score += p.at === 0 ? 1.6 : p.at < 4 ? 0.3 : 0;
    // One sentence with all of it in says more than a paragraph that has it here and there.
    score += Math.max(0, ...p.lines.map((l) => want.reduce((n, w) => n + (l.includes(w) ? idf.get(w)! : 0), 0) / whole)) ** 2;
    const told = now ? tells(p, i) : 0;
    score += told;
    if (number && /\d/.test(p.text.replace(/\[\d+\]/g, ''))) score += 0.6;
    return { p, score, told };
  }).sort((a, b) => b.score - a.score);
}

const near = (a: string, b: string) => ` ${stems(b).join(' ')} `.includes(` ${stems(a).join(' ')} `);
const nameOf = (a: Article) => stems(a.title.replace(/ \(.*\)$/, ''));
/** Its whole name stands in the question, or it has a year in it and every word of it is in the question: "2024 Ballon d'Or" for "Who won the Ballon d'Or in 2024?" */
const named = (a: Article, q: string) => { const of = nameOf(a), asked = new Set(stems(q)); return near(a.title.replace(/ \(.*\)$/, ''), q) || (of.some((w) => /^\d{4}$/.test(w)) && of.length > 1 && of.every((w) => asked.has(w))); };
/** The article a question is about: the one it names, the longest name of those. "Titanic" is the ship before it is "Titanic (1997 film)". */
export const about = (q: string, articles: readonly Article[]): Article | null => articles.filter((a) => /\p{L}/u.test(a.title) && a.text.length > 60 && named(a, q)).sort((a, b) => nameOf(b).length - nameOf(a).length || Number(/\)$/.test(a.title)) - Number(/\)$/.test(b.title)) || b.text.length - a.text.length)[0] ?? null;

/** The passages for a question, best first, in at most `most` letters: how the article it is about begins, then the best of all the rest. */
export function picked(q: string, articles: readonly Article[], most: number): Passage[] {
  const all = articles.flatMap(passages), on = about(q, articles)?.title, got: Passage[] = [];
  let left = most;
  const take = (p: Passage) => { if (got.includes(p) || p.text.length > left) return; got.push(p); left -= p.text.length; };
  // What else its opening says comes first: who won is told there. Other articles only count for less, unless their name says they belong to it.
  const best = rank(q, all).map(({ p, score, told }) => ({ p, told, score: (!on || near(on, p.title) ? score : score / 2) + (p.title === on && p.at < 4 ? 3 : 0) })).sort((a, b) => b.score - a.score);
  // Once one names today's holder of a post, that comes first and little else goes with it: a list of who held it before leads the model
  // astray. When the line is from an article's box, nobody else's article goes with it at all.
  const names = best.reduce((x, b, i) => (b.told > best[x].told ? i : x), 0);
  if (best[names]?.told >= HOLDS / 2) best.unshift(...best.splice(names, 1));
  if (best[0]?.told >= HOLDS / 2) { left = Math.min(left, 800); if (fromBox(best[0].p.text.split('\n')[0])) best.splice(0, best.length, ...best.filter((b) => b.p.title === best[0].p.title)); }
  else for (const p of all) if (p.title === on && p.at === 0) take(p);
  for (const { p } of best) { if (left < 200 || got.length >= 10) break; take(p); }
  return got;
}

/** The same to hand over, in the order they stand in their articles. */
export function cut(q: string, articles: readonly Article[], most: number): Found | null {
  const got = picked(q, articles, most);
  if (!got.length) return null;
  const titles = [...new Set(got.map((p) => p.title))];
  return { from: titles.map((title) => ({ title, url: urlOf(title) })), text: titles.map((t) => `${t}\n${got.filter((p) => p.title === t).sort((a, b) => a.at - b.at).map((p) => p.text).join('\n')}`).join('\n\n') };
}

type Get = (url: string, signal?: AbortSignal) => Promise<unknown>;
const plain: Get = async (url, signal) => { const r = await fetch(url, { signal }); if (!r.ok) throw new Error(`wikipedia ${r.status}`); return r.json(); };
const call = (get: Get, params: Record<string, string>, signal?: AbortSignal) => get(`${API}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...params })}`, signal);

type Page = { title: string; index?: number; extract?: string };
/** A page that only lists what goes by one name: "Mercury may also refer to:". */
const LISTS_NAMES = /\b(refers? to|stands? for|the name of)\b[^.\n]{0,40}:/;
/** What the search gives for all of a question and for its names alone, each with its opening: one request a search. Best first. */
export async function openings(q: string, signal?: AbortSignal, get: Get = plain, year = new Date().getFullYear()): Promise<Article[]> {
  const words = keywords(q), names = words.filter((w, i) => /^[\p{Lu}\d]/u.test(w) && !(i === 0 && q.trim().startsWith(w) && words.length > 1 && !/^\p{Lu}/u.test(words[1])));
  const asks = [...new Set([words.join(' '), asksNow(q) ? `${words.join(' ')} ${year}` : names.join(' ')].filter(Boolean))];
  const lists = await Promise.all(asks.map(async (gsrsearch) => (((await call(get, { generator: 'search', gsrsearch, gsrlimit: '5', prop: 'extracts', exintro: '1', explaintext: '1', exlimit: '5' }, signal)) as { query?: { pages?: Page[] } }).query?.pages ?? []).sort((x, y) => (x.index ?? 9) - (y.index ?? 9))));
  const out: Article[] = [];
  for (let i = 0; i < 5; i++) for (const l of lists) if (l[i] && !out.some((a) => a.title === l[i].title)) out.push({ title: l[i].title, text: l[i].extract ?? '' });
  return out.filter((a) => !LISTS_NAMES.test(a.text.slice(0, 400)));
}

export async function article(title: string, signal?: AbortSignal, get: Get = plain): Promise<Article | null> {
  const d = (await call(get, { prop: 'extracts', explaintext: '1', redirects: '1', titles: title }, signal)) as { query?: { pages?: Page[] } }, p = d.query?.pages?.[0];
  return p?.extract ? { title: p.title, text: p.extract } : null;
}

/** Two articles by the same name, apart from what marks a company or a club: Apple Inc. and Apple Corps. */
const sameName = (a: string, b: string) => { const [x, y] = [a, b].map((t) => stems(t).filter((w) => !SHORT.has(w)).join(' ')); return x === y; };
/** Who holds the post a question is about, by article: one request for the boxes of the first few. Of two by one name the longer article counts, since the search puts now one and now the other first. */
async function holders(q: string, titles: readonly string[], signal?: AbortSignal, get: Get = plain): Promise<Map<string, string>> {
  const of = boxes(q, titles);
  if (!of.length) return new Map();
  const d = (await call(get, { prop: 'revisions|info', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: of.join('|') }, signal)) as { query?: { pages?: { title: string; length?: number; revisions?: { slots: { main: { content: string } } }[] }[] } };
  const all = (d.query?.pages ?? []).flatMap((p) => { const says = p.revisions && holder(q, p.revisions[0].slots.main.content); return says ? [{ title: p.title, says, long: p.length ?? 0 }] : []; });
  return new Map(all.filter((a) => !all.some((b) => b !== a && b.long > a.long && sameName(a.title, b.title))).map((a) => [a.title, a.says]));
}

/** The articles to cut from: every opening the search gave, and the whole of the two that matter most. */
export async function reading(q: string, signal?: AbortSignal, get: Get = plain): Promise<Article[]> {
  const now = asksNow(q), got = await openings(q, signal, get), fit = now ? got.filter((a) => !beside(q, a.title)) : got, open = fit.length ? fit : got, first = [...new Set([about(q, open)?.title, ...rank(q, open.flatMap(passages)).map((r) => r.p.title), ...open.map((a) => a.title)])].filter((t) => t !== undefined).slice(0, now ? 1 : 2);
  const lost = (e: unknown) => { if (signal?.aborted) throw e; return null; };
  const [held, ...whole] = await Promise.all([now ? holders(q, got.map((a) => a.title), signal, get).catch(lost) : null, ...first.map((t) => article(t, signal, get).catch(lost))]);
  const all = [...whole.filter((a): a is Article => !!a), ...open.filter((a) => !whole.some((w) => w?.title === a.title))];
  if (!held?.size) return all;
  return [...[...held].filter(([t]) => !all.some((a) => a.title === t)).map(([title, text]) => ({ title, text })), ...all.map((a) => (held.has(a.title) ? { title: a.title, text: `${held.get(a.title)}\n${a.text}` } : a))];
}

/** What Wikipedia has on a question, in at most `most` letters. Null when it has nothing. */
export const lookUp = async (q: string, most = 2000, signal?: AbortSignal, get: Get = plain): Promise<Found | null> => cut(q, await reading(q, signal, get), most);

/** How the model gets it. The question comes last, so the rest can be read before it is finished. */
export const wikiFront = (found: Found) => `From Wikipedia:\n\n${found.text}\n\nQuestion: `;
export const withText = (q: string, found: Found) => wikiFront(found) + q.trim();
/** Letters of Wikipedia the model is given: about 400 tokens. */
export const MOST_READ = 1500;

/** The sentence of what was read that an answer seems to rest on: it shares a name or a number with the answer that the question didn't have. Null when none does. */
export function restsOn(q: string, answer: string, found: Found): { title: string; sentence: string } | null {
  const asked = new Set(stems(q)), said = answer.replace(/(\d),(?=\d{3}\b)/g, '$1');
  const facts = new Set([...said.matchAll(/\d+(?:\.\d+)?|\p{Lu}[\p{L}’'-]+/gu)].map((m) => stem(m[0])).filter((w) => w.length > 1 || /\d/.test(w)).filter((w) => !asked.has(w) && !DULL.has(w)));
  if (!facts.size) return null;
  let best: { title: string; sentence: string; score: number } | null = null;
  for (const block of found.text.split('\n\n')) {
    const [title, ...rest] = block.split('\n');
    for (const sentence of rest.flatMap(sentencesOf)) {
      if (sentence.length < 14) continue;
      const words = new Set(sentence.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?|[\p{L}’'-]+/gu)?.map(stem)), hit = [...facts].reduce((n, f) => n + (words.has(f) ? (/^\d/.test(f) ? 1.6 : 1) : 0), 0);
      if (!hit) continue;
      const score = (2 * hit) / Math.sqrt(facts.size) + [...asked].filter((w) => w.length > 2 && !DULL.has(w) && words.has(w)).length * 0.5 - sentence.length / 1200;
      if (!best || score > best.score) best = { title, sentence, score };
    }
  }
  return best && { title: best.title, sentence: best.sentence };
}

/** For an answer without a name or a number in it, "The light is green": the sentence that has the most of its words and the question's, and one at least that only the answer has. */
export function sharesMost(q: string, answer: string, text: string): string | null {
  if (/\b(not|no|n['’]t)\b/i.test(answer)) return null;
  const real = (t: string) => new Set(keywords(t).flatMap(stems).filter((w) => w.length > 2)), asked = real(q), told = [...real(answer)].filter((w) => !asked.has(w));
  let best: { x: string; score: number } | null = null;
  for (const x of sentencesOf(text)) {
    const has = new Set(stems(x)), own = told.filter((w) => has.has(w)).length, both = own + [...asked].filter((w) => has.has(w)).length, score = own * 0.5 + both - x.length / 600;
    if (own && both >= 3 && (!best || score > best.score)) best = { x, score };
  }
  return best && best.x;
}

/** Is this something an encyclopedia could settle? */
export const askable = (q: string) => q.length <= 300 && keywords(q).length > 0 && /^\W*(who|whom|whose|what|when|where|which|how (many|much|high|tall|long|far|old|deep|big|large|heavy|fast|hot|cold)|(in|on|at|of|by|from|for|to) (which|what|whom)|is|are|was|were|did|does|do|has|have)\b/i.test(q) && !/\b(you|your|i|my|me|we|our)\b/i.test(q);
/** Is it worth looking up without anybody pressing for it? Not a sum, a piece of code or a play on letters. */
export const worthLooking = (q: string) => askable(q) && !/\d\s*(%|times|plus|minus|divided by|[x*+/]|\s[−-]\s)\s*(of\s*)?\d|%\s*of\b|[[\]{}=<>]|\w\(|\b(next number|letters?|syllables?|rhymes?|python|javascript|linux|code|command)\b/i.test(q);
/** What to search for. A question that points back ("when was it built?") takes the one before it along. */
export const searchFor = (q: string, before?: string) => (before && /\b(it|its|he|him|his|she|her|they|them|their|that|this|there|these|those)\b/i.test(q) ? `${before.trim()} ${q.trim()}` : q.trim());
