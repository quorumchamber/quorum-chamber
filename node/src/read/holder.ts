// Who holds a post today, out of the box at the top of a Wikipedia article. The plain text of an article leaves that box out, and
// what it says further down is often years of holders before today's.

const ROLES = 'president|prime minister|minister|chancellor|king|queen|monarch|emperor|sultan|emir|pope|mayor|governor|senator|secretary|speaker|chair(?:man|woman|person)?|ceo|cfo|cto|chief|head coach|coach|manager|captain|director|commissioner|leader|head of state|ambassador|archbishop|judge|justice|champion|richest|owner';
const WHO = new RegExp(`^\\W*who(?:['’]s|\\s+is|\\s+are)\\b.*\\b(?:${ROLES})s?\\b`, 'i'), TODAY = /\b(currently|current|right now|today|at the moment|these days|latest|newest)\b/i, PAST = /\b(1\d{3}|20\d\d|first|second|third|\d+(?:st|nd|rd|th)|former|ancient|fictional|character|played)\b/i;

/** Is the question about how things stand today? "Who is the president of Poland?", and not "Who was …" or "Who is the first …". */
export const asksNow = (q: string) => !PAST.test(q) && (WHO.test(q) || TODAY.test(q));

const bare = (v: string) => v.replace(/<!--[\s\S]*?-->|<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/g, '').replace(/\{\{\s*(?:small|nowrap|nobr)\s*\|([^{}]*)\}\}/gi, '$1');
const label = (v: string) => v.replace(/\[\[(?:[^\][|]*\|)?([^\][]*)\]\]/g, '$1').replace(/'{2,}/g, '').replace(/\s+/g, ' ').trim();
/** The person a value names: where its first link goes, or else the plain text of it. A link that goes to more than the person ("Mayoralty of …") is named by its label. */
const person = (v: string) => { const to = /\[\[([^\][|]+)(?:\|([^\][]+))?/.exec(v), name = (to ? (to[2] && to[1].includes(to[2]) ? to[2] : to[1]).replace(/ \([^()]*\)$/, '') : label(v.split(/<br|\n|\{\{/)[0])).trim(); return /^\p{Lu}[^{}|=<>[\]]{2,60}$/u.test(name) ? name : null; };
const field = (box: string, names: string) => { const m = new RegExp(`\\n\\s*\\|\\s*(?:${names})\\s*=([^\\n]*(?:\\n(?!\\s*\\|\\s*[\\w-]+\\s*=|\\s*\\}\\}\\s*(?:\\n|$))[^\\n]*)*)`, 'i').exec(box); return m ? m[1].trim() : ''; };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (v: string) => { const t = /\{\{\s*start[ -]date[^|}]*\|(\d{4})\|(\d{1,2})\|(\d{1,2})/i.exec(v), said = t ? `${Number(t[3])} ${MONTHS[Number(t[2]) - 1]} ${t[1]}` : label(v); return /^[\p{L}\d ,]*\b\d{4}$/u.test(said) ? said : ''; };

/** One sentence on who holds the post the question is about, or null. `source` is the wikitext of an article's first section. */
export function holder(q: string, source: string): string | null {
  const box = bare(source).replace(/&nbsp;/g, ' ');
  const post = /\b(CEO|chief executive|CFO|CTO|chair(?:man|woman|person)?)\b/i.exec(q)?.[1], coach = /\b(head coach|coach|manager)\b/i.exec(q)?.[1];
  if (post) {
    const is = /ceo|chief ex/i.test(post) ? /\bCEO\b(?! of)|chief executive/i : /^cfo$/i.test(post) ? /\bCFO\b|chief financial/i : /^cto$/i.test(post) ? /\bCTO\b|chief technology/i : /\bchair/i;
    const name = /^c..$/i.test(post) ? post.toUpperCase() : post.toLowerCase(), both: string[] = [];
    for (const part of label(field(box, 'key[_ ]people').replace(/\s*<br[^>]*>\s*(?=\()/gi, ' ').replace(/\n/g, ' ¶ ').replace(/\{\{\s*(?:unbulleted list|ubl|plainlist|flatlist)/gi, ' ')).split(/[|¶*]|<br[^>]*>|\{\{|\}\}/)) {
      const m = /^\s*(\p{Lu}[^()]{2,60}?)\s*\(([^()]*(?:\([^()]*\))?[^()]*)\)/u.exec(part);
      if (!m || !is.test(m[2])) continue;
      if (!/\bco-/i.test(m[2])) return `The ${name} is ${m[1]}.`;
      both.push(m[1]);
    }
    return both.length > 1 ? `The co-${name}s are ${both.slice(0, -1).join(', ')} and ${both.at(-1)}.` : null;
  }
  if (coach) { const who = person(field(box, 'head[_ ]?coach|coach|manager')); return who && `The ${coach.toLowerCase()} is ${who}.`; }
  const who = person(field(box, 'incumbent')), since = day(field(box, 'incumbent[_ ]?since'));
  return who && `The incumbent is ${who}${since ? `, since ${since}` : ''}.`;
}
/** Is this one of ours, put together from an article's box? The article itself doesn't have it in these words. */
export const fromBox = (sentence: string) => /^The (?:incumbent|CEO|CFO|CTO|[a-z ]{5,18}|co-[\p{L} ]{4,18}) (?:is|are) \p{Lu}[^.;]{2,60}(?:, since [\p{L}\d ,]+)?\.$/u.test(sentence.trim());
/** Does a sentence say who holds a post today, in the words above or an article's own? */
const SAYS = /^The [\p{L} -]{3,20} (?:is|are) \p{Lu}|\b(?:[Cc]urrent|[Ii]ncumbent)\b[^.;]{0,90}?(?:\bis\b|,)\s+(?:\p{Lu}[\p{L}’'-]+\s+)+|\p{Lu}[\p{L}’'-]+,? is\b[^.;]{0,60}?\b(?:[Cc]urrent|[Ii]ncumbent)\b|\bhas been\b[^.;]{0,90}?\bsince\b|^(?:He|She|\p{Lu}[\p{L}.’'-]+(?: \p{Lu}[\p{L}.’'-]+)+)\b[^.;]{0,60}?\bis the (?:[a-z ]+ and )?(?:CEO|chief executive|head coach|coach|manager|mayor|governor|chair(?:man|woman)?)\b[^.;]{0,20} of\b/u;
export const saysNow = (sentence: string) => SAYS.test(sentence);
/** What a title says beyond the question, leaving out what only marks a club or a company. */
export const SHORT = new Set(['fc', 'cf', 'afc', 'sc', 'ac', 'inc', 'ltd', 'plc', 'corp', 'company', 'club', 'f', 'c', 'n', 'v', 's', 'a']);

const OTHER = /\b(Vice|Deputy|Acting|Shadow|Women|Spouse|Youth|Academy|Under-\d+)\b/i;
/** Is an article about somebody next to the one asked for: a deputy, a spouse, the second team? */
export const beside = (q: string, title: string) => { const o = OTHER.exec(title); return !!o && !q.toLowerCase().includes(o[1].toLowerCase()); };
/** The articles to look for a box in, out of the titles a search gave. A list or a season of a club leads to the club; a deputy's article only counts when the question is about the deputy. */
export function boxes(q: string, titles: readonly string[]): string[] {
  const of = titles.map((t) => /^List of (?:leaders|chief executives|CEOs|chairmen)[^,]*? (?:of|at) (?:the )?(\p{Lu}.+)$/u.exec(t)?.[1] ?? /^List of (.+?) (?:managers|(?:head )?coaches)$/.exec(t)?.[1] ?? /^\d{4}(?:[–-]\d{2,4})? (.+?) season$/.exec(t)?.[1] ?? t);
  return [...new Set(of)].filter((t) => !/^(\d{4}\b|List of\b)/.test(t) && !beside(q, t)).slice(0, 6);
}
