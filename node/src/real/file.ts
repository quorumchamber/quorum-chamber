// A file, a web page or whatever somebody copied, sent from a terminal to be asked about:
//   curl -T report.txt https://quorumchamber.com/ask/who+signed+it
//   curl -s https://example.com | curl -T - https://quorumchamber.com/ask/
// The words that matter for the question are looked out for the way the live page does it (read/grab.ts).
import type { IncomingMessage } from 'node:http';
import { asksForAll, clean, front, given, isLong, lineFor, own, textOf, words, type Grabbed } from '../read/grab.ts';
import { plain, wrap } from './term.ts';

export const FILE_HOW = 'curl -T report.txt https://quorumchamber.com/ask/who+signed+it';
/** Bytes kept of what is sent, and bytes listened to before the line is cut. */
const KEPT = 2 * 1024 * 1024, HEARD = 16 * 1024 * 1024;
/** Letters looked through: a novel. */
const MOST = 600_000;
/** Letters picked out of a long one for a question. The page takes half as many, because it has read the beginning by then. Of 33 questions about two novels the passage with the answer was among 1,100 letters for 14, among 2,400 for 18, and among 4,800 for 19. */
const BEST = 2_400;

/** How a big file begins. The rest of it is let through and forgotten, so whoever sent it still gets an answer. */
export function beginning(req: IncomingMessage, kept = KEPT, heard = HEARD): Promise<{ body: Buffer; more: boolean }> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = [];
    let n = 0;
    req.on('data', (b: Buffer) => {
      if (n < kept) parts.push(b.subarray(0, kept - n));
      n += b.length;
      if (n > heard) { req.destroy(); fail(new Error('too large')); }
    });
    req.on('end', () => done({ body: Buffer.concat(parts), more: n > kept }));
    req.on('error', fail);
    req.on('close', () => fail(new Error('gone')));
  });
}

/** What comes after /ask/ when something is sent there: a question, or only the name `curl -T` puts behind an address that ends in a slash. */
export const isName = (path: string) => /\/[^/+]+\.(?:txt|text|md|markdown|html?|csv|tsv|log|pdf|docx?|rtf|odt|tex|eml|srt|vtt|json|rst|org|pages)$/i.test(path);

const QUIET = new Set(['script', 'style', 'head', 'noscript', 'template', 'svg', 'nav', 'footer', 'aside', 'button', 'select', 'iframe', 'math']);
/** Tags that begin a line of their own. The others are part of one. */
const LINES = /^(?:address|article|blockquote|br|dd|details|div|dl|dt|figcaption|figure|h[1-6]|header|hr|legend|li|main|ol|p|pre|section|summary|table|tr|ul)$/;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', middot: '·', euro: '€', pound: '£', copy: '©', deg: '°', times: '×', eacute: 'é', egrave: 'è', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß', ccedil: 'ç', ntilde: 'ñ' };
const letters = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, d, x, name) => {
  if (name) return NAMED[name] ?? all;
  const c = d ? Number(d) : parseInt(x, 16);
  return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : '';
});
/** The words of a page's source, one line for each block of it, without the lines that are only links to somewhere else. It goes through the source once, and gives up at a tag that never ends. */
function inTags(html: string): string {
  const low = html.replace(/[A-Z]+/g, (s) => s.toLowerCase()), out: string[] = [];
  for (let i = 0; i < html.length;) {
    const at = html.indexOf('<', i);
    out.push(html.slice(i, at < 0 ? undefined : at).replace(/\s+/g, ' '));
    if (at < 0) break;
    if (low.startsWith('<!--', at)) { const end = html.indexOf('-->', at); if (end < 0) break; i = end + 3; continue; }
    const name = /^<(\/?)([a-z][a-z\d]*)/.exec(low.slice(at, at + 16));
    if (!name && !/[!?/]/.test(low[at + 1] ?? '')) { out.push('<'); i = at + 1; continue; }
    const end = html.indexOf('>', at);
    if (end < 0) break;
    if (name && !name[1] && QUIET.has(name[2])) { const close = low.indexOf(`</${name[2]}`, end); if (close < 0) break; i = close; continue; }
    if (name && /^t[dh]$/.test(name[2])) out.push(' ');
    else if (name?.[2] === 'a') out.push(name[1] ? '\x02' : '\x01');
    else if (name && LINES.test(name[2])) out.push('\n');
    i = end + 1;
  }
  return letters(out.join('')).split('\n').map((l) => {
    const said = l.replace(/[\x01\x02]/g, '').replace(/\s+/g, ' ').trim(), linked = l.split('\x01').slice(1).reduce((k, part) => k + part.split('\x02')[0].trim().length, 0);
    return linked > said.length * 0.8 ? '' : said;
  }).filter(Boolean).join('\n');
}
/** The longest main part of a page, or all of it when it has none. */
function fromPage(html: string): Grabbed {
  const low = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  const between = (tag: string) => { const a = low.indexOf(`<${tag}`), b = low.lastIndexOf(`</${tag}`); return a >= 0 && b > a ? inTags(html.slice(a, b)) : ''; };
  const main = ['article', 'main'].map(between).find((t) => t.length > 600) ?? inTags(html);
  const a = low.indexOf('<title'), from = low.indexOf('>', a), title = a < 0 || from < 0 ? '' : letters(html.slice(from + 1, from + 400).split('<')[0]).replace(/\s+/g, ' ').trim().slice(0, 160);
  return { ...textOf(clean(own(main)) || main, MOST), ...(title && { title }) };
}

/** A book from Project Gutenberg without the terms in front of it and behind it. */
const book = (t: string) => { const a = /\*\*\* ?START OF TH[^\n]*\*\*\*/.exec(t.slice(0, 20_000)), b = t.lastIndexOf('*** END OF TH'); return a ? t.slice(a.index + a[0].length, b > a.index ? b : undefined) : t; };

/** What was sent, as a text to be asked about, or why it can't be. */
export function fileOf(body: Buffer, more = false): Grabbed | string {
  const starts = body.subarray(0, 8).toString('latin1');
  if (starts.startsWith('%PDF')) return 'That is a PDF. Send the words that are in it:\n\npdftotext report.pdf - | curl -T - https://quorumchamber.com/ask/who+signed+it';
  if (/^(?:PK\x03\x04|\{\\rtf|\xd0\xcf\x11\xe0)/.test(starts)) return 'That is a document with more than words in it. On a Mac this sends its words:\n\ntextutil -convert txt -stdout report.docx | curl -T - https://quorumchamber.com/ask/who+signed+it';
  const wide = starts.startsWith('\xff\xfe') ? 'utf-16le' : starts.startsWith('\xfe\xff') ? 'utf-16be' : null;
  let text = new TextDecoder(wide ?? 'utf-8').decode(body);
  // An old file from Windows: its accents and curly quotes are one byte each.
  const lost = text.split('\ufffd').length - 1;
  if (!wide && lost > 1 && lost < text.length / 5) text = new TextDecoder('windows-1252').decode(body);
  if (text.slice(0, 4000).includes('\0') || lost >= text.length / 5) return text.trim() ? 'That is not a text. It takes words: a .txt, a web page, or what a program prints.' : `Send a text along: ${FILE_HOW}`;
  if (!/\p{L}/u.test(text)) return `Send a text along: ${FILE_HOW}`;
  const page = /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^>]*-->\s*)?<(?:!doctype html|html|head|body)\b/i.test(text.slice(0, 2000)) ? fromPage(text) : textOf(book(text), MOST);
  if (!/\p{L}/u.test(page.text)) return 'There are no words in that page. Some pages only get theirs once a browser has opened them.';
  return more ? { ...page, cut: true } : page;
}

/** What the model is asked, for a question about a file. No question asks what is in it, and a note of a few lines has no three sentences in it. */
export const askedOf = (page: Grabbed, q: string) => { const ask = q || `Sum it up in ${words(page) < 80 ? 'one sentence' : 'three sentences'}.`, found = given(page, ask, '', BEST)!; return { ask, content: front(found) + ask, read: found.text.split(/\s+/).length }; };

const n = (v: number) => v.toLocaleString('en-US');
/** The answer under itself: the line it seems to come from, how much of the file it saw, and who wrote it. */
export function answered(page: Grabbed, ask: string, read: number, answer: string, ms: number): string {
  const all = words(page), line = lineFor(page, ask, answer), whole = !isLong(page), took = `${(ms / 1000).toFixed(1)} s`;
  const saw = whole ? `Read all ${n(all)} words. ${took}` : asksForAll(ask) ? `Read how it begins, ${n(read)} of ${n(all)} words. ${took}. Ask about one thing in it, and all of it is looked through.` : `Looked through ${n(all)} words and read the ${n(read)} that matter. ${took}`;
  return ['', ...wrap(plain(answer.trim().replace(/^answer:\s+/i, '')), 76), '', ...(line ? [...wrap(`Closest line: “${plain(line).replace(/\s+/g, ' ').replace(/^["“”]+|["“”]+$/g, '').slice(0, 400)}”`, 76), ''] : []), ...wrap(saw, 76), ...(page.cut ? [`It goes on after that: only its first ${n(MOST)} letters were taken.`] : []), 'A small open model wrote the answer, so check what matters.', ''].map((l) => (l ? `  ${l}` : l)).join('\n') + '\n';
}
