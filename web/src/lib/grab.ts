// A button for the bookmarks bar: on any web page it takes the words that are on it to the live chamber, to ask about. Nothing is
// installed, and nothing is read before the press. The words travel in the new window's name, which only that window can see, so
// they are in no address, no history and no log.
import { cut, keywords, passages, restsOn, type Found } from './lookup.ts';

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
  const one = cut(q, [{ title: g.title, text: g.text }], FOR_ONE);
  return one ? { ...one, page: g } : had ? null : first;
}

/** How the model gets it. The question comes last, so everything before it can be read ahead. */
export const front = (found: Found) => `From a web page:\n\n${found.text}\n\nQuestion: `;

/** The line of the page an answer to a question about one thing on it seems to come from. */
export const lineFor = (g: Grabbed, q: string, answer: string): string | null =>
  asksForAll(q) ? null : restsOn(q, answer, { from: [], text: `${g.title}\n${passages({ title: g.title, text: g.text }).map((p) => p.text).join('\n')}` })?.sentence ?? null;

export const words = (g: Grabbed) => g.text.split(/\s+/).filter(Boolean).length;
