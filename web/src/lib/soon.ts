// The answer is begun while its question is still in the box, and kept here until Ask is pressed. What it says is what it
// would have said: the same words from the same dice. If the question changes, the answer is thrown away.
import type { ChatBody, Handlers } from './floor.ts';

export type Asked = { messages: NonNullable<ChatBody['messages']>; maxTokens: number; temperature?: number; seed: string };
type Open = (body: ChatBody & { soon?: string }, on: Handlers, signal: AbortSignal) => Promise<void>;
type Kept = { key: string; asked: Asked; said: [keyof Handlers, never][]; to: Handlers | null; words: number; /** Its words when Ask was pressed, if that was on another page. */ pressed?: number; ac: AbortController; over: Promise<void>; lost: Error | null; /** Whether the floor has said anything yet, and whether it is to be told of Ask as soon as it does. */ heard: boolean; tell: boolean; timer?: ReturnType<typeof setTimeout> };

/** A question is taken for finished this long after the last key, and sooner when it ends like one. */
export const pauseAfter = (q: string): number => (/[?!.？。]["')\]]?\s*$/.test(q) ? 120 : 380);
/** Two words at least, and short enough to be read in a moment. */
export const worthBeginning = (q: string): boolean => { const t = q.trim(); return t.length >= 6 && t.length < 300 && /\s\S/.test(t); };
/** Nobody asked for it in this long: it's given up. */
const KEEP_MS = 10_000;
const EVENTS = ['queue', 'start', 'prefill', 'token', 'voucher', 'done', 'error'] as const;
const keyOf = (a: Omit<Asked, 'seed'>) => JSON.stringify([a.messages, a.maxTokens, a.temperature]);

export class Soon {
  private kept: Kept | null = null;
  /** `open` begins an answer, `go` tells the floor that somebody waits for it now. */
  constructor(private readonly id: string, private readonly open: Open, private readonly go: (id: string) => void) {}

  /** Begins an answer, unless it's the one already begun. `first`: called when its first word is here. */
  begin(asked: Asked, first: () => void) {
    const key = keyOf(asked);
    if (this.kept?.key === key) return;
    this.drop();
    const k: Kept = { key, asked, said: [], to: null, words: 0, ac: new AbortController(), over: Promise.resolve(), lost: null, heard: false, tell: false };
    let whole = false;
    const on: Record<string, (d: never) => void> = { busy: () => { k.tell = false; k.lost ??= new Error('busy'); } };
    for (const name of EVENTS) on[name] = (d) => {
      k.heard = true;
      if (k.tell) { k.tell = false; this.go(this.id); }
      if (name === 'error') { k.lost ??= new Error('stopped'); return; }
      whole ||= name === 'done';
      if (k.to) return void (k.to[name] as ((d: never) => void) | undefined)?.(d);
      k.said.push([name, d]);
      if (name === 'token' && ++k.words === 1 && this.kept === k) first();
    };
    k.over = this.open({ ...asked, soon: this.id }, on as Handlers, k.ac.signal).then(() => { clearTimeout(k.timer); if (!whole) k.lost ??= new Error('ended'); }, (e: Error) => { clearTimeout(k.timer); k.lost ??= e; if (k.to) throw e; });
    k.over.catch(() => {});
    k.timer = setTimeout(() => { if (this.kept === k) this.drop(); }, KEEP_MS);
    this.kept = k;
  }

  /** Tells the floor that Ask was pressed. It can only find an answer it has already heard of, so it's told after its first word back. */
  private tell(k: Kept) { if (k.heard) this.go(this.id); else k.tell = true; }

  /** Nobody wants it any more. */
  drop() {
    if (!this.kept) return;
    clearTimeout(this.kept.timer);
    this.kept.ac.abort();
    this.kept = null;
  }

  /** Ask was pressed, and another page will take the answer in a moment. False when there is none for this question. */
  press(asked: Omit<Asked, 'seed'>): boolean {
    const k = this.kept;
    if (!k || k.lost || k.key !== keyOf(asked)) { this.drop(); return false; }
    k.pressed = k.words;
    this.tell(k);
    return true;
  }

  /** The question is asked. Gives the answer begun for it, if there is one and it's still going well. */
  take(asked: Omit<Asked, 'seed'>): { seed: string; words: number; listen: (on: Handlers, signal: AbortSignal) => Promise<void> } | null {
    const k = this.kept;
    if (!k || k.lost || k.key !== keyOf(asked)) { this.drop(); return null; }
    clearTimeout(k.timer);
    this.kept = null;
    if (k.pressed === undefined) this.tell(k);
    return {
      seed: k.asked.seed, words: k.pressed ?? k.words,
      listen: async (on, signal) => {
        signal.addEventListener('abort', () => k.ac.abort());
        let said = 0, whole = false;
        const to: Handlers = { ...on, token: (d) => { said++; on.token?.(d); }, done: (d) => { whole = true; on.done?.(d); } };
        for (const [name, d] of k.said) (to[name] as ((d: never) => void) | undefined)?.(d);
        k.to = to;
        await k.over.catch((e) => { if (signal.aborted) throw e; });
        if (whole || signal.aborted) return;
        // The floor let go of it, for somebody who had asked. Asked like any question, with the same dice, it says the same words: the ones already here are passed over.
        await this.open(k.asked, { ...on, token: (d) => { if (d.i > said) on.token?.(d); } }, signal);
      },
    };
  }
}
