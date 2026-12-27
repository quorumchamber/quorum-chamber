// What somebody sees while their computer sits in the demo: the model's seats with theirs lit, the book, and the words
// their machine worked on in color. Drawn over itself in place, so it stays one screen.
import { map, plain, width } from '../real/term.ts';
import type { Heard, Tally } from './guest.ts';

const M = '  ', HUES = [135, 99, 63, 69, 75, 39, 45, 44, 43, 42];
const n = (v: number) => v.toLocaleString('en-US');
const dim = (s: string) => `\x1b[38;5;245m${s}\x1b[0m`, bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
type Shape = { layers: number; experts: number };
type Out = { write(s: string): unknown; columns?: number; rows?: number };

/** `402`, `402 and 17`, or `402 and 7 more`. */
export const seatsNamed = (seats: number[]): string => (seats.length === 1 ? `seat ${n(seats[0])}` : seats.length === 2 ? `seats ${n(seats[0])} and ${n(seats[1])}` : `seat ${n(seats[0])} and ${seats.length - 1} more`);
export const time = (ms: number): string => { const s = Math.max(1, Math.round(ms / 1000)); return s < 90 ? `${s} second${s === 1 ? '' : 's'}` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`; };

/** What the bare command says first, in lines that end between words however narrow the window is. */
export function opening(says: string, keys: readonly (readonly [string, string])[], cols = 80): string {
  const most = Math.max(24, Math.min(cols, 104) - 2 * M.length), KEY = 8;
  const fold = (text: string, room: number) => text.split(' ').reduce<string[]>((rows, w) => {
    const last = rows.length - 1;
    if (last >= 0 && rows[last].length + 1 + w.length <= room) rows[last] += ` ${w}`; else rows.push(w);
    return rows;
  }, []);
  return ['', ...fold(says, most).map((l) => M + l), '', ...keys.flatMap(([key, text]) => fold(text, most - KEY).map((l, k) => M + (k ? '' : key).padEnd(KEY) + l)), ''].join('\n');
}

/** Words on lines, each with the hue of the seat it called. A word is one color even when it came in pieces. */
export function lines(heard: readonly Heard[], most: number, hue: (seat: number) => number): string[] {
  const out: string[] = [];
  let row = '', long = 0, word = '', seat: number | null = null;
  const put = () => {
    if (!word) return;
    const w = width(word), text = seat === null ? dim(word) : `\x1b[1;38;5;${hue(seat)}m${word}\x1b[0m`;
    if (long && long + 1 + w > most) { out.push(row); row = ''; long = 0; }
    row += (long ? ' ' : '') + text;
    long += (long ? 1 : 0) + w;
    word = ''; seat = null;
  };
  for (const h of heard) {
    for (const [part] of plain(h.text).matchAll(/\n+|[^\S\n]+|\S+/g)) {
      if (/\S/.test(part)) { word += part; seat ??= h.seat; continue; }
      put();
      if (part.length > 1 && part.startsWith('\n') && long) { out.push(row, ''); row = ''; long = 0; }
    }
  }
  put();
  if (long) out.push(row);
  return out;
}

export class GuestScreen {
  private seats: number[] = [];
  private title = '';
  private heard: Heard[] = [];
  private next: Heard[] = [];
  private flash = new Set<number>();
  private state = 'Finding a seat.';
  private tally: Tally = { answered: 0, same: 0, now: 0 };
  private drawn = 0;
  /** From Enter to the first answer that was right, in milliseconds. */
  first = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly out: Out, private readonly c: Shape, private readonly paceMs = 230) {}

  start() { this.out.write('\n\x1b[?25l'); this.timer = setInterval(() => this.tick(), this.paceMs); this.draw(); }
  sat(seats: number[], title: string) { this.seats = seats; this.title = title; this.draw(); }
  says(line: string) { this.state = line; this.draw(); }
  words(w: Heard[], t: Tally) { this.next.push(...w); this.tally = { ...t }; this.state = ''; }

  /** A few words at a time, at the speed somebody reads. Far behind, it catches up. */
  private tick() {
    this.flash.clear();
    for (let k = this.next.length > 24 ? this.next.length - 16 : this.next.length > 9 ? 2 : 1; k > 0 && this.next.length; k--) {
      const h = this.next.shift()!;
      this.heard.push(h);
      if (h.seat !== null) this.flash.add(h.seat);
    }
    if (this.heard.length > 600) this.heard.splice(0, 200);
    this.draw();
  }

  /** The screen as lines, none of them wider than the terminal. */
  view(): string[] {
    const { c, seats, tally: t } = this, wide = Math.max(24, (this.out.columns ?? 80) - 4), room = Math.max(3, Math.min(9, (this.out.rows ?? 30) - c.layers / 2 - 9)), own = new Set(seats), text = Math.min(wide, 66);
    const hue = (seat: number) => HUES[Math.floor(((seat % c.experts) / c.experts) * HUES.length)];
    const book = lines(this.heard, text, hue).slice(-room), cut = (s: string) => (width(s) > wide ? `${[...s].slice(0, wide - 1).join('')}…` : s);
    const all = c.layers * c.experts, head = seats.length ? `${seatsNamed(seats).replace(/^s/, 'S')} of ${n(all)}` : 'Quorum';
    return [
      M + bold(cut(head)), M + dim(cut(seats.length ? `inside a live AI, reading ${this.title}` : 'a live AI with room for your computer')), '',
      ...(wide >= c.experts ? [...map(c.layers, c.experts, (s) => (own.has(s) ? (this.flash.has(s) ? 3 : 2) : 0)), ''] : []),
      ...Array.from({ length: room }, (_, i) => M + (book[i] ?? '')), '',
      M + (this.state ? cut(this.state) : cut(`${n(t.answered)} ${t.answered === 1 ? 'call' : 'calls'} answered, ${t.same === t.answered ? 'every one' : n(t.same)} the same to the byte`).replace(/^\S+/, bold)),
      M + dim(cut(`${t.now > 1 ? `${n(t.now)} people have a seat right now. ` : ''}${this.first ? `First right answer ${(this.first / 1000).toFixed(1)} s after Enter. ` : ''}Ctrl+C to get up.`)),
    ];
  }

  private draw() {
    const v = this.view();
    this.out.write(`${this.drawn ? `\x1b[${this.drawn}A\r` : ''}${v.map((l) => `${l}\x1b[K`).join('\n')}\n`);
    this.drawn = v.length;
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.out.write('\x1b[?25h'); }
}
