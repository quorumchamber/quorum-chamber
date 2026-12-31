// An answer drawn for a terminal, so anybody with curl can watch the seats work:
//   curl -N https://quorumchamber.com/ask/why+is+the+sky+blue
// One character is two seats, one above the other: sixteen layers of 64 experts take eight lines.
import type { ServerResponse } from 'node:http';
import type { Out } from '../http.ts';

/** From expert 0 to the last, in the 256 colors every terminal has: what is being called now, and what was called a word ago. */
const NOW = [135, 99, 63, 69, 75, 39, 45, 44, 43, 42], AGO = [54, 54, 61, 61, 25, 25, 31, 30, 30, 29], REST = 235, WHITE = 231;
const MARGIN = '  ', TEXT = 64;
/** Lines of the answer kept on screen while it grows. The map above them is redrawn in place, and that only works while it is still in view. */
const LINES = 8;
export const MOST_WORDS = 160;

const wide = (c: number) => (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd);
export const width = (s: string) => [...s].reduce((n, ch) => n + (wide(ch.codePointAt(0)!) ? 2 : 1), 0);

/** Words from strangers and from a model go to somebody's terminal: nothing in them may move the cursor, or turn the line around. */
export const plain = (s: string) => s.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

export function wrap(s: string, most = TEXT): string[] {
  const lines: string[] = [];
  for (const part of s.replace(/^\s+/, '').replace(/\n{2,}/g, '\n').split('\n')) {
    let line = '';
    for (const word of part.split(/(?<= )/)) {
      if (line && width(line) + width(word.trimEnd()) > most) { lines.push(line.trimEnd()); line = ''; }
      for (const ch of word) {
        if (width(line) + width(ch) > most && ch !== ' ') { lines.push(line); line = ''; }
        line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Rows under their names, in columns as wide as what is in them. A cell that `loose` names has a star, and the stars are explained once. */
export function grid(names: readonly string[], rows: readonly (readonly string[])[], loose: (row: number, column: number) => boolean = () => false): string {
  const cells = rows.map((r, i) => names.map((_, j) => plain((r[j] ?? '').replace(/\s+/g, ' ').trim()) + (r[j]?.trim() && loose(i, j) ? ' *' : ''))), head = names.map((n) => plain(n.replace(/\s+/g, ' ')));
  const wides = head.map((h, j) => Math.max(width(h), ...cells.map((r) => width(r[j])))), line = (r: readonly string[]) => MARGIN + r.map((c, j) => c + ' '.repeat(wides[j] - width(c))).join('  ').trimEnd();
  return ['', line(head), line(wides.map((w) => '─'.repeat(w))), ...cells.map(line), ...(cells.flat().some((c) => c.endsWith(' *')) ? ['', `${MARGIN}* not in your text word for word, so look it over`] : []), '', ''].join('\n');
}

/** `lit` says how a seat looks: 2 now, 1 a word ago, 0 at rest, and 3 for white. */
export function map(layers: number, experts: number, lit: (seat: number) => number): string[] {
  const color = (layer: number, e: number) => {
    if (layer >= layers) return 0;
    const v = lit(layer * experts + e), k = Math.floor((e / experts) * NOW.length);
    return v === 3 ? WHITE : v === 2 ? NOW[k] : v === 1 ? AGO[k] : REST;
  };
  const out: string[] = [];
  for (let l = 0; l < layers; l += 2) {
    let row = MARGIN, was = '';
    for (let e = 0; e < experts; e++) {
      const top = color(l, e), low = color(l + 1, e), paint = `\x1b[38;5;${top}${low ? `;48;5;${low}` : ''}m`;
      if (paint !== was) row += was = paint;
      row += '▀';
    }
    out.push(`${row}\x1b[0m`);
  }
  return out;
}

const dim = (s: string) => `\x1b[38;5;245m${s}\x1b[0m`;
const n = (v: number) => v.toLocaleString('en-US');

/** `ours`: asked with our own command, which has other ways to go on than an address. */
export function termOut(res: ServerResponse, c: { name: string; layers: number; experts: number; topK: number }, ours = false, closing?: (done: any) => string[]): Out {
  const seats = c.layers * c.experts, calls = new Uint32Array(seats);
  let said = '', now = new Set<number>(), ago = new Set<number>(), row = -1, waited = false, words = 0; // the model's own stop is not a word
  const write = (s: string) => { if (!res.writableEnded && !res.destroyed) res.write(s); };
  /** The map and the answer under it, over what was drawn before. The cursor hides on the way and ends up after the last word. */
  const draw = (lit: (seat: number) => number, all = false) => {
    const lines = wrap(said), shown = all ? lines : lines.slice(-LINES), high = Math.ceil(c.layers / 2);
    const back = row < 0 ? '' : `\x1b[${row + high + 1}A\r`;
    write('\x1b[?25l' + back + map(c.layers, c.experts, lit).join('\n') + `\n\x1b[K\n` + shown.map((l) => `${MARGIN}${l}\x1b[K`).join('\n') + (all ? '\x1b[J' : '') + '\x1b[?25h');
    row = shown.length - 1;
  };
  return {
    event(name, data) {
      const d = data as any;
      if (name === 'queue' && d.position > 0) { waited = true; write(`\r${MARGIN}${dim(d.position === 1 ? 'You are next' : `${d.position - 1} in line before you`)}\x1b[K`); }
      if (name === 'start') {
        write(`${waited ? '\r\x1b[K' : ''}\n${MARGIN}${dim(`${c.name}, ${n(seats)} experts. Lit: called for this word`)}\n\n`);
        draw(() => 0);
      }
      if (name === 'prefill') draw((s) => (d.heat[s] ? 1 : 0));
      if (name === 'token') {
        ago = now;
        now = new Set((d.e as number[][]).flatMap((experts, l) => experts.map((e) => l * c.experts + e)));
        now.forEach((s) => calls[s]++);
        said += plain(d.text);
        words++;
        draw((s) => (now.has(s) ? 2 : ago.has(s) ? 1 : 0));
      }
      if (name === 'error') write(`\n\n${MARGIN}${plain(String(d.message))}\n`);
      if (name === 'done') {
        const used = calls.reduce((k, v) => k + (v ? 1 : 0), 0), most = Math.max(...calls);
        draw((s) => (calls[s] > most / 4 ? 2 : calls[s] ? 1 : 0), true);
        if (!words) return write(`${MARGIN}${dim(`It read that and chose to say nothing. Ask it something else${ours ? '' : ' after /ask/'}`)}\n\n`);
        write(`\n\n${[
          `${n(words)} tokens, ${n(calls.reduce((a, b) => a + b, 0))} calls to the ${n(used)} seats lit above, ${d.tokPerSec.toFixed(1)} tokens a second`,
          ...(closing ? closing(d) : [
            `${n(d.checked)} answers worked out again by our server, ${d.checked === d.identical ? 'every one' : n(d.identical)} the same`,
            ...(ours ? [] : ['Ask it something else after /ask/, or hold a seat: quorumchamber.com/seat']),
          ]),
        ].map((l) => MARGIN + dim(l)).join('\n')}\n\n`);
      }
    },
    end: () => void res.end(),
  };
}

/** What comes after /ask/, as a person would have typed it. */
export function questionIn(path: string, query: URLSearchParams): string {
  let q = path.replace(/^\/ask\/?/, '').replace(/\+/g, ' ');
  try { q = decodeURIComponent(q); } catch { /* a stray percent sign is just that */ }
  return plain(q || query.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 400);
}

/** Works in bash and zsh: the words behind it end up in the address with a plus between them. */
export const MANUAL_HOW = 'how() { local IFS=+; man $1 | col -bx | curl -sT - "https://quorumchamber.com/ask/$*"; }';

export const HOW = `
${MARGIN}Ask the live chamber from your terminal, a plus for every space:

${MARGIN}curl -N https://quorumchamber.com/ask/why+is+the+sky+blue

${MARGIN}Or send a file, a web page or what you copied, and ask about that:

${MARGIN}curl -T report.txt https://quorumchamber.com/ask/who+signed+it
${MARGIN}curl -s https://example.com | curl -T - https://quorumchamber.com/ask/

${MARGIN}Or your own manuals. Paste the first line once, then ask:

${MARGIN}${MANUAL_HOW}
${MARGIN}how tar extract into another folder

`;
