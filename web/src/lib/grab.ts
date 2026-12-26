// A button for the bookmarks bar: on any web page it takes the words that are on it to the live chamber, to ask about. Nothing is
// installed, and nothing is read before the press. The words travel in the new window's name, which only that window can see, so
// they are in no address, no history and no log.
import { cut, keywords, passages, picked, restsOn, type Article, type Found, type Passage } from './lookup.ts';

/** What was on a page: its name, the site it is on, and its words. `part`: only what was marked with the pointer. */
export type Grabbed = { title: string; host: string; text: string; /** All of its words, short lines and tables too, for a page short enough to be read whole. */ all: string; part?: boolean };

const MARK = 'quorum:', /** Letters taken at most: about forty pages. */ MOST = 120_000;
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
function own(text: string) {
  const from = [...text.matchAll(CITED)].map((m) => m.index).filter((at) => at > text.length * 0.3)[0];
  if (from === undefined) return text;
  // What comes after the list, an appendix for one, is the paper's own again.
  const list = text.slice(from), end = /\n[ \t]*(?:appendix|appendices|supplementa)[^\n]{0,90}\n/i.exec(list.slice(200));
  return text.slice(0, from) + (end ? list.slice(200 + end.index) : '');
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

/** The first of it, up to the end of a sentence. */
const head = (text: string) => {
  if (text.length <= HEAD) return text;
  const t = text.slice(0, HEAD), at = Math.max(t.lastIndexOf('. '), t.lastIndexOf('.\n'), t.lastIndexOf('\n'));
  return t.slice(0, at > HEAD / 2 ? at + 1 : HEAD).trim();
};
export const isLong = (g: Grabbed) => g.text.length > HEAD;
/** What the model is given with the first question, and reads before it is asked. */
export const opening = (g: Grabbed): Found & { page: Grabbed } => ({ text: `${g.title}\n${head(g.text)}`, from: [], page: g });

const ALL_OF_IT = /\b(sum(mari[sz]e|mary)?\b|sum it up|tl;?dr|gist|main (point|idea|argument)|key (points?|takeaways?)|remember from|(this|the) (page|article|text|post|story|thing)( about)?\W*$|what is (this|it) about|explain (it|this)|simpl(e|er|ify))/i;
/** Does a question ask about the page as a whole, rather than about one thing on it? */
export const asksForAll = (q: string) => ALL_OF_IT.test(q) || !keywords(q).length;

/** What goes along with a question. `had`: the opening has been given already, so it is part of the talk. Null when nothing more is needed. */
export function given(g: Grabbed, q: string, had: boolean): (Found & { page: Grabbed; keep?: boolean }) | null {
  const first = { ...opening(g), keep: true };
  if (!isLong(g) || asksForAll(q)) return had ? null : first;
  const one = cut(q, [asArticle(g)], FOR_ONE);
  return one ? { ...one, page: g } : had ? null : first;
}

/** How the model gets it. The question comes last, so everything before it can be read ahead. */
export const front = (found: Found) => `${START}${found.text}\n\nQuestion: `;
const START = 'From a web page:\n\n';

/** What has been looked out on a page for the question in the box: the words of it that are sure, and the passages, in the order they were read. `from`: how the question began when the first ones were picked. */
export type Typed = { typed: string; rested: boolean; from: string; got: Passage[] };
export const NOTHING: Typed = { typed: '', rested: true, from: '', got: [] };
/** Letters looked out at every word, while the question isn't finished: about what is read until the next one. */
const PER_WORD = 1000, /** Letters added for the whole question, after what its words had brought. */ AT_REST = 700, /** Letters after which it starts over with only what the question needs now. */ ENOUGH = 5600;
/** A page is cut into passages once, and the same ones are the same objects from then on. */
const articles = new WeakMap<Grabbed, Article>();
const asArticle = (g: Grabbed): Article => { if (!articles.has(g)) articles.set(g, { title: g.title, text: g.text }); return articles.get(g)!; };
/** The best of them that fit into so many letters, and the very best in any case. */
const upTo = (ps: readonly Passage[], left: number) => ps.filter((p, i) => (i === 0 || p.text.length <= left) && ((left -= p.text.length), true));
const long = (ps: readonly Passage[]) => ps.reduce((n, p) => n + p.text.length, 0);

/** The next words are here, or the typing has come to `rest`. What was picked before stays where it is and the new passages go after it, so nothing is read twice. */
export function typeOn(g: Grabbed, was: Typed, draft: string, rest: boolean): Typed {
  const typed = rest ? draft : sure(was.typed, draft);
  if (!draft.trim()) return was.typed || was.got.length ? NOTHING : was;
  if (typed === was.typed && (was.rested || !rest)) return was;
  if (!isLong(g) || asksForAll(typed)) return { typed, rested: rest, from: '', got: [] };
  const before = was.from && typed.startsWith(was.from) ? was.got : [];
  let want = picked(typed, [asArticle(g)], FOR_ONE);
  // A word that changes nothing: the question is only longer.
  if (was.rested && before.length && want.every((p) => before.includes(p))) return { ...was, typed };
  if (!rest) want = upTo(want, PER_WORD);
  const next = want.filter((p) => !before.includes(p)), fresh = (before.length ? upTo(next, AT_REST) : next).sort((a, b) => a.at - b.at), all = [...before, ...fresh];
  const got = long(all) > ENOUGH ? [...want].sort((a, b) => a.at - b.at) : all;
  return { typed, rested: rest, from: before.length ? was.from : typed, got };
}
const laid = (g: Grabbed, got: readonly Passage[]) => ({ text: `${g.title}\n${got.map((p) => p.text).join('\n')}`, from: [], page: g });

/** How much of a question is sure while it's being typed: up to its last space. That goes on from `was` and never back, since the word after it may only have grown. */
export const sure = (was: string, draft: string): string => { const whole = draft.replace(/\S+$/, ''); return whole.length > was.length || !draft.startsWith(was) && !was.startsWith(whole) ? whole : was; };
/** What goes along with the question in the box, or null when nothing more is needed. */
export const along = (g: Grabbed, t: Typed, had: boolean): ReturnType<typeof given> => (t.got.length ? laid(g, t.got) : given(g, t.typed, had));
/** What can be read before that question is finished. Before it has words that say something, that is how the page begins, or once people have talked about it only what was said. */
export function leadFor(g: Grabbed, t: Typed, had: boolean, talk: boolean): { lead: string; /** There is something of the page in it, */ found: boolean; /** and that is a part picked for this question. */ part: boolean } {
  const found = talk && !keywords(t.typed).length ? null : along(g, t, had);
  // More of the page may still go after what there is, so where the question begins is left out until the typing rests.
  return { lead: !found ? START : t.got.length && !t.rested ? `${START}${found.text}\n` : front(found), found: !!found, part: !!found && !found.keep };
}

/** The line of the page an answer to a question about one thing on it seems to come from. */
export const lineFor = (g: Grabbed, q: string, answer: string): string | null =>
  asksForAll(q) ? null : restsOn(q, answer, { from: [], text: `${g.title}\n${passages(asArticle(g)).map((p) => p.text).join('\n')}` })?.sentence ?? null;

export const words = (g: Grabbed) => g.text.split(/\s+/).filter(Boolean).length;
