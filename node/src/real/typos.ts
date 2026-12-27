// Finds what is misspelled in somebody's text and leaves the rest alone. The model is asked to write the text out without its
// mistakes, but it never writes: the text itself is laid down as the answer and read in one go, and at every word we look at what the
// model would have put there. Only where that is the same word put right does it get to write, and only that word.
import { wordsIn, type Vocab } from './foresee.ts';
import { topIds } from './moe.ts';

/** A place in the text: `words` of them from `word` on (none: something is missing in front of it) should read `now`. */
export type Mend = { word: number; words: number; now: string; margin: number };

/** The conversation the text is read in. `read` says what the model wants after each token; `aside` reads on from `at` without a trace. */
export type Mind = { pos: () => number; read: (ids: number[]) => Promise<Float64Array[]>; back: (pos: number) => void; aside: (at: number) => (id: number) => Promise<Float64Array> };

const groups = (all: string) => all.split(', ').map((g) => new Set(g.split(' ')));
/** Words that get mistaken for each other, and forms of the same word. */
const FORMS = groups("is are was were am be been being, has have had, do does did, a an, of have, of off, who how whom which that what, their there they're they, to too two, then than, me i my, not no now know, us our we, our are hour, he his him, she her, your you're, its it's, less fewer, accept except, where were we're wear, whose who's, from form, by buy bye, go goes went gone, get gets got, sea see, sum some, son sun, new knew, hole whole, one won, eight ate, for four, right write, hear here, week weak, wait weight, course coarse, quite quiet, piece peace, thing think, say said says, sent send, eat ate eaten, mist missed, past passed, witch which, brake break, threw through, leek leak, meet meat, tale tail, sale sail, role roll, steal steel, waist waste, allowed aloud, board bored, cell sell, dear deer, die dye, fair fare, flour flower, great grate, hair hare, heal heel, knight night, made maid, mail male, pain pane, pair pear, plain plane, poor pour pore, principal principle, rain reign, road rode, root route, sight site cite, sore soar, stair stare, throne thrown, wander wonder, wood would, loose lose lost, choose chose chosen, breath breathe, desert dessert, later latter, moral morale, lead led, lay lie, sit seat set, bring brought, buy bought, catch caught, teach taught, think thought, tell told, take took taken, come came, see saw seen, write wrote written, speak spoke spoken, break broke broken, run ran, begin began begun")
/** Written without the apostrophe these are words too, so what the model makes of them is asked first. */
const APART = new Map([['your', 'you\'re'], ['its', 'it\'s'], ['were', 'we\'re'], ['there', 'they\'re'], ['their', 'they\'re'], ['whose', 'who\'s'], ['lets', 'let\'s'], ['wont', 'won\'t'], ['cant', 'can\'t'], ['ill', 'I\'ll'], ['id', 'I\'d'], ['im', 'I\'m'], ['ive', 'I\'ve']]);;
/** Forms that are often both right: the model has to be surer. */
const LOOSE = groups('a an the, this these that those, much many, good well, in on at, for to, will would, can could');
/** Written with a capital wherever they stand. */
const PROPER = new Set("i i'm i've i'll i'd monday tuesday wednesday thursday friday saturday sunday january february april june july august september october november december english french german spanish italian european american".split(' '));
/** What a model would rather write in two words, and how somebody who leaves the apostrophe out meant it. */
const SHORT = new Map(['do not don\'t', 'does not doesn\'t', 'did not didn\'t', 'is not isn\'t', 'are not aren\'t', 'was not wasn\'t', 'were not weren\'t', 'has not hasn\'t', 'have not haven\'t', 'had not hadn\'t', 'will not won\'t', 'would not wouldn\'t', 'could not couldn\'t', 'should not shouldn\'t', 'it is it\'s', 'that is that\'s', 'what is what\'s', 'who is who\'s', 'he is he\'s', 'she is she\'s', 'there is there\'s', 'i am I\'m', 'you are you\'re', 'we are we\'re', 'they are they\'re', 'i have I\'ve', 'you have you\'ve', 'we have we\'ve', 'they have they\'ve', 'i will I\'ll', 'you will you\'ll', 'we will we\'ll', 'let us let\'s'].map((w) => { const [a, b, c] = w.split(' '); return [`${a} ${b}`, c]; }));
const SMALL = new Set(['a', 'an', 'the', 'to', 'of', 'is', 'are', 'was', 'in', 'on', 'at', 'for', 'and', 'be', 'it', 'have', 'with']);

/** How people write to each other, and mean to. */
const CHAT = new Set('thx tx ty pls plz lol lmao omg idk btw fyi asap imo tbh ngl ok okay yeah yep nah nope gonna wanna gotta kinda sorta dunno cuz cause tho thru til ur u r y\'all ain\'t lemme gimme bro sis hmm haha hey yo'.split(' '));
/** Says no: “doesn't”, and “doesnt” too. */
const SAYS = 'do|does|did|is|are|was|were|has|have|had|would|could|should|must|might|need', DENIES = new RegExp(`^(${SAYS}|wo|ca)n'?t$`), GRANTS = new RegExp(`^(${SAYS}|will|can)$`), BARE = new RegExp(`^(${SAYS})nt$`, 'i');

/** Addresses, names of accounts, code, numbers and words of other alphabets are nobody's typos. */
const SKIP = /[@#\/\\_<>{}=|~`$\p{N}]|\p{L}\.\p{L}|(?!\p{Script=Latin})\p{L}/u;

/** A word between the marks around it. */
export function bare(word: string): [front: string, core: string, end: string] {
  const m = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su.exec(word)!;
  return [m[1], m[2], m[3]];
}

/** Letters to change, put in, leave out or swap to get from one word to the other. */
export function steps(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

/** The same word the way London and New York write it. */
const over = (s: string) => s.replace(/(?<=\p{L}{2})our/gu, 'or').replace(/(?<=\p{L}{2})(is|ys)(?=(e|ed|es|er|ers|ing|ation|ations)$)/u, (x) => (x === 'is' ? 'iz' : 'yz')).replace(/(?<=\p{L}{2})tre(s?)$/u, 'ter$1').replace(/ogue(s?)$/, 'og$1').replace(/enc(?=es?$)/, 'ens').replace(/ll(?=(ed|ing|er|ers)$)/, 'l').replace(/mme(s?)$/, 'm$1').replace(/^grey/, 'gray').replace('yoghurt', 'yogurt').replace(/^cheque/, 'check').replace(/^tyre/, 'tire').replace(/^mum/, 'mom').replace(/aeo|ae|oe/, (x) => (x === 'aeo' ? 'eo' : 'e')).replace(/^learnt$|^burnt$|^dreamt$|^spelt$/, (x) => `${x.slice(0, -1)}ed`);

/** How much surer the model has to be of a word that looks alike, one of the same family, one that only starts alike, one that could stand there too, and one that isn't there. */
const NEAR = 1, FORM = 2, FAR = 2.5, LIKELY = 4, KNOWN = 6, MISSING = 5;
/** How much surer of `b` than of `a` the model has to be before `b` counts as the same word put right. Infinity: another word. */
export function bar(a: string, b: string, common = false): number {
  const x = a.toLowerCase(), y = b.toLowerCase(), plain = (s: string) => s.replace(/['\s-]/g, '');
  if (/\p{N}/u.test(a + b)) return Infinity;
  if (x === y) return PROPER.has(x) && a !== b && /^\p{Lu}/u.test(b) ? NEAR : Infinity;
  if (plain(x) === plain(y)) return NEAR;
  // “It dont start” may become “doesn't”, never “does”: what somebody denies stays denied, and the other way around.
  const no = DENIES.test(y);
  if (DENIES.test(x) ? !no : no ? common : GRANTS.test(y) && steps(x, `${y}nt`) < steps(x, y)) return Infinity;
  if ((x === 'not') !== (y === 'not') && /^(not|now|know)$/.test(x) && /^(not|now|know)$/.test(y)) return KNOWN;
  if (FORMS.some((f) => f.has(x) && f.has(y))) return FORM;
  if (LOOSE.some((f) => f.has(x) && f.has(y))) return KNOWN;
  if (over(x) === over(y)) return Infinity;
  const n = steps(plain(x), plain(y)), long = Math.max(x.length, y.length);
  if (n === 1 && long > 3 || n === 2 && long > 5 || n === 3 && long > 8) return NEAR;
  if (n === 2 && long > 3 && x[0] === y[0]) return common ? LIKELY : FORM;
  if (n === 1 && long === 3) return common ? KNOWN : NEAR;
  return x[0] === y[0] && n / long <= 0.75 && long > 3 && !common ? FAR : Infinity;
}

const sum = (l: Float64Array, ok?: boolean[]) => { let max = -Infinity, n = 0; for (let i = 0; i < l.length; i++) if ((!ok || ok[i]) && l[i] > max) max = l[i]; for (let i = 0; i < l.length; i++) if (!ok || ok[i]) n += Math.exp(l[i] - max); return max + Math.log(n); };
const top = (l: Float64Array, ok?: boolean[]) => { let b = -1; for (let i = 0; i < l.length; i++) if ((!ok || ok[i]) && (b < 0 || l[i] > l[b])) b = i; return b; };

export async function* mend(o: { ids: readonly number[]; /** What the model wants before each of them and behind the last: they are read already. */ after: Float64Array[]; mind: Mind; vocab: Vocab; say: (ids: number[]) => string; spell: (text: string) => number[] }): AsyncGenerator<Mend> {
  const { ids, mind, vocab: v, say } = o, words = wordsIn(ids, v), spell = (w: number) => say(ids.slice(...words[w]) as number[]).trim(), goesOn = (id: number) => v.letters[id] && !/^\s/.test(v.text[id]) || /^['’-]\p{L}*$/u.test(v.text[id]);
  /** `put`: the word a missing one was put in front of. It isn't done twice. */
  let at = 0, put = -1, start = 0, base = mind.pos() - ids.length, after = o.after;
  while (at < words.length) {
    const wants = (k: number) => after[k - start], place = (k: number) => base + k - start;
    /** What the model writes from token `k` on until its word is over, and what it would write behind it. */
    const write = async (k: number, id: number, more = 0) => {
      const read = mind.aside(place(k)), out: number[] = [];
      let l: Float64Array, odds = 0;
      for (let t = id; ;) {
        out.push(t);
        l = await read(t);
        t = top(l);
        if (out.length >= 7 || !goesOn(t) && !(more > 0 && v.opens[t] && more--)) return { out, odds, next: t };
        odds += l[t] - sum(l);
      }
    };
    let did: (Mend & { ids: number[] }) | null = null;
    for (let w = at; w < words.length && !did; w++) {
      const [from, to] = words[w], word = spell(w), [, core] = bare(word), opens = v.opens[ids[from]];
      if (!core || SKIP.test(word) || CHAT.has(core.toLowerCase())) continue;
      // Common words are one token, with the blank in front.
      const common = o.spell(` ${core}`).length === 1;
      // Without its apostrophe “dont” is never right, whatever the model thinks of it.
      const anyway = () => { if (!BARE.test(core)) return; const [a, , z] = bare(word), now = `${core.slice(0, -1)}'${core.at(-1)}`; did = { word: w, words: 1, now: a + now + z, margin: KNOWN, ids: o.spell((opens ? ' ' : '') + now) }; };
      let miss = -1, best = -1;
      for (let k = from; k < to && miss < 0; k++) {
        if (!v.letters[ids[k]]) continue;
        const b = top(wants(k), k === from && opens ? v.opens : undefined);
        if (v.low[b] !== v.low[ids[k]] || (ids[k] !== b && PROPER.has(core.toLowerCase()))) { miss = k; best = b; }
      }
      // The word is there, and the model would have made it longer.
      if (miss < 0 && v.letters[ids[to - 1]]) { const b = top(wants(to)); if (goesOn(b)) { miss = to; best = b; } }
      if (miss < 0) { anyway(); continue; }
      const ok = miss === from && opens ? v.opens : undefined, l = wants(miss), head = l[best] - sum(l, ok);
      let own = miss < to ? l[ids[miss]] - sum(l, ok) : miss < ids.length ? l[ids[miss]] - sum(l) : 0;
      for (let k = miss + 1; k < to; k++) if (v.letters[ids[k]]) own += wants(k)[ids[k]] - sum(wants(k));
      const prev = w ? bare(spell(w - 1))[1].toLowerCase() : '', twice = prev === core.toLowerCase();
      // Whatever it goes on to write can only make it less likely.
      if (!twice && head - own <= NEAR) { anyway(); continue; }
      const kept = ids.slice(from, miss);
      // Its word may be over where this one goes on: “tooked”.
      let wrote = miss > from && !goesOn(best) ? { out: [], odds: 0, next: best } : await write(miss, best), now = bare(say([...kept, ...wrote.out]).trim())[1], margin = head + wrote.odds - own;
      const next = w + 1 < words.length ? bare(spell(w + 1))[1] : '';
      const set = (words: number, now: string, tokens: number[]) => { did = { word: w, words, now, margin, ids: tokens }; }, low = now.toLowerCase();
      const marks = (many: number) => { const [a] = bare(word), [, , z] = bare(spell(w + many - 1)); return [a, z]; };
      if (twice && prev !== 'that' && prev !== 'had' && own < -2) { set(1, '', []); continue; }
      if (!now) continue;
      // “your ever in town”: with its apostrophe, if the model finds that likelier.
      const apart = APART.get(core.toLowerCase());
      if (apart && miss === from) {
        const [one, ...more] = o.spell((opens ? ' ' : '') + apart), read = mind.aside(place(from));
        let odds = l[one] - sum(l, ok), k = one;
        for (const id of more) { const a = await read(k); odds += a[id] - sum(a); k = id; }
        if (odds - own > FORM) { const [a, z] = marks(1); set(1, a + (/^\p{Lu}/u.test(core) ? apart[0].toUpperCase() + apart.slice(1) : apart) + z, [one, ...more]); continue; }
      }
      // “some one”: the model would have written the two in one.
      if (next && low === (core + next).toLowerCase() && margin > 1) { const [a, z] = marks(2); set(2, a + now + z, [...kept, ...wrote.out]); continue; }
      // “alot”: it would have written it in two. “dont”: so it would, but this is not how it was meant.
      if (core.length > now.length && core.toLowerCase().startsWith(low.slice(0, 2)) && v.opens[wrote.next] && margin > NEAR) {
        const two = wrote.out.length ? await write(miss, best, 1) : await write(miss, wrote.next), said = bare(say([...kept, ...two.out]).trim())[1], short = SHORT.get(said.toLowerCase());
        if (short && short.replace("'", '').toLowerCase() === core.toLowerCase()) { const [a, z] = marks(1), as = /^\p{Lu}/u.test(core) ? short[0].toUpperCase() + short.slice(1) : short; set(1, a + as + z, o.spell((opens ? ' ' : '') + as)); continue; }
        // “allready” falls into two good words too: the one it was meant to be comes first.
        const one = common ? undefined : topIds(wants(from), 24).find((id) => id !== ids[from] && v.letters[id] && bar(core, v.text[id].trim()) === NEAR && wants(from)[id] > wants(from)[top(wants(from))] - 4);
        if (one !== undefined) { const [a, z] = marks(1); set(1, a + v.text[one].trim() + z, [one]); continue; }
        if (said.replace(/\s/g, '').toLowerCase() === core.toLowerCase()) { const [a, z] = marks(1); set(1, a + said + z, [...kept, ...two.out]); continue; }
      }
      // A small word is missing in front of this one.
      if (miss === from && SMALL.has(low) && v.low[wrote.next] === v.low[ids[from]] && !SMALL.has(core.toLowerCase()) && w !== put && margin > MISSING) { set(0, now, wrote.out); continue; }
      if (bar(core, now, common) === Infinity) for (const id of topIds(l, 24)) {
        if (id === best || ok && !ok[id] || !v.letters[id]) continue;
        const odds = l[id] - sum(l, ok) - own;
        if (odds < 1) break;
        if (bar(core, bare(say([...kept, id]).trim())[1], common) >= odds) continue;
        const two = await write(miss, id), word = bare(say([...kept, ...two.out]).trim())[1], m = odds + two.odds;
        if (m > bar(core, word, common)) { wrote = two; now = word; margin = m; break; }
      }
      if (margin > bar(core, now, common)) { const [a, z] = marks(1); set(1, a + now + z, [...kept, ...wrote.out]); }
      else anyway();
    }
    const fix = did as (Mend & { ids: number[] }) | null;
    if (!fix) return;
    const { ids: tokens, ...said } = fix, from = words[fix.word][0], tail = fix.words ? [...ids.slice(...words[fix.word + fix.words - 1])].slice(-1).filter((id) => fix.now && !v.letters[id]) : [];
    // What comes behind it is read again, with the word put right in front.
    const all = [...tokens, ...tail], here = wants(from), next = words[fix.word + fix.words]?.[0] ?? ids.length, rest = ids.slice(next);
    mind.back(place(from));
    const got = all.length + rest.length ? await mind.read([...all, ...rest]) : [];
    after = all.length ? got.slice(all.length - 1) : [here, ...got];
    [start, base] = [next, mind.pos() - rest.length];
    if (!fix.words) put = fix.word;
    yield said;
    at = fix.word + fix.words;
  }
}

export const MOST_LETTERS = 4000;
/** What is asked of the model, in front of every sentence. */
export const ASK = 'Fix the typos in this text. Change nothing else.\n\n';
/** One part of a text that is read by itself: its words, and where each stands in the whole. */
export type Stretch = { text: string; words: { from: number; to: number }[] };

/** Cuts a text at the ends of its sentences and lines. A sentence read by itself keeps the model from drifting, and a dozen go at once. Quotes become the plain ones a model writes. */
export function stretches(text: string): Stretch[] {
  const all: Stretch[] = [], plain = text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
  let now: Stretch['words'] = [];
  const over = () => { if (now.length) all.push({ text: now.map((w) => plain.slice(w.from, w.to)).join(' '), words: now }); now = []; };
  for (const m of plain.matchAll(/\S+/g)) {
    const from = m.index, to = from + m[0].length;
    if (now.length && /\n\s*\n|\n\s*[-*•\d]/.test(plain.slice(now.at(-1)!.to, from) + m[0][0])) over();
    now.push({ from, to });
    if (now.length >= 80 || (/[.!?…:]["')\]]*$/.test(m[0]))) over();
  }
  over();
  return all;
}

/** Marks that are the same around the wrong word and the right one are not part of it: how many letters to leave out in front and behind, and the word. */
export function inside(was: string, now: string): [front: number, now: string, end: number] {
  const [a, core, z] = bare(was), [b, word, y] = bare(now);
  return core && word && a.length === b.length && z.length === y.length ? [a.length, word, z.length] : [0, now, 0];
}

/** The text with every typo put right. */
export const mended = (text: string, fixes: readonly { from: number; to: number; now: string }[]) =>
  [...fixes].sort((a, b) => b.from - a.from).reduce((t, f) => t.slice(0, f.from) + f.now + (f.from === f.to ? ' ' : '') + t.slice(!f.now && t[f.to] === ' ' ? f.to + 1 : f.to), text);

/** The text for a terminal: what was wrong crossed out in gray, and what it should be behind it in green. */
export const crossedOut = (text: string, fixes: readonly { from: number; to: number; now: string }[]) => {
  let out = '', at = 0;
  for (const f of [...fixes].sort((a, b) => a.from - b.from)) {
    const was = text.slice(f.from, f.to), said = [was && `\x1b[9;38;5;245m${was}\x1b[0m`, f.now && `\x1b[1;38;5;42m${f.now}\x1b[0m`].filter(Boolean).join(' ');
    out += text.slice(at, f.from) + said + (was ? '' : ' ');
    at = f.to;
  }
  return out + text.slice(at);
};
