// A button for the bookmarks bar: on any web page it takes the words that are on it to the live chamber, to ask about. Nothing is
// installed, and nothing is read before the press. The words travel in the new window's name, which only that window can see, so
// they are in no address, no history and no log.
import { keywords, passages, picked, restsOn, sharesMost, type Article, type Found, type Passage } from './lookup.ts';

/** What was on a page: its name, the site it is on, and its words. `part`: only what was marked with the pointer. */
export type Grabbed = { title: string; /** Empty for a text that was pasted. */ host: string; text: string; /** All of its words, short lines and tables too, for a page short enough to be read whole. */ all: string; part?: boolean; /** The README and documents of a code project. */ code?: boolean; /** Only the first of it: it was longer than what is taken. */ cut?: boolean };

const MARK = 'quorum:', /** Letters taken at most: about forty pages. */ MOST = 120_000;
/** Letters from which a pasted text is something to ask about, and no message by itself. The box on the front page has the same number (ask.ts). */
export const A_TEXT = 1_200;
/** Letters of a page that are read as soon as it lands: about a thousand tokens. */
export const HEAD = 4200;
/** Letters looked out for one question on a page that is longer than that. */
const FOR_ONE = 2600;

/** What runs on the page. The longest article or main part, or all of the page when it has none; what is marked goes first. */
const taking = (to: string) => `(()=>{const d=document,s=String(getSelection()).trim(),m=[...d.querySelectorAll('article,main,[role=main]')].map(e=>e.innerText).sort((a,b)=>b.length-a.length)[0]||'',t=s.length>80?s:m.length>600?m:d.body.innerText,n='${MARK}'+JSON.stringify([d.title,location.hostname,t.slice(0,${MOST}),s.length>80?1:0]);if(!open('${to}',n)){name=n;location.href='${to}'}})()`;
/** The address of the button. */
export const button = (site: string) => `javascript:${encodeURIComponent(taking(`${site}/live/?page`))}`;
/** The name of the window for these words, the way the button gives it. */
export const carrying = (title: string, host: string, text: string) => MARK + JSON.stringify([title, host, text.slice(0, MOST), 0]);

/** The list of what a paper cites, at its end. It is full of names and numbers of other papers, and none of them answer a question about this one. */
const CITED = /^[ \t]*(?:\d+\.?[ \t]+)?(?:references|bibliography|works cited|literature cited)[ \t]*:?[ \t]*$/gim;
export function own(text: string) {
  const from = [...text.matchAll(CITED)].map((m) => m.index).filter((at) => at > text.length * 0.3)[0];
  if (from === undefined) return text;
  // What comes after the list, an appendix for one, is the paper's own again.
  const list = text.slice(from), end = /\n[ \t]*(?:appendix|appendices|supplementa)[^\n]{0,90}\n/i.exec(list.slice(200));
  return text.slice(0, from) + (end ? list.slice(200 + end.index) : '');
}

const STARTS = /^\s*(?:[-*•–—]|\(?\d{1,3}[.)]|\(?[a-z][.)])\s/i;
/** Lines that were broken at the width of a page, as in a mail, an old book or the words of a PDF, are paragraphs again. A list, a table, a poem and a log stay as they are: their next line is no middle of a sentence. */
export function unwrapped(text: string): string {
  const lines = text.replace(/\r\n?|\f/g, '\n').split('\n').map((l) => l.trimEnd()), full = lines.filter(Boolean), wide = full.map((l) => l.length).sort((a, b) => a - b)[Math.floor(full.length * 0.9)] ?? 0;
  if (full.length < 8 || wide < 40 || wide > 120) return text;
  const goesOn = (i: number) => lines[i].length > wide * 0.7 && !!lines[i + 1], open = lines.flatMap((l, i) => (goesOn(i) && !/[.!?:;"”’)]$/.test(l) ? [lines[i + 1]] : []));
  if (open.length < 4 || open.filter((l) => /^\s*[\p{Ll}\p{Lo}]/u.test(l)).length < open.length * 0.6) return text;
  // "inter-" and "national" are one word, unless the text writes it with its hyphen somewhere else.
  const joined = new Set(text.match(/\p{L}+-\p{L}+/gu)), out: string[] = [];
  // A paragraph may be all of the text, so it is put together piece by piece and looked at one line at a time.
  lines.forEach((l, i) => {
    if (!i || !goesOn(i - 1) || STARTS.test(l) || (/^\s{2,}/.test(l) && !/^\s{2,}/.test(lines[i - 1]))) return void out.push(i ? '\n' : '', l);
    const was = lines[i - 1], next = l.trimStart(), a = /(\p{L}+)-$/u.exec(was)?.[1], b = /^\p{Ll}+/u.exec(next)?.[0];
    if (!a || !b) out.push(' ');
    else if (!joined.has(`${a}-${b}`)) out.push(out.pop()!.slice(0, -1));
    out.push(next);
  });
  return out.join('');
}

/** Lines that say something. Menus, buttons and captions of a word or two are left out. */
export const clean = (text: string): string => text.replace(/\r/g, '').replace(/[\t\u00a0 ]+/g, ' ').split(/\n+/).map((l) => l.trim()).filter((l, i, all) => l.length >= 25 && l !== all[i - 1]).join('\n');

/** What the window was given, if it was. `null`: nothing. */
export function read(name: string): Grabbed | null {
  if (!name.startsWith(MARK)) return null;
  try {
    const [title, host, text, part] = JSON.parse(name.slice(MARK.length)) as unknown[];
    if (typeof title !== 'string' || typeof host !== 'string' || typeof text !== 'string') return null;
    const words = clean(own(text)) || text.trim();
    return words.length < 40 ? null : { title: title.trim().replace(/\s+/g, ' ').slice(0, 160) || host, host: host.replace(/^www\./, '').slice(0, 80), text: words, all: text, ...(part ? { part: true } : {}) };
  } catch { return null; }
}

/** Tokens of a pasted text that are read as soon as it lands, whole if it has no more: somebody who pastes four pages means all four. The floor takes 3,400 with the talk, so this leaves room for a count that is only near. */
const AT_MOST = 2_500;
/** About how many tokens the model makes of a piece of text. Held against its own tokenizer on ten kinds of text, from Spanish to a server log, it says between 0.8 and 1.2 of the real count. */
const cost = (piece: string) => (/^[a-z]+$/i.test(piece) ? Math.ceil(piece.length / 7) : /^[\x21-\x7e]+$/.test(piece) ? Math.ceil(piece.length / 2) : [...piece].reduce((n, c) => n + (c < '\x7f' ? 0.5 : c < '\u0250' ? 1 : c < '\u0600' ? 0.55 : c >= '\uac00' && c <= '\ud7a3' ? 2.1 : 1.3), 0));
const PIECE = /[a-z]+|\p{L}+|\p{N}+|[^\s\p{L}\p{N}]+/giu;
/** How many letters of a text make so many tokens. All of them, if it has fewer. */
export function lettersFor(text: string, tokens: number): number {
  for (const m of text.matchAll(PIECE)) if ((tokens -= cost(m[0])) < 0) return m.index;
  return text.length;
}
/** Letters that open it. */
const opens = new WeakMap<Grabbed, number>();
const openTo = (g: Grabbed) => { if (g.host) return HEAD; if (!opens.has(g)) opens.set(g, lettersFor(g.text, AT_MOST)); return opens.get(g)!; };

/** A line that asks for something, or tells what to do with the text above or under it. */
const asks = (line: string) => line.length <= 300 && (/[?:]$/.test(line) || /^(?:please |can you |could you |now |and )?(?:sum|summari[sz]e|tl;?dr|explain|translate|rewrite|rephrase|proofread|correct|fix|shorten|simplify|turn|make|write|list|find|extract|compare|answer|tell|give|show|describe|who|what|when|where|why|how|which|is|are|does|do|did)\b/i.test(line) && !/[.!]\s+\S/.test(line));
/** Code is no prose: its short lines matter, and nobody wants it in three sentences. */
const isCode = (lines: string[]) => lines.filter((l) => /[{};]$|^(?:import|const|let|def|class|function|return|#include|<\/?\w+)\b|^\s*(?:\/\/|\*)|=>/.test(l)).length > lines.length * 0.15;

const linesOf = (text: string) => text.replace(/\r/g, '').replace(/[\t\u00a0 ]+/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean);
/** A text that was pasted, or sent as a file, to be read and asked about. A heading over it is its name. */
function named(lines: string[], whole: string, fits: boolean, most = MOST): Grabbed {
  const has = lines.length > 2 && lines[0].length <= 100 && !/[.,;:!?]$/.test(lines[0]), text = (has ? lines.slice(1) : lines).join('\n'), raw = whole.slice(0, most);
  return { title: has ? lines[0] : 'Your text', host: '', text: fits ? text : own(text), all: raw, ...(raw.length < whole.length && { cut: true }) };
}
export function textOf(whole: string, most = MOST): Grabbed {
  const flat = unwrapped(whole.slice(0, most));
  return named(linesOf(flat), whole, lettersFor(flat, AT_MOST) === flat.length, most);
}

/** A long text that lands in the question box on its own: the text, to be read and asked about, and the question that came with it when the two are too long for one message. `null`: a message like any other. `beside`: what the box holds already. */
export function pasted(whole: string, beside = ''): { page: Grabbed; q: string } | null {
  const raw = whole.slice(0, MOST);
  if (raw.trim().length < A_TEXT || isCode(linesOf(raw))) return null;
  const lines = linesOf(unwrapped(raw)), fits = lettersFor(raw, AT_MOST) === raw.length, first = lines.length > 1 && asks(lines[0]), last = lines.length > 1 && asks(lines.at(-1)!);
  if (fits && (first || last || beside.trim())) return null;
  const q = beside.trim() ? '' : last ? lines.pop()! : first ? lines.shift()!.replace(/:$/, '.') : '';
  return { page: named(lines, whole, fits), q };
}

/** The first of it, up to the end of a sentence. */
const head = (g: Grabbed) => {
  const { text } = g, most = openTo(g);
  if (text.length <= most) return text;
  const t = text.slice(0, most), at = Math.max(t.lastIndexOf('. '), t.lastIndexOf('.\n'), t.lastIndexOf('\n'));
  return t.slice(0, at > most / 2 ? at + 1 : most).trim();
};
export const isLong = (g: Grabbed) => g.text.length > openTo(g);
/** What the model is given with the first question, and reads before it is asked. */
export const opening = (g: Grabbed): Found & { page: Grabbed } => ({ text: `${g.title}\n${head(g)}`, from: [], page: g });

const ALL_OF_IT = /\b(sum(mari[sz]e|mary)?\b|sum it up|tl;?dr|gist|main (point|idea|argument)|key (points?|takeaways?)|remember from|(this|the) (page|article|text|post|story|thing)( about)?\W*$|what is (this|it) about|explain (it|this)|simpl(e|er|ify))/i;
/** The words of a question that name something. "Are you sure?" and "Tell me more" have none. */
const things = (q: string) => keywords(q).filter((w) => !/^(sure|lot|more|right|true|really|mean|else|go|on)$/i.test(w));
/** Does a question ask about the page as a whole, rather than about one thing on it? */
export const asksForAll = (q: string) => ALL_OF_IT.test(q) || !things(q).length;

/** A page is cut into passages once, and the same ones are the same objects from then on. */
const articles = new WeakMap<Grabbed, Article>();
const asArticle = (g: Grabbed): Article => { if (!articles.has(g)) articles.set(g, { title: g.title, text: g.text, ...(g.code && { code: true }) }); return articles.get(g)!; };

/** How a long page begins, up to the end of a passage, and the passages that are in there. It goes in front of every question about one thing: it has been read by then, and says what the page is about. */
const starts = new WeakMap<Grabbed, { text: string; has: Set<Passage> }>();
function start(g: Grabbed) {
  if (!starts.has(g)) {
    const has = new Set<Passage>();
    let end = 0;
    for (const p of passages(asArticle(g))) {
      const says = p.head && p.text.startsWith(`${p.head}: `) ? p.text.slice(p.head.length + 2) : p.text, at = g.text.indexOf(says, end);
      if (at < 0 || at > end + 80 || at + says.length > (g.host ? START_OF : START_OF + 500)) break;
      end = at + says.length;
      has.add(p);
    }
    starts.set(g, { text: g.text.slice(0, end), has });
  }
  return starts.get(g)!;
}

/** How much of a page is part of the talk already: nothing, how it begins, or all that opens it. */
export type Had = '' | 'start' | 'all';
/** `keep`: all of it stays in the talk. `stays`: only this much does, once another part of the page is asked about. */
type Given = Found & { page: Grabbed; keep?: boolean; stays?: string };
/** What has been looked out on a page for the question in the box: the words of it that are sure, whether they ask about one thing on it, and the passages, in the order they were read. `from`: how the question began when the first ones were picked. */
export type Typed = { typed: string; rested: boolean; one: boolean; from: string; got: Passage[] };
export const NOTHING: Typed = { typed: '', rested: true, one: false, from: '', got: [] };
/** Letters of a long page that go in front of every question about one thing on it. */
const START_OF = 1500, /** The best letters of the page for the words so far, while the question isn't finished: about what is read until the next one. */ PER_WORD = 600;
/** The best letters for the whole question. All of them are always in there, whatever its words had brought before. */
const AT_ONCE = 1100, /** Letters after which it starts over with only what the question needs now. */ ENOUGH = 4200;
/** The best of them that fit into so many letters, and the very best in any case. */
const upTo = (ps: readonly Passage[], left: number) => ps.filter((p, i) => (i === 0 || p.text.length <= left) && ((left -= p.text.length), true));
const long = (ps: readonly Passage[]) => ps.reduce((n, p) => n + p.text.length, 0);

/** The next words are here, or the typing has come to `rest`. What was picked before stays where it is and the new passages go after it, so nothing is read twice. */
export function typeOn(g: Grabbed, was: Typed, draft: string, rest: boolean, best = AT_ONCE): Typed {
  const typed = rest ? draft : sure(was.typed, draft);
  if (!draft.trim()) return was.typed || was.one ? NOTHING : was;
  if (typed === was.typed && (was.rested || !rest)) return was;
  if (!isLong(g) || asksForAll(typed)) return { ...NOTHING, typed, rested: rest };
  const before = was.from && typed.startsWith(was.from) ? was.got : [], has = start(g).has;
  const want = upTo(picked(typed, [asArticle(g)], Math.max(FOR_ONE, best)).filter((p) => !has.has(p)), rest ? best : PER_WORD), next = want.filter((p) => !before.includes(p));
  // A word that changes nothing: the question is only longer.
  if (was.rested && before.length && !next.length) return { ...was, typed };
  const inOrder = (ps: Passage[]) => ps.sort((a, b) => a.at - b.at), all = [...before, ...inOrder(next)];
  // Its words are nowhere on the page.
  if (!all.length) return { ...NOTHING, typed, rested: rest };
  return { typed, rested: rest, one: true, from: before.length ? was.from : typed, got: long(all) > ENOUGH ? inOrder(want) : all };
}

/** How much of a question is sure while it's being typed: up to its last space. That goes on from `was` and never back, since the word after it may only have grown. */
export const sure = (was: string, draft: string): string => { const whole = draft.replace(/\S+$/, ''); return whole.length > was.length || !draft.startsWith(was) && !was.startsWith(whole) ? whole : was; };
/** What goes along with the question in the box, or null when nothing more is needed. */
export function along(g: Grabbed, t: Typed, had: Had): Given | null {
  // "Why is that?" says nothing to look for: it goes on from what was given with the question before.
  if (!t.one) return had === 'all' || (had && !ALL_OF_IT.test(t.typed)) ? null : { ...opening(g), keep: true };
  const stays = `${g.title}\n${start(g).text}`;
  return { text: [had ? g.title : stays, ...t.got.map((p) => p.text)].join('\n'), from: [], page: g, ...(!had && { stays }) };
}
/** The same for a question that is there all at once. `best`: the most letters picked for it. */
export const given = (g: Grabbed, q: string, had: Had, best?: number) => along(g, typeOn(g, NOTHING, q, true, best), had);

/** How the model gets it. The question comes last, so everything before it can be read ahead. */
export const front = (found: Found & { page?: Grabbed }) => `${from(found.page)}${found.text}\n\nQuestion: `;
/** A question about a project wants one fact. Left alone the model goes on after it, and what it adds is made up: on 42 of our own questions it was right as often with half the words. */
const SHORT = ' Answer in one to three sentences', /** Somebody who wants to do something needs what to type. Asked for with every question, it made commands up. */ TYPE = ', with the exact command if the text gives one', /** Unless it is asked for more. */ MORE = /\b(list|steps?|detail(s|ed)?|explain|examples?|show|write|sentences?|words|paragraphs?|table|everything|all)\b/i;
/** And with the question behind it. */
export const sentAbout = (q: string, found: Found & { page?: Grabbed }) => front(found) + q + (found.page?.code && !MORE.test(q) ? `${SHORT}${/^how (do|can|to|would|should)\b/i.test(q) ? TYPE : ''}.` : '');
/** The floor knows the first of these as a text that is still growing, and any message of 1,200 letters as a text. What opens a pasted one is always longer than that. */
const from = (g?: Grabbed) => (g && !g.host ? 'From a text:\n\n' : 'From a web page:\n\n');
/** What can be read before that question is finished: how the page begins, as much of that as every question needs once people have talked about it, and the passages its words have brought so far. */
export function leadFor(g: Grabbed, t: Typed, had: Had, talk: boolean): { lead: string; /** There is something in it that wasn't given before, */ found: boolean; /** and that is a part picked for this question. */ part: boolean } {
  if (talk && isLong(g) && !(t.rested && t.typed) && !things(t.typed).length) return { lead: `${from(g)}${g.title}\n${had ? '' : `${start(g).text}\n`}`, found: false, part: false };
  const found = along(g, t, had);
  // More of the page may still go after what there is, so where the question begins is left out until the typing rests.
  return { lead: !found ? '' : t.one && !t.rested ? `${from(g)}${found.text}\n` : front(found), found: !!found, part: !!found && t.one };
}

/** The line of the page an answer to a question about one thing on it seems to come from. */
export function lineFor(g: Grabbed, q: string, says: string): string | null {
  // It often says that it is reading, and sometimes that it isn't in there.
  const answer = says.replace(/^\W*(?:yes|no)\b[,.]?\s*/i, '').replace(/^\W*(?:answer:|(?:from|according to|based on) the text(?: you (?:provided|gave me))?,?|the text (?:you provided )?(?:states|says|mentions) that)\s*/i, '');
  if (asksForAll(q) || /\b(?:not|n['’]t)\b[^.]{0,30}\b(?:say|state|mention|provide|contain|specify|give|in the text)\b/i.test(answer)) return null;
  const text = passages(asArticle(g)).map((p) => p.text).join('\n');
  // An answer with a command in it leans on the line that has the same one.
  if (g.code) for (const [, c] of answer.matchAll(/`+([^`\n]{4,120})`+/g)) { const want = c.replace(/^\$\s*/, '').trim().toLowerCase(), line = /\s/.test(want) && text.split('\n').find((l) => l.toLowerCase().includes(want)); if (line) return line.length <= 400 ? line : line.slice(Math.max(0, line.toLowerCase().indexOf(want) - 160)).slice(0, 400); }
  return restsOn(q, answer, { from: [], text: `${g.title}\n${text}` })?.sentence ?? sharesMost(q, answer, text);
}

export const words = (g: Grabbed) => g.text.split(/\s+/).filter(Boolean).length;
