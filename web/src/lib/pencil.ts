// What a small model gets wrong and any computer gets right: counting letters, sums, which of two numbers is bigger, today's
// date. The reader's own browser works it out while the question is in the box and hands the result over with it. Only a
// question that is nothing else is taken: anything with a story around the numbers goes to the model as it was typed.

export type Worked = {
  by: 'count' | 'sum' | 'size' | 'date';
  /** What the model is given, as a sentence. */ fact: string;
  /** The same for the eye: letters with the counted ones marked, or a line. */
  show: { word: string; at: number[]; says: string } | { line: string };
};

// ---- numbers, exact: a fraction of two whole numbers

type Q = readonly [bigint, bigint];
const abs = (n: bigint) => (n < 0n ? -n : n), gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : a);
const of = (n: bigint, d = 1n): Q => { if (!d) throw new Error('nothing'); const g = gcd(abs(n), abs(d)) || 1n, s = d < 0n ? -1n : 1n; return [(s * n) / g, (s * d) / g]; };
const read = (t: string): Q => { const [a, b = ''] = t.replace(/[,$€£]/g, '').split('.'); return of(BigInt((a || '0') + b), 10n ** BigInt(b.length)); };
const DIGITS = 6;
const commas = (n: bigint) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
/** As it is written, and whether that is all of it. */
function write([n, d]: Q): { text: string; whole: boolean } {
  const m = abs(n), scaled = (m * 10n ** BigInt(DIGITS) * 2n + d) / (2n * d), whole = (m * 10n ** BigInt(DIGITS)) % d === 0n;
  const rest = String(scaled % 10n ** BigInt(DIGITS)).padStart(DIGITS, '0').replace(/0+$/, '');
  return { text: `${n < 0n ? '−' : ''}${commas(scaled / 10n ** BigInt(DIGITS))}${rest && `.${rest}`}`, whole };
}
const root = (n: bigint): bigint => { if (n < 2n) return n; let x = 1n << BigInt((n.toString(2).length + 1) >> 1); for (;;) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; } };

type Tok = { n: Q; said: string } | string;
const WORDS: [RegExp, string][] = [
  [/\b(multiplied by|times)\b/g, ' * '], [/\b(divided by|over)\b/g, ' / '], [/\bplus\b/g, ' + '], [/\bminus\b/g, ' - '],
  [/\bto the power of\b/g, ' ^ '], [/\bsquared\b/g, ' ^ 2 '], [/\bcubed\b/g, ' ^ 3 '], [/\b(the )?square root of\b|\bsqrt\b|√/g, ' R '],
  [/\bper ?cent\b/g, '%'], [/×|·/g, ' * '], [/÷/g, ' / '], [/[−–]/g, '-'], [/\*\*/g, '^'], [/([\d)])\s*x\s*(?=[\d(])/g, '$1 * '],
];
/** 9/11, 24/7, 2024-25, 7-11, 50-50: written tight, these are seldom sums. */
const NAMES = /^(\d{1,2}\/\d{1,2}(\/\d{2,4})?|\d{4}[-–]\d{2,4}|\d+(-\d+){2,})$/;

function tokens(t: string): Tok[] | null {
  const out: Tok[] = [];
  for (const m of t.matchAll(/\s*(?:([$€£]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)|(of\b|[-+*/^()%R])|(\S))/g)) {
    if (m[3]) return null;
    if (m[1]) out.push({ n: read(m[1]), said: m[1] }); else out.push(m[2]);
  }
  return out;
}

/** A sum with nothing around it, by the usual rules, or null. */
function sum(t: Tok[]): { is: Q; about: boolean } | null {
  let at = 0, about = false;
  const small = (q: Q) => { if (q[0].toString().length > 60 || q[1].toString().length > 60) throw new Error('too long'); return q; };
  const atom = (): Q => {
    const x = t[at++];
    if (x === undefined) throw new Error('ends early');
    if (typeof x !== 'string') { if (t[at] === '%' ) { at++; return of(x.n[0], x.n[1] * 100n); } return x.n; }
    if (x === '-') { const v = power(); return [-v[0], v[1]]; }
    if (x === '(') { const v = add(); if (t[at++] !== ')') throw new Error('open'); return v; }
    if (x === 'R') {
      const [n, d] = atom();
      if (n < 0n) throw new Error('no root');
      const a = root(n), b = root(d);
      if (a * a === n && b * b === d) return of(a, b);
      about = true;
      const S = 10n ** 20n;
      return of(root((n * S * S) / d), S);
    }
    throw new Error('not a number');
  };
  const power = (): Q => {
    const b = atom();
    if (t[at] !== '^') return b;
    at++;
    const e = power();
    if (e[1] !== 1n || abs(e[0]) > 200n) throw new Error('too far');
    return small(e[0] < 0n ? of(b[1] ** -e[0], b[0] ** -e[0]) : of(b[0] ** e[0], b[1] ** e[0]));
  };
  const mul = (): Q => {
    let a = power();
    for (;;) {
      const o = t[at];
      if (o === '*' || o === 'of') { at++; const b = power(); a = small(of(a[0] * b[0], a[1] * b[1])); }
      else if (o === '/') { at++; const b = power(); a = small(of(a[0] * b[1], a[1] * b[0])); }
      else return a;
    }
  };
  const add = (): Q => {
    let a = mul();
    for (;;) {
      const o = t[at];
      if (o !== '+' && o !== '-') return a;
      at++;
      const b = mul(), s = o === '+' ? 1n : -1n;
      a = small(of(a[0] * b[1] + s * b[0] * a[1], a[1] * b[1]));
    }
  };
  try { const is = add(); return at === t.length ? { is, about } : null; } catch { return null; }
}

const SIGN: Record<string, string> = { '*': '×', '/': '÷', '-': '−', R: '√' };
const spell = (t: Tok[]) => t.map((x, i) => (typeof x !== 'string' ? x.said : SIGN[x] ?? x) + (x === '(' || x === 'R' || t[i + 1] === ')' || t[i + 1] === '%' || t[i + 1] === '^' || x === '^' || i === t.length - 1 ? '' : ' ')).join('');

const ASKS = /^(?:(?:hey|hi|ok|okay|so|please|can you|could you)[, ]+)*(?:what(?:'s| is| are| does)|whats|how much (?:is|are|does)|how many is|calculate|compute|work out|solve(?: for)?|evaluate|tell me|find|give me)?\s*(?:the (?:answer to|result of|value of|sum of)\s+)?/;
function sums(q: string): Worked | null {
  const bare = q.replace(ASKS, '').replace(/\s*(?:=\s*\??|equals?(?: to)?|make|come to)?\s*$/, '').trim();
  if (!/\d/.test(bare) || NAMES.test(bare)) return null;
  const tight = /^(\d+)-(\d+)$/.exec(bare);
  if (tight && Number(tight[1]) <= Number(tight[2])) return null;
  let t = bare;
  for (const [a, b] of WORDS) t = t.replace(a, b);
  const toks = tokens(t);
  if (!toks || !toks.some((x) => typeof x === 'string' && '+-*/^R of'.includes(x) && x !== ' ') || toks.filter((x) => typeof x !== 'string').length < (toks.includes('R') ? 1 : 2)) return null;
  const got = sum(toks);
  if (!got) return null;
  const w = write(got.is), said = spell(toks), money = /^[$€£]/.exec(toks.map((x) => (typeof x === 'string' ? '' : x.said)).join(''))?.[0] ?? '';
  const cents = money && w.whole && /\.\d$/.test(w.text) ? '0' : '', line = `${said} ${got.about || !w.whole ? '≈' : '='} ${money && w.text[0] !== '−' ? money : ''}${w.text}${cents}`;
  // Told only the sum, it sometimes set out to do it again by hand and got lost. Told that this is the answer, it doesn't.
  return { by: 'sum', fact: `${line.replace('≈', 'is about')}. The answer is ${line.split(/ [=≈] /).at(-1)}.`, show: { line } };
}

// ---- which is bigger

const N = String.raw`(-?[$€£]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|-?\.\d+)`;
const MORE = 'bigger|larger|greater|higher|more', LESS = 'smaller|less|lower';
const PAIR = [
  new RegExp(String.raw`^(?:which|what)(?: number| one)?(?:'s| is)?(?: the)? (${MORE}|${LESS})(?: number| one)?[:,]?(?: between)? ${N}(?:,? (?:or|and|vs\.?) )${N}$`),
  new RegExp(String.raw`^${N}(?:,? (?:or|and|vs\.?) )${N}[,:.?]? ?(?:which|what)(?: number| one)?(?:'s| is)?(?: the)? (${MORE}|${LESS})(?: number| one)?$`),
  new RegExp(String.raw`^is ${N} (${MORE}|${LESS}) than ${N}$`),
];
function bigger(q: string): Worked | null {
  const m = PAIR.map((r) => r.exec(q)).findIndex(Boolean);
  if (m < 0) return null;
  const g = PAIR[m].exec(q)!, [word, a, b] = m === 0 ? [g[1], g[2], g[3]] : m === 1 ? [g[3], g[1], g[2]] : [g[2], g[1], g[3]];
  const num = (t: string): Q => { const v = read(t.replace('-', '')); return t.startsWith('-') ? [-v[0], v[1]] : v; }, x = num(a), y = num(b), diff = of(x[0] * y[1] - y[0] * x[1], x[1] * y[1]);
  if (!diff[0]) return { by: 'size', fact: `${a} and ${b} are equal.`, show: { line: `${a} = ${b}` } };
  const [hi, lo] = diff[0] > 0n ? [a, b] : [b, a], by = write([abs(diff[0]), diff[1]]).text, small = new RegExp(`^(${LESS})$`).test(word);
  const line = small ? `${lo} is ${word} than ${hi}.` : `${hi} is ${word} than ${lo}, by ${by}.`;
  const yes = (small ? lo : hi) === a, other = small ? 'bigger' : 'smaller';
  return { by: 'size', fact: m === 2 ? (yes ? `Yes, ${a} is ${word} than ${b}.` : `No, ${a} is not ${word} than ${b}. ${a} is ${other} than ${b}.`) : small ? `The answer is ${lo}. It is ${word} than ${hi}.` : line, show: { line: `${hi} − ${lo} = ${by}` } };
}

// ---- letters

const nth = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const WORD = String.raw`["'“‘]?([\p{L}][\p{L}'’-]{1,40}?)["'”’]?`, PHRASE = String.raw`["“‘']([^"“”]{2,120}?)["”’']`;
const THERE = String.raw`(?: are there| are| is| does it take| do you see| do we have)?(?: there)?`;
const COUNT = [
  new RegExp(String.raw`^how many (?:times (?:does|is) )?(?:the )?(?:letters? )?["'“‘]?(\p{L})["'”’]?(?:['’]?s|es)?(?: letters)?${THERE}(?: appears?| occurs?| used)? (?:in|does) (?:the )?(?:words? |name |spelling of )?(?:${PHRASE}|${WORD})(?: have| contain)?$`, 'iu'),
  new RegExp(String.raw`^count (?:the )?(?:number of )?(?:letter )?["'“‘]?(\p{L})["'”’]?(?:['’]?s)?(?: letters)? in (?:the )?(?:word )?(?:${PHRASE}|${WORD})$`, 'iu'),
];
const LONG = [new RegExp(String.raw`^how many (letters|characters|vowels|consonants)${THERE} in (?:the (?:word|name) )?(?:${PHRASE}|${WORD})$`, 'iu'), new RegExp(String.raw`^how many (letters|characters|vowels|consonants) does (?:the (?:word|name) )?(?:${PHRASE}|${WORD}) have$`, 'iu')];
const BACK = [new RegExp(String.raw`^(?:how do you |can you |please )?(?:spell|write|say|reverse) (?:the word )?${WORD}(?: spelled| spelt)?(?: backwards?| in reverse| the other way around)$`, 'iu'), new RegExp(String.raw`^(?:what(?:'s| is) )(?:the word )?${WORD}(?: spelled| spelt)?(?: backwards?| in reverse)$`, 'iu'), new RegExp(String.raw`^reverse (?:the )?(?:word|letters (?:of|in)(?: the word)?|string) ${WORD}$`, 'iu')];
const HOW_LONG = new RegExp(String.raw`^how many words${THERE} in (?:this|the|the following|my) (?:sentence|text|phrase|line)[:,]? *(?:${PHRASE}|(.{3,400}))$`, 'iu');
/** "And how many letters does it have?" is about the word before. */
const IT = /^(it|that|that word|this word)$/i, its = (word: string, last: string | null) => (IT.test(word) ? last : word);
const spelled = (w: string) => [...w].join('-');

function letters(typed: string, last: string | null): Worked | null {
  for (const r of COUNT) {
    const m = r.exec(typed);
    if (!m) continue;
    const c = m[1].toLowerCase(), word = its(m[2] ?? m[3], last);
    if (!word) return null;
    const all = [...word], at = all.flatMap((x, i) => (x.toLowerCase() === c ? [i] : [])), n = at.length;
    const count = `${n} letter${n === 1 ? '' : 's'} ${c}`;
    return { by: 'count', fact: /\s/.test(word) ? `"${word}" has ${count}.` : `The word ${word} is spelled ${spelled(word)}. It has ${count}${n ? `: the ${list(at.map((i) => nth(i + 1)))}` : ''}.`, show: { word, at, says: `${n}` } };
  }
  for (const r of LONG) {
    const m = r.exec(typed);
    if (!m || (!m[2] && !(last && IT.test(m[3])) && /^(it|this|that|total|alphabet|english|spanish|korean|japanese|german|french)$/i.test(m[3]) && !/\bword\b/i.test(typed))) continue;
    const what = m[1].toLowerCase(), word = its(m[2] ?? m[3], last);
    if (!word) return null;
    const all = [...word], is = what === 'characters' ? () => true : what === 'letters' ? (x: string) => /\p{L}/u.test(x) : (x: string) => /\p{L}/u.test(x) && /[aeiou]/i.test(x) === (what === 'vowels');
    const at = all.flatMap((x, i) => (is(x) ? [i] : [])), n = at.length, name = n === 1 ? what.slice(0, -1) : what;
    return { by: 'count', fact: `The word ${word} is spelled ${spelled(word)}. It has ${n} ${name}${what === 'vowels' || what === 'consonants' ? `: ${list(at.map((i) => all[i]))}` : ''}.`, show: { word, at, says: `${n}` } };
  }
  for (const r of BACK) {
    const m = r.exec(typed);
    const word = m && its(m[1], last);
    if (word) { const back = [...word.toLowerCase()].reverse().join(''); return { by: 'count', fact: `${word} spelled backwards is ${back}.`, show: { line: `${word} ⇄ ${back}` } }; }
  }
  const s = HOW_LONG.exec(typed);
  if (s) { const text = (s[1] ?? s[2]).trim(), n = text.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length; return { by: 'count', fact: `The sentence has ${n} words.`, show: { line: `${n} words` } }; }
  return null;
}

// ---- today

const DAY = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' } as const, say = (d: Date, how: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-US', how);
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const FEASTS: Record<string, [number, number]> = { christmas: [12, 25], 'christmas day': [12, 25], 'christmas eve': [12, 24], xmas: [12, 25], 'new year': [1, 1], "new year's": [1, 1], 'new years': [1, 1], "new year's day": [1, 1], "new year's eve": [12, 31], 'new years eve': [12, 31], halloween: [10, 31], "valentine's day": [2, 14], 'valentines day': [2, 14] };
const MONTH_DAY = String.raw`(${MONTHS.join('|')}) (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?`;
const real = (y: number, m: number, d: number) => { const x = new Date(y, m - 1, d); return x.getMonth() === m - 1 && x.getDate() === d ? x : null; };
const days = (a: Date, b: Date) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);

function dates(q: string, typed: string, now: Date): Worked | null {
  const today = say(now, DAY), line = { show: { line: today } };
  if (/^(?:what(?:'s| is)|whats|tell me) (?:today'?s date|the date(?: today| right now)?|the current date|the day today|today)$|^what (?:date|day) is (?:it|today)(?: today| right now| now)?$|^what is the date today$/.test(q)) return { by: 'date', fact: `Today is ${today}.`, ...line };
  if (/^(?:what|which) day of the week is (?:it|today)(?: today)?$/.test(q)) return { by: 'date', fact: `Today is ${say(now, { weekday: 'long' })}.`, ...line };
  if (/^(?:what|which) year (?:is it|are we in|is this)(?: now| right now| today)?$|^what(?:'s| is) the (?:current )?year$/.test(q)) return { by: 'date', fact: `The current year is ${now.getFullYear()}.`, ...line };
  if (/^(?:what|which) month (?:is it|are we in|is this)(?: now)?$/.test(q)) return { by: 'date', fact: `The current month is ${say(now, { month: 'long', year: 'numeric' })}.`, ...line };
  if (/^what(?:'s| is) the time(?: now| right now)?$|^what time is it(?: now| right now)?$/.test(q)) { const t = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); return { by: 'date', fact: `The time is ${t}.`, show: { line: `${t}, ${today}` } }; }
  const until = new RegExp(String.raw`^how (?:many (days|weeks)(?: are(?: there)?| is it)?(?: left)?|(long)(?: is it)?) (?:until|till|til|to|before)(?: the)? (.+?)$`).exec(q);
  if (until) {
    const f = FEASTS[until[3]], m = new RegExp(`^${MONTH_DAY}$`).exec(until[3]);
    const [mo, d, y] = f ? [f[0], f[1], 0] : m ? [MONTHS.indexOf(m[1]) + 1, Number(m[2]), Number(m[3] ?? 0)] : [0, 0, 0];
    if (!mo) return null;
    let then = real(y || now.getFullYear(), mo, d);
    if (then && !y && days(now, then) < 0) then = real(now.getFullYear() + 1, mo, d);
    if (!then || days(now, then) < 0) return null;
    const n = days(now, then), wk = until[1] === 'weeks' ? ` That is ${Math.floor(n / 7)} weeks and ${n % 7} days.` : '';
    const name = f ? `${typed.slice(-until[3].length)}, ${say(then, { month: 'long', day: 'numeric', year: 'numeric' })}` : say(then, { month: 'long', day: 'numeric', year: 'numeric' });
    return { by: 'date', fact: `Today is ${say(now, { month: 'long', day: 'numeric', year: 'numeric' })}. There ${n === 1 ? 'is 1 day' : `are ${n} days`} until ${name}.${wk}`, show: { line: `${n} day${n === 1 ? '' : 's'} to ${say(then, DAY)}` } };
  }
  const was = new RegExp(String.raw`^(?:what|which) day(?: of the week)? (?:is|was|will|did)(?: be)? ${MONTH_DAY}(?: be| fall on)?$`).exec(q);
  if (was) { const d = real(Number(was[3] ?? now.getFullYear()), MONTHS.indexOf(was[1]) + 1, Number(was[2])); return d && { by: 'date', fact: `${say(d, { month: 'long', day: 'numeric', year: 'numeric' })} is a ${say(d, { weekday: 'long' })}.`, show: { line: say(d, DAY) } }; }
  const born = /^how old (?:is|would|will)(?: be)? (?:someone|somebody|a person|a man|a woman|you|i)(?: be)?(?: if)?(?: who(?: was|'s)?| they were| i was| you were)?(?: born)? in (\d{4})(?: be)?(?: now| today| this year)?$/.exec(q);
  if (born) { const y = Number(born[1]), n = now.getFullYear() - y; return n > 0 && n < 130 ? { by: 'date', fact: `Someone born in ${y} turns ${n} in ${now.getFullYear()}: ${n - 1} before their birthday, ${n} after it.`, show: { line: `${now.getFullYear()} − ${y} = ${n}` } } : null; }
  return null;
}

/** What can be worked out for this question, or null: then the model is on its own. `before`: what was worked out for the one before it. */
export function workOut(typed: string, now = new Date(), before?: Worked): Worked | null {
  const t = typed.trim().replace(/[\s?!.]+$/, '').replace(/[‘’]/g, "'").replace(/^(?:and|so|ok|okay|then)[, ]+(?=how |what |which |is |spell )/i, '');
  if (!t || t.length > 480 || t.includes('\n')) return null;
  const q = t.toLowerCase().replace(/\s+/g, ' ');
  return letters(t.replace(/\s+/g, ' '), before && 'word' in before.show && !/\s/.test(before.show.word) ? before.show.word : null) ?? dates(q, t.replace(/\s+/g, ' '), now) ?? bigger(q) ?? sums(q);
}

/** The question the way it goes to the model: what was worked out stands before it. Behind it, the model takes it for a joke or a next question. */
export const withWork = (q: string, w: Worked | null) => (w ? `${w.fact}\n\n${q}` : q);
