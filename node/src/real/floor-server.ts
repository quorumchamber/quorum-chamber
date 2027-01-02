// The public floor of a real chamber: it holds the words, attention and router of the model, calls seat machines for
// every expert, and streams the answer to whoever asked, token by token, with the seats each token touched.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AHEAD, type Usual } from '../ahead.ts';
import { asText, cors, json, type Out, readBody, sseOut } from '../http.ts';
import { mcp, Sorry, type Agents } from '../mcp.ts';
import { Alphabet, Pen, Source, askedFor } from '../form.ts';
import { SITE_BLOCK, openAi, readForm, refusal, Refused, type Ask, type Filled } from '../openai.ts';
import { SeatLane } from '../seat/key.ts';
import { agents, usualCalls } from './agent.ts';
import { Early, EARLY_ID } from './early.ts';
import { answered, askedOf, beginning, fileOf, isName } from './file.ts';
import { closest, manualAsk, manualOf, manualSays, pickedIn, taskIn } from './manual.ts';
import { foresee, MOST_READ, vocabOf, wordsIn, type Vocab } from './foresee.ts';
import { ASK, crossedOut, inside, mend, mended, MOST_LETTERS as LETTERS, stretches } from './typos.ts';
import { asking, decide, KIND, kindsOf, sortingOf, spelledOut, type Kinds } from './sort.ts';
import { roomFrom, sameRoom } from './gone.ts';
import { Crowd, crowdDoor } from './crowd.ts';
import { Pace, paceDoor } from './pace.ts';
import { roomDoor, Rooms, SPOKEN } from './rooms.ts';
import { Guests, MOST_SEATS } from './guests.ts';
import { MOST_OWN, Own, ownFrom } from './own.ts';
import { readHistory, type Crowded } from './history.ts';
import { countSeatCalls, seatStats } from './seat-stats.ts';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Arena, type RowsKernel } from './arena.ts';
import { maskRpc } from '../chain/reader.ts';
import { payDoor } from './pay.ts';
import { Reader } from './reader.ts';
import { Rounds, type House } from './second.ts';
import { Chamber, CaughtLying, discoverMachines, type Machine } from './chamber.ts';
import { chatIds, forward, generate, LocalExperts, loadFloor, placeOf, prefill, seatCount, seatOf, Session, shared, Together, OLMOE, type FloorW, type MoeConfig, type Route } from './moe.ts';
import type { TensorSource } from './source.ts';
import { Telegram, type TgRoom } from './telegram.ts';
import type { Till, TillCount } from './till.ts';
import { askAll, askOf, COLUMN, csv, LONGEST, MOST_COLUMNS, named, over, partsOf, tableOf, type Part } from './table.ts';
import { grid, HOW, MOST_WORDS, plain, questionIn, termOut } from './term.ts';
import { fitsSays, HOW_FITS, sizesIn } from '../fits.ts';
import { Tokenizer } from './tokenizer.ts';
import { EXPERTS, LAYERS, pick } from './which.ts';
import { noMadeUp } from './madeUp.ts';
import { HELPFUL, ofUs } from './ofUs.ts';
import { HomeGate, serveExperts } from './home.ts';

export type ProofPrompt = { prompt: string; seed: string; maxNew: number; temperature: number; topP: number };
export type ProofRun = ProofPrompt & { tokens: number[]; text: string; fingerprint: string; ms: number };

export const PROOF_PROMPTS: ProofPrompt[] = [
  { prompt: 'In two sentences, what is a mixture-of-experts language model?', seed: 'quorum-proof-1', maxNew: 48, temperature: 0.7, topP: 0.9 },
  { prompt: 'Name three useful things a computer can do with spare memory.', seed: 'quorum-proof-2', maxNew: 48, temperature: 0.7, topP: 0.9 },
  { prompt: 'Write a haiku about many machines thinking together.', seed: 'quorum-proof-3', maxNew: 40, temperature: 0.7, topP: 0.9 },
];

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

/** What the model is told before most chats. */
const FIRST: Msg = { role: 'system', content: HELPFUL };
/** What the model is told when the talk is about us. Before every chat, as it was at first, it made answers worse. */
export function introFor(c: MoeConfig, seats: number, machines: number) {
  return [
    `You are the live chamber of Quorum, running ${c.name}, an open model from the Allen Institute for AI, split into ${seats.toLocaleString('en-US')} experts on ${machines} team machines.`,
    "Quorum is a Solana project that will split GLM-5.2, a much larger open model, across its token holders' computers and pay them in USDC, not SOL, when their machine helps answer.",
    'Answer briefly.',
  ].join(' ');
}

/** Conversations the floor has already read, so the next turn reads only what is new. Nothing here leaves the floor. */
export class Contexts {
  private items: { s: Session; at: number }[] = [];
  constructor(readonly max = 4, readonly ttlMs = 10 * 60_000) {}

  get size() { return this.items.length; }

  /** The kept session sharing the most tokens with `ids`, taken out so no one else extends it, if it beats `floor`. One read with other seats empty is no use. */
  take(ids: number[], floor: number, empty?: Uint8Array): Session | null {
    const now = Date.now();
    this.items = this.items.filter((x) => now - x.at < this.ttlMs);
    let best = -1, most = floor;
    this.items.forEach((x, i) => {
      if (!sameRoom(x.s.gone, empty)) return;
      const n = shared(x.s.tokens, ids);
      if (n > most) { most = n; best = i; }
    });
    return best < 0 ? null : this.items.splice(best, 1)[0].s;
  }

  put(s: Session) {
    this.items.push({ s, at: Date.now() });
    if (this.items.length > this.max) this.items.shift();
  }

  /** Forgets the oldest until the rest come to no more than this many tokens: people who are waiting need the memory more. */
  leave(tokens: number) {
    let all = this.items.reduce((n, x) => n + x.s.tokens.length, 0);
    while (all > tokens) all -= this.items.shift()!.s.tokens.length;
  }
}
/** One question in line. `read`: a sentence to read one word ahead instead of a question. `app` marks one that came from somebody's program or terminal: it waits behind the people on the page. `empty`: seats the asker sent home. */
type Job = { /** A text to find the typos in. */ mend?: ToMend; /** What the answer has to look like. */ form?: Filled; /** Read from the start, whatever is still in memory, and forgotten afterwards. */ fresh?: boolean; messages: Msg[]; maxNew: number; temperature: number; topP: number; seed: string; proof: string | null; out: Out; gone: boolean; fills?: number; /** Its question is still being read. */ reading?: boolean; /** Tokens its question and what came before may come to, when that is less than usual. */ window?: number; app?: boolean; /** Who goes first with this one: the wallet that holds the seats or a friend it lent them to, and how many seats. */ seat?: string; seats?: number; from?: 'terminal' | 'telegram'; /** Its answer is sold (pay.ts), so whoever checks it is paid out of that. */ paid?: boolean; empty?: Uint8Array; read?: number[]; /** Lines to put into kinds instead of a question. */ sort?: ToSort; /** Seats the asker's own tab holds (own.ts). */ own?: number[]; /** One of our own checks, which says so. */ test?: boolean; /** Under this name its question was being read before it was asked (early.ts). */ early?: string; /** Begun while its asker was still at the keyboard, under this name, and `went` once they pressed Ask. */ soon?: string; went?: boolean; /** Ends with it. */ over?: Promise<void> };
/** Lines as the model reads them, each with the opening of a name behind it, and nothing where there is no text. `start`: what stands before all of them. */
type ToMend = { text: string; start: number[]; parts: { rest: number[]; ids: number[]; words: { from: number; to: number }[] }[] };
type ToSort = { start: number[]; lines: (number[] | null)[]; kinds: Kinds; names: string[] };
const unasked = (j: Job) => !!j.soon && !j.went;

export type FloorOptions = {
  c: MoeConfig;
  source: TensorSource;
  seatUrls: string[];
  pricePerMCalls: bigint;
  creditMicro: bigint;
  host: string;
  port: number;
  reference?: string;
  /** Threads for the floor's own matmuls (attention, output head, audit copies). One when unset. */
  threads?: number;
  /** A kernel compiled for this machine (src/native.ts). WebAssembly when left out. */
  native?: RowsKernel | null;
  /** Conversations answered at the same time. The rest wait in line. */
  atOnce?: number;
  /** Tokens they may come to between them, their questions and the longest answers they may get. */
  room?: number;
  /** Shared rounds under way at the same time (Together, moe.ts), two when unset; with 0 every conversation goes by itself. */
  rounds?: number;
  /** Words tried in one pass when the conversation repeats itself; 0 tries none. */
  ahead?: number;
  /** What usually comes next in a chat, to try that too. */
  usual?: Usual;
  /** Holders of the same seats who look at a share of the answers again, paid from a tab on chain. */
  second?: () => Promise<House>;
  /** What to read between questions while a holder is there to be paid for checking it (reader.ts). */
  book?: { title: string; text: string; everyMs?: number; guestMs?: number };
  /** Sells answers at `/pay/` (till.ts). Closed when unset. */
  till?: (before?: TillCount) => Till;
  /** A file with the totals an earlier floor had counted (history.ts). */
  history?: string;
  /** The word of GLM-5.2's that visitors' browsers work out again, expert by expert (crowd.ts). */
  crowd?: string;
  /** The bot that answers inside Telegram (telegram.ts). There is none when unset. */
  telegram?: { token: string; api?: string };
  /** Tokens this floor can read and write in a day, dealt out over the seats for the apps of whoever holds them (seat/key.ts). */
  tokensADay?: number;
};
export type { House };

/** How far people get, from the first page to a seat (web/src/lib/step.ts). Nothing is kept here: the host counts requests by path. */
const STEP = /^\/v1\/step\/[a-z]{2,12}(-phone)?$/;
/** People answered at the same time at most. Their next words go through the layers in shared rounds (Together, moe.ts). */
const AT_ONCE = 100;
/** Tokens their conversations and the finished ones that are kept may come to between them. Each takes a quarter of a megabyte here, so all of these are 5.1 GB. */
const ROOM = 19_456;
const MAX_QUEUE = 64;
const LOOKED_MS = 3_000;
const MAX_APPS = 6;
/** What this floor can read and write in a day, in tokens, for the holders' shares of it: ten a second. */
export const TOKENS_A_DAY = 864_000;
/** Answers being made for somebody who will pay, answered or in line. */
const MAX_PAID = 4;
/** People at a terminal, answered or in line. They wait behind the page and never fill its line. */
const MAX_TERMINALS = 40, MAX_TELEGRAM = 8;
/** What somebody may send, their earlier turns with it: five pages. With the longest answer it fills what the model was made for. */
const MAX_PROMPT = 3_400;
/** As much for a chat many share, and for an answer that is sold: a page. */
const A_PAGE = 800;
/** One text longer than this is read at a time. The others wait, and whoever asks something short goes by them. */
const LONG = 1_200;
/** A message the model has no room for. The asker is told in these words. */
class TooLong extends Error {}
const MAX_MESSAGES = 40;
const DROP_STEP = 4;
/** A message of this many letters is a text to talk about, and so is anything brought along from a web page or a file. That one is read while it still grows, and what stands in front of it must not change on the way. */
const A_TEXT = 1_200, BROUGHT = /^From a (?:web page|text):/;
const isText = (m: Msg) => m.role === 'user' && (m.content.length >= A_TEXT || BROUGHT.test(m.content));
/** What the model is told before a talk about a text. The intro would find its way into the answers: asked who pays the postage, it said the token holders do. */
const FROM_THE_TEXT: Msg = { role: 'system', content: 'Answer from the text the user gives you. If it is not in the text, say so.' };
const MAX_NEW = 600;
/** As much for an answer about a file. */
const ANSWERS = 200;
/** A form may be longer: much of it is written without asking the model. */
const MAX_FORM = 1_200;
/** How a model begins when it is about to write JSON. It is read as if it had, so that the form comes next. */
const BEGUN = '```json\n';
/** With this many chats going, an answer is kept to this many tokens, so that all of them have room. */
const CROWD = 12, IN_A_CROWD = 160;
/** Texts longer than this make way for answers that are being written (devtools/beside-bench.ts). */
const ASIDE = 192;
/** An answer begun before Ask has at most this many tokens to read, and is given up when nobody asks for it for this long. */
const SOON_READS = 320, SOON_MS = 12_000;
/** With this many answers going or in line, nobody's text is read before they ask. */
const EARLY_BESIDE = 4;
/** Room a text gets while it's still being written: for an answer, and for as much again to be put at its end, so that it needn't move to a bigger one in the middle of being read. */
const EARLY_ROOM = 2 * MAX_NEW;
const TOP_P = 0.9;
/** Tokens the name of a kind may take after the ones all of them share. Lines of a list read at the same time, and lists that may wait. */
const SPELLED = 48, SORTERS = 12, MAX_SORTS = 4, MAX_TABLES = 2, /** Files somebody asked about, answered or in line. */ MAX_FILES = 8;

/** What the asker set, kept inside what this floor allows, and the rest filled in. */
const asked = (most: unknown, temperature: unknown, seed: unknown, form = false) => ({
  maxNew: Math.max(1, Math.min(form ? MAX_FORM : MAX_NEW, Math.floor(Number(most ?? (form ? MAX_FORM : 160))) || 160)),
  // A form is copied from what was sent more than it is made up.
  temperature: form && typeof temperature !== 'number' ? 0 : Math.max(0, Math.min(1.2, Number(temperature ?? 0.7))),
  seed: typeof seed === 'string' && seed.length <= 64 ? seed : randomBytes(6).toString('hex'),
});

/** More letters than that many tokens can stand for in nearly any language: past here a message is too long whatever it says. */
const MOST_LETTERS = 60_000;
const turnsOf = (all: Msg[]): Msg[] => all.filter((m) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string').map((m) => ({ role: m.role, content: m.content.slice(0, MOST_LETTERS) })).slice(-MAX_MESSAGES);

export class FloorServer {
  phase: 'loading' | 'waiting' | 'proving' | 'ready' | 'error' = 'loading';
  step = 'starting';
  error: string | null = null;
  readonly a: Arena;
  floor: FloorW | null = null;
  together: Together | null = null;
  tok: Tokenizer | null = null;
  audit: LocalExperts | null = null;
  chamber: Chamber | null = null;
  proof: ProofRun[] = [];
  reference: { runs: ProofRun[]; weightsRoot?: string; machine?: string } | null = null;
  queue: Job[] = [];
  /** Being answered now. A word waits on seats for about as long as the floor works on it, and that wait goes to the others. */
  active: Job[] = [];
  atOnce: number;
  served = { chats: 0, tokens: 0, ms: 0, reusedTokens: 0, passes: 0, tried: 0, right: 0 };
  readonly started = Date.now();
  /** The ways a chat starts, already read, copied into each new conversation. */
  readonly intros: Session[] = [];
  readonly contexts = new Contexts();
  /** Long texts people have in the box, read before they press Ask. */
  readonly early = new Early<Route[][]>({
    start: (ids) => this.startFor(ids, undefined, null, ids.length + EARLY_ROOM) ?? new Session(this.o.c, undefined, this.roomy(ids.length + EARLY_ROOM)),
    fit: (s, tokens) => this.fitted(s, tokens + EARLY_ROOM),
    read: (s, tokens, enough, landed) => prefill(this.a, this.floor!, s, tokens, this.chamber!.talk().call, 64, (g) => { countSeatCalls(this.seatCallsFor(), g.routes); landed(g.routes); }, enough, () => this.steps(tokens.length)),
    busy: () => this.active.length + this.queue.length >= EARLY_BESIDE,
  });
  /** Holders who look again at what this floor answers. */
  readonly rounds = new Rounds(() => this.o.second!(), (h) => { this.chamber!.onAnswers = h.look.note; this.open(); });
  reader: Reader | null = null;
  guests: Guests | null = null;
  readonly crowd: Crowd | null;
  readonly pace: Pace;
  readonly rooms: Rooms;
  readonly till: Till | null;
  readonly telegram: Telegram | null;
  private reading: ReturnType<typeof setInterval> | null = null;
  private clock: ReturnType<typeof setInterval> | null = null;
  private readonly before: ReturnType<typeof readHistory>;
  private readonly lane: SeatLane;

  get house(): House | null { return this.rounds.house; }
  set house(h: House | null) { this.rounds.house = h; }

  constructor(readonly o: FloorOptions) {
    this.before = o.history ? readHistory(o.history, o.c) : null;
    if (this.before?.asking) this.crowded = this.before.asking;
    if (this.before) { this.seatCalls = [...this.before.seatCalls]; this.served = { ...this.served, ...this.before.served }; }
    this.till = o.till?.(this.before?.till) ?? null;
    this.crowd = o.crowd ? Crowd.read(o.crowd, this.before?.crowd) : null;
    this.pace = new Pace(this.before?.pace);
    this.rooms = new Rooms({
      seats: seatCount(o.c), lively: () => this.livelySeats(), refuse: () => this.refusal(), before: this.before?.shared,
      ask: ({ messages, own, out, test }) => this.join({ messages, topP: TOP_P, ...asked(160, undefined, undefined), proof: null, window: A_PAGE, out, gone: false, ...(own.length && { own }), ...(test && { test }) }),
    });
    this.telegram = o.telegram ? new Telegram({ ...o.telegram, before: this.before?.telegram, room: this.forTelegram() }) : null;
    this.a = new Arena({ threads: o.threads, native: o.native });
    this.atOnce = o.atOnce ?? AT_ONCE;
    this.lane = new SeatLane({ of: seatCount(o.c), tokensADay: o.tokensADay ?? TOKENS_A_DAY, held: (machine) => this.rounds.behind(machine) });
    if (o.reference) {
      try {
        this.reference = JSON.parse(readFileSync(o.reference, 'utf8'));
      } catch {
        this.reference = null;
      }
    }
  }

  auditSeats(): number[] {
    const c = this.o.c;
    const out: number[] = [];
    for (let l = 0; l < c.layers; l++) out.push(seatOf(c, l, (l * 5) % c.experts), seatOf(c, l, (l * 5 + c.experts / 2) % c.experts));
    return out;
  }

  async boot() {
    try {
      const c = this.o.c;
      this.step = 'tokenizer';
      this.tok = new Tokenizer(await this.o.source.readJson('tokenizer.json'));
      this.floor = await loadFloor(this.a, this.o.source, c, (s) => (this.step = s));
      if (this.o.rounds !== 0) this.together = new Together(this.a, this.floor, this.o.rounds);
      this.step = 'audit copies';
      this.audit = new LocalExperts(this.a, c);
      await this.audit.load(this.o.source, this.auditSeats(), 4);
      this.phase = 'waiting';
      const machines = await discoverMachines(this.o.seatUrls, { onWait: (m) => (this.step = m) });
      this.chamber = new Chamber(c, machines, this.audit, this.o.pricePerMCalls, this.o.creditMicro);
      this.phase = 'proving';
      for (const p of PROOF_PROMPTS) {
        this.step = `proof: ${p.seed}`;
        this.proof.push(await this.runProof(p));
      }
      this.step = 'reading the intro';
      for (const [i, ids] of this.introIds().entries()) await prefill(this.a, this.floor!, (this.intros[i] = new Session(c)), ids, this.chamber.call);
      this.phase = 'ready';
      this.step = 'ready';
      console.log(`floor ready: ${machines.length} machines, proof ${this.proof.map((r) => r.fingerprint.slice(0, 12)).join(' ')}`);
      this.pump();
      this.welcome();
      this.clock = setInterval(() => void this.chamber!.clock(), 60_000).unref();
      if (this.o.second) void this.rounds.go();
    } catch (e) {
      this.phase = 'error';
      this.error = (e as Error).message;
      console.error('floor failed:', e);
    }
  }

  /** Takes the book and reads a little every few seconds. */
  private open() {
    const { c, book } = this.o;
    if (!book || this.reader) return;
    let mind = new Session(c);
    this.reader = new Reader({
      title: book.title, tokens: this.tok!.encode(book.text), say: (t) => this.tok!.decode(t), perToken: c.layers * c.topK, seats: seatCount(c), look: () => this.house?.look ?? null,
      busy: () => this.active.length + this.queue.length + this.early.going > 0,
      read: (tokens, first) => { if (first) mind = new Session(c); return prefill(this.a, this.floor!, mind, tokens, this.chamber!.call, 64); },
    });
    this.reading = setInterval(() => void this.reader!.turn().catch((e: Error) => console.error('reading:', maskRpc(e.message))), book.everyMs ?? 10_000);
    this.reading.unref();
  }

  /** Opens the room for guests, who are read the same book from its first page. */
  private welcome() {
    const { c, book } = this.o, tok = this.tok!, ch = this.chamber!;
    if (!book) return;
    let mind = new Session(c), talk = ch.talk(undefined, true);
    this.guests = new Guests({
      title: book.title, tokens: tok.encode(book.text), say: () => tok.stream(), seats: seatCount(c), everyMs: book.guestMs,
      busy: () => this.active.length + this.queue.length + this.early.going > 0,
      read: (tokens, first, note) => {
        if (first) { mind = new Session(c); talk = ch.talk(undefined, true); }
        return prefill(this.a, this.floor!, mind, tokens, async (layer, x, jobs) => { const outs = await talk.call(layer, x, jobs); note(x, jobs, outs); return outs; }, 64);
      },
    }, this.before?.guests);
    void this.guests.warm();
  }

  async runProof(p: ProofPrompt): Promise<ProofRun> {
    const ids = chatIds(this.tok!, this.o.c, [{ role: 'user', content: p.prompt }]);
    const t0 = performance.now();
    const r = await generate(this.a, this.floor!, ids, this.chamber!.call, { ...p, ahead: this.o.ahead ?? AHEAD, usual: this.o.usual });
    return { ...p, tokens: r.tokens, text: this.tok!.decode(r.tokens.filter((t) => !this.o.c.eos.includes(t))), fingerprint: r.fingerprint, ms: Math.round(performance.now() - t0) };
  }

  introMsg(): Msg {
    const c = this.o.c;
    return { role: 'system', content: introFor(c, c.layers * c.experts, this.chamber?.machines.length ?? 0) };
  }

  /** The two ways a chat starts, each with the opening of the first user turn. */
  introIds(): number[][] { return [FIRST, this.introMsg()].map((m) => this.opening(m)); }
  private opening(sys: Msg): number[] {
    const a = chatIds(this.tok!, this.o.c, [sys, { role: 'user', content: 'A' }]);
    const b = chatIds(this.tok!, this.o.c, [sys, { role: 'user', content: 'Z' }]);
    return a.slice(0, shared(a, b));
  }

  /**
   * The prompt for a chat: a line or two for the model, then the latest turns that fit. Old turns are dropped two exchanges at a time,
   * so the start of the window stays put for several turns and the floor keeps reusing what it has already read.
   * A text somebody sent stays, with the answer to it: what they ask next is about that.
   */
  promptFor(job: Pick<Job, 'messages' | 'proof' | 'window' | 'form'> & { maxNew?: number }): number[] {
    const { form } = job;
    if (!form) return this.prompt(job);
    // The form stands at the end of what was asked, where a model minds it most.
    const begun = this.tok!.encode(BEGUN), last = job.messages.at(-1)!;
    return [...this.prompt({ ...job, maxNew: (job.maxNew ?? MAX_NEW) + begun.length, messages: [...job.messages.slice(0, -1), { ...last, content: `${last.content}\n\n${askedFor(form.schema)}` }] }), ...begun];
  }
  private prompt(job: Pick<Job, 'messages' | 'proof' | 'window'> & { maxNew?: number }): number[] {
    const tok = this.tok!, whole = Math.min(job.window ?? this.longest, this.longest - (job.maxNew ?? MAX_NEW));
    const own = job.messages[0]?.role === 'system';
    const turns = own ? job.messages.slice(1) : job.messages, last = turns.length - 1;
    // An empty system prompt is a wish for none.
    const lead = own ? job.messages.slice(0, job.messages[0].content.trim() ? 1 : 0) : job.proof ? [] : [turns.some(isText) ? FROM_THE_TEXT : turns.some((m) => m.role === 'user' && ofUs(m.content)) ? this.introMsg() : FIRST];
    const idsOf = (some: Msg[]) => chatIds(tok, this.o.c, [...lead, ...some]);
    const text = turns.findLastIndex((m, i) => i < last && isText(m)), first = text < 0 ? [] : turns.slice(text, text + (turns[text + 1].role === 'assistant' ? 2 : 1));
    const after = (at: number) => (at > text ? [...first, ...turns.slice(Math.max(at, text + first.length))] : turns.slice(at));
    for (let from = 0; ; from += DROP_STEP) {
      let at = from;
      while (at < last && turns[at].role !== 'user') at++;
      if (at >= last) break;
      const ids = idsOf(after(at));
      if (ids.length <= whole) return ids;
    }
    // Only the newest question is left, with the text if there is room for it, and without its first answer if there isn't for that.
    for (const some of first.length ? [after(last), [{ ...turns[last], content: `${first[0].content}\n\n${turns[last].content}` }]] : []) {
      const ids = idsOf(some);
      if (ids.length <= whole) return ids;
    }
    const ids = idsOf([turns[last]]), most = Math.min(job.window ?? MAX_PROMPT, whole);
    if (ids.length > most) throw new TooLong(`your message is ${ids.length} tokens long, counting the few lines that go in front of it; keep it under ${most}`);
    return ids;
  }

  /** How a text of this many tokens is read: in small steps while somebody is being answered, because their next word waits for each of them. */
  private steps(tokens: number) {
    return tokens > ASIDE && this.active.some((j) => !j.reading) ? { chunk: 8, under: 1 } : { chunk: 64, under: 4 };
  }
  /** The most tokens a conversation can come to. */
  private get longest() { return this.o.c.longest ?? this.o.c.maxCtx; }
  /** Room for this many tokens, in one of the few sizes conversations are given. */
  private roomy(tokens: number) {
    let room = Math.min(this.o.c.maxCtx, this.longest);
    while (room < tokens && room < this.longest) room = Math.min(room * 2, this.longest);
    return room;
  }
  /** The same conversation, in a bigger room if it needs one. */
  private fitted(s: Session, tokens: number): Session {
    const room = this.roomy(tokens);
    return s.room >= room ? s : s.copy(s.pos, room);
  }

  /** A session to start this prompt from, with room for `tokens`: what was read of it before Ask, a kept conversation that shares more than its opening lines, or a copy of those. */
  startFor(ids: number[], empty?: Uint8Array, early?: Session | null, tokens = ids.length, fresh = false): Session | undefined {
    if (empty) { const was = this.contexts.take(ids, 0, empty); return was ? this.fitted(was, tokens) : new Session(this.o.c, empty, this.roomy(tokens)); }
    const fits = this.intros.map((s) => shared(s.tokens, ids)), fromIntro = Math.max(0, ...fits), opening = this.intros[fits.indexOf(fromIntro)];
    const fromEarly = early ? shared(early.tokens, ids) : 0;
    const kept = fresh ? undefined : this.contexts.take(ids, Math.max(fromIntro, fromEarly));
    if (kept) return this.fitted(kept, tokens);
    if (early && fromEarly > fromIntro) return this.fitted(early, tokens);
    return opening && fromIntro > 0 ? opening.copy(fromIntro, this.roomy(tokens)) : undefined;
  }

  machineOf(seat: number): number {
    const m = this.chamber?.machines.find((x) => !x.bad && x.seats.has(seat));
    return m ? m.index : -1;
  }

  private seatCalls: number[] = [];

  private homes = new HomeGate();
  /** A floor on somebody's own machine asks the seats through this one: rows of numbers in, the seats' answers out. */
  private forHome(req: IncomingMessage, res: ServerResponse) {
    const no = this.refusal(), ch = this.chamber;
    if (no || !ch) { req.resume(); return json(res, no?.status ?? 503, { error: no?.message ?? 'the chamber is not ready' }); }
    return serveExperts(req, res, { c: this.o.c, call: ch.talk().call, gate: this.homes, counted: (jobs) => countSeatCalls(this.seatCallsFor(), [[{ seats: jobs.map((j) => j.seat) }]]) });
  }

  private seatCallsFor(): number[] {
    const n = this.o.c.layers * this.o.c.experts;
    if (this.seatCalls.length !== n) this.seatCalls = new Array<number>(n).fill(0);
    return this.seatCalls;
  }

  status() {
    const ch = this.chamber;
    const ref = this.reference?.runs ?? [];
    return {
      model: { name: this.o.c.name, repo: this.o.c.repo, revision: this.o.c.revision, license: this.o.c.license, layers: this.o.c.layers, experts: this.o.c.experts, topK: this.o.c.topK, seats: this.o.c.layers * this.o.c.experts },
      phase: this.phase, step: this.step, error: this.error, since: this.before?.since ?? new Date(this.started).toISOString(), upSecs: Math.round((Date.now() - this.started) / 1000),
      floorBytes: this.a.bytes,
      threads: this.a.threads, kernel: this.o.native?.name ?? 'wasm',
      machines: (ch?.machines ?? []).map((m) => machineView(ch!, m)),
      audit: { seats: this.audit ? [...this.audit.held.keys()] : [], checked: (this.before?.checked ?? 0) + (ch?.checked ?? 0), identical: (this.before?.identical ?? 0) + (ch?.identical ?? 0) },
      proof: this.proof.map((r) => ({ seed: r.seed, prompt: r.prompt, maxNew: r.maxNew, temperature: r.temperature, topP: r.topP, text: r.text, fingerprint: r.fingerprint, ms: r.ms, reference: ref.find((x) => x.seed === r.seed)?.fingerprint ?? null })),
      reference: this.reference ? { machine: this.reference.machine ?? null, weightsRoot: this.reference.weightsRoot ?? null } : null,
      queue: this.queue.length + this.active.length, answering: this.active.length, atOnce: this.atOnce, most: this.together?.most ?? 0,
      /** Chats people have going now, how many there is room for, and the most there ever were. */
      asking: this.asking(),
      served: this.served,
      seatCalls: seatStats(this.seatCallsFor()),
      tab: ch?.tab.toBase58() ?? null,
      second: this.house?.view() ?? null,
      reading: this.reader?.view() ?? null,
      /** People who sat down without a wallet, and how their answers compared. */
      guests: this.guests?.view() ?? null,
      /** How many of the 600 experts behind one word of GLM-5.2's visitors have answered again. */
      crowd: this.crowd?.view() ?? null,
      /** How many computers have been timed on the expert calls of one GLM-5.2 word. */
      pace: this.pace.view(),
      /** Conversations people share by a link, how many are in them, and what was asked there so far. */
      shared: this.rooms.view(),
      /** Answers sold, and the last payments. Null while the till is closed. */
      till: this.till?.view() ?? null,
      /** Answers given inside Telegram, seats found for people there, and the groups the bot is in. */
      telegram: this.telegram?.view() ?? null,
      /** A question may name seats to leave empty. */
      rooms: true,
      /** A long text can be read before its question is asked. */
      early: true,
      /** An answer can be begun before it is asked for. */
      soon: true,
      /** And seats the asker's tab holds, so that it can work on its own answer: this many at most. */
      own: MOST_OWN,
    };
  }

  /** Seats for people in a room, the best first: those that answers were heard to call, or for another model those called most so far. */
  private livelySeats(): readonly number[] {
    if (this.o.c.name === OLMOE.name && seatCount(this.o.c) === seatCount(OLMOE)) return SPOKEN;
    const calls = this.seatCallsFor();
    return calls.map((_, s) => s).sort((a, b) => calls[b] - calls[a] || a - b);
  }

  /** Chats people have going, answered or in line. Apps and our own checks are left out. */
  private get talking(): number {
    return [...this.active, ...this.queue].filter((j) => !j.app && !j.test && !j.read && !j.gone && !unasked(j)).length;
  }
  /** The most there ever were, and when. */
  private crowded: Crowded = { most: 0, at: null };
  private asking() {
    return { now: this.talking, places: this.atOnce, ...this.crowded };
  }

  /** What a conversation may come to, in tokens. */
  private fills(job: Job): number {
    if (job.fills === undefined) try { job.fills = this.promptFor(job).length + job.maxNew; } catch { job.fills = 0; } // it is told what is wrong when its turn comes
    return job.fills;
  }
  /** The tokens there is memory for beside the conversations going on. */
  private get left(): number {
    return this.active.reduce((n, j) => n - this.fills(j), (this.o.room ?? ROOM) - this.early.tokens);
  }
  /** A long text that would have to wait for another to be read first. */
  private later(job: Job): boolean {
    if (job.sort || job.mend) return this.active.some((j) => j.sort || j.mend);
    return this.fills(job) > LONG && this.active.some((j) => j.reading && this.fills(j) > LONG);
  }
  /** Whether it can start now: there is a place for it, and memory for everything it may say. */
  private fits(job: Job): boolean {
    return this.active.length < this.atOnce && (!this.active.length || this.fills(job) <= this.left);
  }

  private pump() {
    if (this.phase !== 'ready') return;
    const next = () => this.queue.find((j) => !this.later(j));
    for (let job = next(); job; job = next()) {
      if (this.early.tokens && !this.fits(job)) this.early.clear();
      if (!this.fits(job)) break;
      this.queue.splice(this.queue.indexOf(job), 1);
      job.reading = true;
      this.active.push(job);
      this.contexts.leave(Math.max(0, this.left));
      this.queue.forEach((j, i) => j.out.event('queue', { position: i + 1 }));
      job.over = this.answer(job);
    }
  }

  private async answer(job: Job) {
    try {
      await (job.sort ? this.sort(job, job.sort) : job.mend ? this.mend(job, job.mend) : job.read ? this.foresee(job, job.read) : this.chat(job));
    } catch (e) {
      const plain = e instanceof CaughtLying || e instanceof TooLong;
      if (!plain && !job.gone) console.error('an answer stopped:', (e as Error).message);
      if (!job.gone) job.out.event('error', { message: plain ? (e as Error).message : 'this answer stopped before its end; please ask again' });
      if (!plain) await this.rediscover();
    } finally {
      if (!job.gone) job.out.end();
      this.active = this.active.filter((j) => j !== job);
      setImmediate(() => this.pump());
    }
  }

  private async rediscover() {
    const ch = this.chamber;
    if (!ch) return;
    const fresh = await discoverMachines(ch.machines.map((m) => m.url), { wait: false });
    for (const f of fresh) {
      const m = ch.machines.find((x) => x.url === f.url);
      if (m && !m.node.equals(f.node)) {
        m.node = f.node;
        m.calls = 0n;
        m.paid = 0n;
      }
    }
  }

  private async chat(job: Job) {
    const c = this.o.c, t0 = performance.now();
    const tok = this.tok!;
    const ids = this.promptFor(job);
    // Somebody typed on: what was read of the talk for the answer they no longer want comes back first.
    await Promise.all(this.active.filter((j) => j !== job && j.gone && j.soon).map((j) => j.over));
    const need = ids.length + job.maxNew, ch = this.chamber!, pen = this.penFor(job);
    const start = (reused: number, early?: number) => job.out.event('start', { ...(job.seats && { seats: job.seats }), ...(own && { own: own.seats }), ...(early !== undefined && { early }), promptTokens: ids.length, reused, seed: job.seed, temperature: job.temperature, topP: job.topP, maxNew: job.maxNew, proof: job.proof, tab: ch.tab.toBase58(), machines: ch.machines.map((m) => ({ index: m.index, label: m.label, node: m.node.toBase58(), seats: m.seats.size })) });
    const own = job.own ? new Own(job.own) : null;
    // A text that is still being read when its question comes is read to its end, and only what was read by then counts as read before.
    let had: number | undefined, at = t0;
    const heard = (got: number, part?: Route[][]) => {
      if (!part) return start((had = got), got);
      const ms = performance.now() - at;
      at += ms;
      job.out.event('prefill', { tokens: part.length, ms: Math.round(ms), heat: heat(c, part) });
    };
    const was = job.early && !job.proof && !job.empty ? await this.early.take(job.early, ids.slice(0, -1), { say: heard, gone: () => job.gone }) : null, early = was && this.fitted(was, need);
    const from = job.proof ? undefined : this.startFor(ids, job.empty, early, need, job.fresh) ?? new Session(c, job.empty, this.roomy(need));
    const talk = ch.talk((m, v) => job.out.event('voucher', { m: m.index, node: m.node.toBase58(), tab: ch.tab.toBase58(), cumulative: v.cumulative.toString(), usage: v.usageHash.toString('hex'), sig: v.signature.toString('hex') }));
    const reused = from ? Math.min(shared(from.tokens, ids), ids.length - 1) : 0;
    if (had === undefined) start(reused, early && from === early ? reused : undefined);
    const dec = tok.stream(), clean = noMadeUp(() => tok.decode(ids));
    const worked = from?.workMs ?? 0;
    const left = ids.length - (from ? shared(from.tokens, ids) : 0);
    let n = 0;
    let firstMs = 0;
    const back = () => { if (from) { from.truncate(Math.min(from.tokens.length, ids.length)); this.contexts.put(from); } };
    if (unasked(job) && left > SOON_READS) { back(); throw new TooLong('there is too much to read before it is asked'); }
    const r = await generate(this.a, this.floor!, ids, own ? own.hear(talk.call) : talk.call, { pen, maxNew: job.maxNew, temperature: job.temperature, topP: job.topP, seed: job.seed, pace: () => this.steps(left), ahead: this.o.ahead ?? AHEAD, usual: this.o.usual, together: this.together ?? undefined }, (s) => {
      // An answer nobody wants any more ends where all of its question is read, so that the next one can start from there.
      if (job.gone && !(job.soon && s.prefill)) { if (job.soon) back(); throw new Error('the asker left'); }
      if (!job.empty) for (const routes of [s.routes, s.wasted ?? []]) countSeatCalls(this.seatCallsFor(), routes);
      if (s.prefill) {
        own?.forget();
        job.out.event('prefill', { tokens: s.routes.length, ms: Math.round(s.ms), heat: heat(c, s.routes) });
        return;
      }
      n++;
      if (n === 1) {
        firstMs = performance.now() - t0;
        job.reading = false;
        if (this.queue.length) setImmediate(() => this.pump());
      }
      const text = c.eos.includes(s.token) ? '' : clean(dec(s.token));
      const route = s.routes[0], calls = own?.of(s.place);
      job.out.event('token', {
        i: n, id: s.token, text, ms: Math.round(s.ms), pass: s.place, ...(s.given && { given: true }),
        e: route.map((x) => x.seats.map((seat) => placeOf(c, seat).expert)),
        m: route.map((x) => x.seats.map((seat) => this.machineOf(seat))),
        c: ch.machines.map((m) => Number(talk.callsTo(m))),
        a: [talk.checked, talk.identical],
        ...(calls?.length && { own: calls }),
      });
    }, from);
    if (!job.proof && !job.fresh) {
      this.contexts.put(r.session);
      // Another number of machines makes another intro, and this chat may have read it.
      if (!job.empty) for (const [i, ids] of this.introIds().entries()) {
        if (this.intros[i] && shared(this.intros[i].tokens, ids) < ids.length && shared(r.session.tokens, ids) === ids.length) this.intros[i] = r.session.copy(ids.length);
      }
    }
    const ms = performance.now() - t0;
    const floorMs = Math.min(ms, r.session.workMs - worked + talk.workMs);
    this.served.chats++;
    this.served.tokens += r.tokens.length;
    this.served.ms += ms;
    this.served.reusedTokens += Math.min(r.reused, had ?? r.reused);
    for (const k of ['passes', 'tried', 'right'] as const) this.served[k] += r.ahead[k];
    job.out.event('done', {
      tokens: r.tokens.length, stopped: c.eos.includes(r.tokens.at(-1)!) && !pen?.cut, ...(pen && { given: pen.given }), fingerprint: r.fingerprint, ms: Math.round(ms), firstMs: Math.round(firstMs), promptTokens: ids.length, reused: Math.min(r.reused, had ?? r.reused),
      tokPerSec: r.tokens.length / ((ms - firstMs) / 1000 || 1),
      floorMs: Math.round(floorMs), waitMs: Math.round(ms - floorMs), threads: this.a.threads,
      checked: talk.checked, identical: talk.identical, ...r.ahead,
      machines: ch.machines.map((m) => ({ ...machineView(ch, m), thisChat: talk.callsTo(m).toString() })),
      proof: job.proof ? this.proofCheck(job.proof, r.fingerprint) : null,
      ...(job.paid ? { looked: talk.looked } : {}),
    });
  }

  private vocab: Vocab | null = null;
  /** Tables being made for files somebody sent. */
  private tables = 0;
  private files = 0;
  private abc: Alphabet | null = null;
  /** What fills in the form of an answer. Refused when it couldn't be filled in with so few tokens. */
  private penFor(job: Pick<Job, 'form' | 'maxNew' | 'messages'>): Pen | undefined {
    if (!job.form) return undefined;
    const pen = new Pen(job.form.form, (this.abc ??= new Alphabet(this.tok!, this.o.c.eos)), new Source(job.messages.at(-1)!.content));
    if (pen.shortest > job.maxNew) throw new TooLong(`this form needs an answer of at least ${pen.shortest} tokens`);
    return pen;
  }

  /** Says what the model expected before each word of somebody's sentence. The sentence is forgotten when this ends. */
  private async foresee(job: Job, ids: number[]) {
    const c = this.o.c, tok = this.tok!, talk = this.chamber!.talk(), t0 = performance.now(), mind = new Session(c), seats = new Set<number>();
    let calls = 0, seen = 0, of = 0;
    const read = async (s: Session, tokens: number[]) => {
      if (job.gone) throw new Error('the asker left');
      const r = await forward(this.a, this.floor!, s, tokens, talk.call, true);
      countSeatCalls(this.seatCallsFor(), r.routes);
      for (const layers of r.routes) for (const l of layers) for (const seat of l.seats) { calls++; seats.add(seat); }
      return r.after;
    };
    job.out.event('start', { tokens: ids.length });
    const after = await read(mind, [c.bos, ...ids]), vocab = (this.vocab ??= vocabOf(tok, c.vocab));
    const branch = (k: number) => { const s = mind.copy(k + 1); return async (t: number) => (await read(s, [t]))[0]; };
    for await (const w of foresee({ ids, after, vocab, say: (t) => tok.decode(t), branch })) {
      if (!w.given && !w.mark) { of++; if (w.seen) seen++; }
      job.out.event('word', w);
    }
    job.out.event('done', { seen, of, calls, seats: seats.size, ms: Math.round(performance.now() - t0), checked: talk.checked, identical: talk.identical });
  }

  /** Puts lines into kinds, a dozen at a time. All of them begin with the same words, which are read once and kept for the next list. */
  private async sort(job: Job, o: ToSort) {
    const c = this.o.c, talk = this.chamber!.talk(), t0 = performance.now(), n = o.start.length, words = o.lines.reduce((sum, l) => sum + (l?.length ?? 0), 0);
    const kept = this.contexts.take(o.start, n - 1), mind = kept ?? new Session(c, undefined, this.roomy(n));
    let calls = 0, trips = 0, next = 0;
    const go = async (s: Session, tokens: number[]) => {
      if (job.gone) throw new Error('the asker left');
      const r = await (this.together ? this.together.forward(s, tokens, talk.call) : forward(this.a, this.floor!, s, tokens, talk.call));
      countSeatCalls(this.seatCallsFor(), r.routes);
      for (const layers of r.routes) for (const l of layers) calls += l.seats.length;
      trips++;
      return r.logits;
    };
    job.reading = false;
    job.out.event('start', { lines: o.lines.length, kinds: o.names, promptTokens: words + (kept ? 0 : n) });
    if (kept) mind.truncate(n); else await go(mind, o.start);
    const room = n + Math.max(0, ...o.lines.map((l) => l?.length ?? 0)) + SPELLED;
    await Promise.all(Array.from({ length: Math.min(SORTERS, o.lines.length) }, async () => {
      for (const s = mind.copy(n, room); next < o.lines.length; s.truncate(n)) {
        const i = next++, line = o.lines[i];
        if (!line) { job.out.event('line', { i, kind: null }); continue; }
        const said = await decide(o.kinds.ways, await go(s, line), (t) => go(s, [t]));
        job.out.event('line', { i, kind: said.kind, sure: Math.round(said.sure * 1000) / 1000 });
      }
    }));
    this.contexts.put(mind);
    job.out.event('done', { ms: Math.round(performance.now() - t0), calls, trips, read: words, checked: talk.checked, identical: talk.identical });
  }

  /** Finds the typos in a text, several of its parts at a time. All of them are asked the same way, which is read once and kept. */
  private async mend(job: Job, o: ToMend) {
    const c = this.o.c, tok = this.tok!, talk = this.chamber!.talk(), t0 = performance.now(), n = o.start.length, vocab = (this.vocab ??= vocabOf(tok, c.vocab));
    const kept = this.contexts.take(o.start, n - 1), mind = kept ?? new Session(c, undefined, this.roomy(n));
    let calls = 0, trips = 0, read = 0, next = 0, fixes = 0;
    const go = async (s: Session, tokens: number[], each: boolean | number[]) => {
      if (job.gone) throw new Error('the asker left');
      const r = await (this.together ? this.together.forward(s, tokens, talk.call, each) : forward(this.a, this.floor!, s, tokens, talk.call, each));
      countSeatCalls(this.seatCallsFor(), r.routes);
      for (const layers of r.routes) for (const l of layers) calls += l.seats.length;
      trips++; read += tokens.length;
      return r;
    };
    job.reading = false;
    job.out.event('start', { parts: o.parts.length, promptTokens: (kept ? 0 : n) + o.parts.reduce((sum, p) => sum + p.rest.length + p.ids.length, 0) });
    if (kept) mind.truncate(n); else await go(mind, o.start, false);
    await Promise.all(Array.from({ length: Math.min(SORTERS, o.parts.length) }, async () => {
      while (next < o.parts.length) {
        const part = next++, { rest, ids, words } = o.parts[part], s = mind.copy(n, this.roomy(n + rest.length + ids.length * 2 + SPELLED)), ends = Array.from({ length: ids.length + 1 }, (_, i) => rest.length - 1 + i), all = (await go(s, [...rest, ...ids], ends)).after, after = ends.map((k) => all[k]);
        const at = (pos: number) => { const b = s.copy(pos); return async (id: number) => (await go(b, [id], false)).logits; };
        for await (const m of mend({ ids, after, vocab, say: (t) => tok.decode(t), spell: (t) => tok.encodeText(t), mind: { pos: () => s.pos, read: async (t) => (await go(s, t, true)).after, back: (pos) => s.truncate(pos), aside: at } })) {
          fixes++;
          const from = words[m.word].from, to = m.words ? words[m.word + m.words - 1].to : from, [front, now, end] = inside(o.text.slice(from, to), m.now);
          job.out.event('fix', { from: from + front, to: to - end, now, sure: Math.round(1000 / (1 + Math.exp(-m.margin))) / 1000 });
        }
        job.out.event('part', { part, from: words[0].from, to: words.at(-1)!.to });
      }
    }));
    this.contexts.put(mind);
    job.out.event('done', { ms: Math.round(performance.now() - t0), fixes, calls, trips, read, checked: talk.checked, identical: talk.identical });
  }

  proofCheck(seed: string, fingerprint: string) {
    const boot = this.proof.find((p) => p.seed === seed)?.fingerprint ?? null;
    const reference = this.reference?.runs.find((p) => p.seed === seed)?.fingerprint ?? null;
    return { seed, fingerprint, boot, reference, matchesBoot: boot === fingerprint, matchesReference: reference === null ? null : reference === fingerprint };
  }

  async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://floor'), bySite = url.pathname.startsWith('/site/v1/');
    if (bySite) url.pathname = url.pathname.slice(5);
    if (cors(req, res)) return;
    if (req.method === 'GET' && url.pathname === '/healthz') return json(res, 200, { ok: true, phase: this.phase });
    if (req.method === 'GET' && (url.pathname === '/v1/status' || url.pathname === '/')) return json(res, 200, this.status());
    if (req.method === 'GET' && url.pathname === '/v1/asking') return json(res, 200, this.asking());
    if (req.method === 'GET' && url.pathname === '/v1/holders') return json(res, 200, this.rounds.seated(url.searchParams.get('wallet')));
    if (req.method === 'POST' && url.pathname === '/v1/chat') return this.enqueue(req, res);
    if (req.method === 'POST' && url.pathname === '/v1/early') return this.readEarly(req, res);
    if (req.method === 'POST' && url.pathname === '/v1/go') return this.go(req, res);
    if (req.method === 'POST' && url.pathname === '/v1/foresee') return this.enqueueRead(req, res);
    if (req.method === 'POST' && url.pathname === '/v1/typos') return this.enqueueMend(req, res, bySite ? SITE_BLOCK : 0);
    // `curl -T letter.txt` sends a file as it is, and wants the text back and nothing else.
    if ((req.method === 'PUT' || req.method === 'POST') && url.pathname === '/ask/typos') return this.enqueueMend(req, res, 0, url.searchParams);
    if ((req.method === 'PUT' || req.method === 'POST') && /^\/ask\/table(\/|$)/.test(url.pathname)) return this.tableFile(req, res, url);
    if ((req.method === 'PUT' || req.method === 'POST') && /^\/ask(\/|$)/.test(url.pathname)) return this.askFile(req, res, url);
    if (req.method === 'GET' && /^\/fits(\/|$)/.test(url.pathname)) return this.fitsHere(req, res, url);
    if (req.method === 'POST' && url.pathname === '/v1/sort') return this.enqueueSort(req, res, bySite ? SITE_BLOCK : 0);
    if (req.method === 'POST' && url.pathname === '/v1/experts') return this.forHome(req, res);
    if (req.method === 'POST' && url.pathname === '/v1/sit') return this.sitDown(req, res);
    if (req.method === 'POST' && url.pathname === '/v1/sat') return this.worked(req, res);
    if (req.method === 'GET' && url.pathname === '/v1/book') return this.showBook(res);
    if (this.crowd && await crowdDoor(req, res, url.pathname, this.crowd)) return;
    if (await paceDoor(req, res, url.pathname, this.pace)) return;
    if (await roomDoor(req, res, url, this.rooms)) return;
    if (req.method === 'GET' && STEP.test(url.pathname)) { res.writeHead(204, { 'cache-control': 'no-store' }); return void res.end(); }
    if (req.method === 'GET' && /^\/ask(\/|$)/.test(url.pathname)) return this.terminal(req, res, url);
    if (this.telegram && url.pathname === '/telegram') return this.telegram.take(req, res);
    if (url.pathname === '/mcp') return mcp(req, res, this.agents ??= this.forAgents());
    const [owner, id] = this.o.c.repo.split('/');
    if (this.till && await payDoor(req, res, url.pathname, { till: this.till, id, experts: this.o.c.experts, take: (ask) => this.takeApp(ask, true), looked: () => this.lookedAt() })) return;
    if (req.method === 'GET' && url.pathname === '/v1/key') return this.showKey(req, res);
    if (await openAi(req, res, url.pathname, { id, owner, since: this.started, take: (ask, key) => this.takeApp(ask, false, key) }, bySite ? SITE_BLOCK : 0)) return;
    return json(res, 404, { error: 'not found' });
  }

  /** What is left of a holder's share today. */
  private showKey(req: IncomingMessage, res: ServerResponse) {
    try {
      const pass = this.lane.read(req.headers.authorization);
      if (!pass) throw new Refused('send your seat key as "Authorization: Bearer qrm_…"', 401, 'invalid_api_key');
      return json(res, 200, { model: this.o.c.repo.split('/')[1], ...this.lane.view(pass) });
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return json(res, e.status, refusal(e));
    }
  }

  private refusal(ahead = false): Refused | null {
    if (this.phase !== 'ready') return new Refused(`the chamber is ${this.phase}: ${this.step}`, 503, 'not_ready');
    if (!ahead && this.queue.filter((j) => !j.from).length >= MAX_QUEUE) return new Refused('the chamber is busy; try again in a minute', 429, 'busy');
    return null;
  }

  /**
   * A question from an app that speaks OpenAI's format. At most six of them are in line at a time. One that will be paid for
   * waits with the people on the page, and one with a seat's key goes before everybody while its share of the day lasts.
   */
  private takeApp(ask: Ask, paid = false, key?: string) {
    const pass = this.lane.read(key), ahead = !!pass && this.lane.ahead(pass), no = this.refusal(ahead), all = [...this.active, ...this.queue];
    if (no) throw no;
    if (paid && all.filter((j) => j.paid).length >= MAX_PAID) throw new Refused('four answers are being made for others who pay; try again in a moment', 429, 'busy');
    if (ahead && this.lane.full(pass, all)) throw new Refused('two of your questions are being answered already; ask again when one is done', 429, 'busy');
    if (!paid && !ahead && all.filter((j) => j.app && !j.from).length >= MAX_APPS) throw new Refused('six apps are already in line; try again in a moment', 429, 'busy');
    const job = { messages: ask.turns.map(({ role, content }): Msg => { if (role === 'tool') throw new Refused('this model reads no tools', 400, null, 'messages'); return { role, content }; }), proof: null, topP: ask.topP ?? TOP_P, ...asked(ask.most, ask.temperature, ask.seed, !!ask.form), ...(ask.form && { form: ask.form }), ...(paid && { window: A_PAGE }) };
    try {
      this.promptFor(job);
      this.penFor(job);
    } catch (e) {
      throw new Refused((e as Error).message, 400, 'context_length_exceeded', 'messages');
    }
    return (out: Out) => this.join({ ...job, out: pass ? this.lane.count(pass, out) : out, gone: false, ...(paid ? { paid } : ahead ? { seat: pass.who } : { app: true }) });
  }

  /** Holders look at an answer while it is being said and are done a moment after it. A quiet one is not waited for. */
  private async lookedAt() {
    let t: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.house?.look.done(), new Promise<void>((r) => { t = setTimeout(r, LOOKED_MS); })]);
    clearTimeout(t);
  }

  private agents: Agents | null = null;

  /** The same floor for an agent that speaks MCP. Its questions wait in line like those of any other app. */
  private forAgents(): Agents {
    const c = this.o.c;
    return agents({
      model: c.name, layers: c.layers, experts: c.experts, topK: c.topK, machines: () => this.chamber?.machines.length ?? this.o.seatUrls.length, calls: () => this.seatCallsFor(),
      ask: (messages, most, temperature, out) => {
        try {
          return this.takeApp({ turns: messages, most, temperature })(out);
        } catch (e) {
          throw new Sorry((e as Error).message);
        }
      },
      held: () => this.heldSeats(),
    }, '1.0.0', process.env.GLM_FLASH_URL ? { url: process.env.GLM_FLASH_URL.replace(/\/$/, ''), model: 'GLM-4.7-Flash', seats: 2944 } : undefined);
  }

  /** `curl https://…/fits/16`: how much of GLM-5.2 so much memory could hold, drawn (fits.ts). Somebody who opens it goes to the page that adds friends. */
  private fitsHere(req: IncomingMessage, res: ServerResponse, url: URL) {
    let said = '';
    try { said = decodeURIComponent(url.pathname.slice('/fits'.length).replace(/^\/|\/$/g, '')); } catch { /* said wrong: how to say it */ }
    const gb = sizesIn(said);
    if (req.headers['sec-fetch-mode'] || req.headers.accept?.includes('text/html')) {
      res.writeHead(302, { location: `https://quorumchamber.com/together/${gb ? `#${gb.map(Math.round).join('~')}` : ''}`, 'cache-control': 'no-store' });
      return void res.end();
    }
    asText(res, said && !gb ? 400 : 200, gb ? `${fitsSays(gb)}\n` : HOW_FITS);
  }

  /** A question from somebody's terminal, answered as a drawing. Browsers and whatever follows links for them go to the page instead. */
  private terminal(req: IncomingMessage, res: ServerResponse, url: URL) {
    // Our own command is a program too, but Node's fetch says it is a page.
    const ours = /^quorum\//.test(req.headers['user-agent'] ?? '');
    if (!ours && (req.headers['sec-fetch-mode'] || req.headers.accept?.includes('text/html'))) {
      res.writeHead(302, { location: 'https://quorumchamber.com/live/', 'cache-control': 'no-store' });
      return void res.end();
    }
    const say = (status: number, s: string) => { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end(s); };
    const q = questionIn(url.pathname, url.searchParams), no = this.refusal();
    if (!q) return say(200, HOW);
    if (no) return say(no.status, `\n  ${no.message}\n\n`);
    if ([...this.active, ...this.queue].filter((j) => j.from === 'terminal').length >= MAX_TERMINALS) return say(429, '\n  Forty people are already asking from a terminal. Try again in a minute.\n\n');
    const job = { messages: [{ role: 'user' as const, content: q }], proof: null, topP: TOP_P, ...asked(MOST_WORDS, undefined, undefined) };
    try {
      this.promptFor(job);
    } catch (e) {
      return say(400, `\n  ${(e as Error).message}\n\n`);
    }
    // Named an event stream because what stands between us and the terminal holds plain text back until there is a page of it.
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    // It also keeps the first ten kilobytes or so of any answer until they are full, and "2 in line before you" is forty bytes.
    // These say "plain text from here" over and over, which a terminal obeys without showing anything.
    res.write('\x1b[0m'.repeat(4096));
    const leave = this.join({ ...job, out: termOut(res, this.o.c, ours), gone: false, app: true, from: 'terminal', ...(/quorum-check/.test(req.headers['user-agent'] ?? '') && { test: true }) });
    res.on('close', () => { if (!res.writableFinished) leave(); });
  }

  /** What the bot needs. A model of another size than the demo's has nobody's measurements to find a seat with. */
  private forTelegram(): TgRoom {
    const c = this.o.c, usual = c.layers === LAYERS && c.experts === EXPERTS ? usualCalls() : null;
    return {
      model: c.name, layers: c.layers, experts: c.experts, topK: c.topK, held: () => this.heldSeats(),
      pick: (calls) => usual && pick(calls, usual),
      ask: ({ turns, most, temperature, seed }, out) => {
        const no = this.refusal();
        if (no) throw no;
        if ([...this.active, ...this.queue].filter((j) => j.from === 'telegram').length >= MAX_TELEGRAM) throw new Refused('eight people are already in line from Telegram', 429, 'busy');
        const job = { messages: turns, proof: null, topP: TOP_P, ...asked(most, temperature, seed) };
        this.promptFor(job);
        return this.join({ ...job, out, gone: false, app: true, from: 'telegram' });
      },
    };
  }

  /** Seats that have a holder on Solana, or null when nobody looks. */
  private heldSeats(): ReadonlySet<number> | null {
    const who = this.rounds.seated(null);
    return who && new Set(who.holders.filter((h) => h.state !== 'short').flatMap(({ map }) => {
      const bits = Buffer.from(map, 'base64');
      return Array.from({ length: seatCount(this.o.c) }, (_, i) => i).filter((i) => bits[i >> 3] & (1 << (i & 7)));
    }));
  }

  /** Puts a job in line, holders' apps first and other apps last, and gives back what takes it out again. */
  private counted() {
    if (this.talking > this.crowded.most) this.crowded = { most: this.talking, at: new Date().toISOString() };
  }

  private join(job: Job): () => void {
    if (this.talking >= CROWD && !job.seat && !job.paid) job.maxNew = Math.min(job.maxNew, job.form ? 2 * IN_A_CROWD : IN_A_CROWD);
    const next = this.queue.findIndex((j) => (job.seat ? !j.seat : j.app));
    const at = job.app || next < 0 ? this.queue.length : next;
    this.queue.splice(at, 0, job);
    this.counted();
    job.out.event('queue', { position: at === 0 && this.fits(job) ? 0 : at + 1 });
    this.pump();
    return () => {
      job.gone = true;
      this.queue = this.queue.filter((j) => j !== job);
    };
  }

  private async enqueue(req: IncomingMessage, res: ServerResponse) {
    const pass = this.lane.known(req.headers.authorization), ahead = !!pass && this.lane.ahead(pass) && !this.lane.full(pass, [...this.active, ...this.queue]);
    const no = this.refusal(ahead);
    if (no) return json(res, no.status, { error: no.message });
    let body: { messages?: Msg[]; prompt?: string; maxTokens?: number; temperature?: number; seed?: string; proof?: string; empty?: string; own?: unknown; early?: unknown; soon?: unknown; fresh?: unknown; form?: unknown };
    try {
      body = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8'));
    } catch {
      return json(res, 400, { error: 'body must be JSON: {messages:[{role,content}]} or {prompt}' });
    }
    let empty: Uint8Array | undefined, own: number[] | undefined, form: Filled | undefined;
    try {
      if (body.form !== undefined) form = readForm({ type: 'json_schema', json_schema: { schema: body.form } });
      if (body.empty !== undefined) empty = roomFrom(this.o.c, body.empty);
      own = ownFrom(this.o.c, body.own);
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
    const proof = typeof body.proof === 'string' ? PROOF_PROMPTS.find((p) => p.seed === body.proof) ?? null : null;
    if (body.proof !== undefined && !proof) return json(res, 400, { error: `unknown proof; one of ${PROOF_PROMPTS.map((p) => p.seed).join(', ')}` });
    if (proof) body = { prompt: proof.prompt, maxTokens: proof.maxNew, temperature: proof.temperature, seed: proof.seed };
    const messages: Msg[] = Array.isArray(body.messages)
      ? turnsOf(body.messages)
      : typeof body.prompt === 'string' ? [{ role: 'user', content: body.prompt.slice(0, MOST_LETTERS) }] : [];
    if (!messages.length || messages[messages.length - 1].role !== 'user') return json(res, 400, { error: 'the last message must be from the user' });
    // One it can't read is refused, never taken for a question somebody asked.
    if (body.soon !== undefined && (proof || typeof body.soon !== 'string' || !EARLY_ID.test(body.soon))) return json(res, 400, { error: 'soon must be 8 to 32 small letters and digits' });
    const soon = body.soon as string | undefined;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    if (soon) {
      for (const j of this.active) if (j.soon === soon && !j.went) j.gone = true;
      // Only while nobody else wants anything: people who asked never wait for somebody who hasn't.
      if (this.active.some((j) => !j.gone) || this.queue.length || this.early.going) { sseOut(res).event('busy', {}); return void res.end(); }
    }
    const leave = this.join({ messages, topP: proof?.topP ?? TOP_P, ...asked(body.maxTokens, body.temperature, body.seed, !!form), ...(form && !proof && { form }), proof: proof?.seed ?? null, out: pass ? this.lane.count(pass, sseOut(res)) : sseOut(res), gone: false, ...(/quorum-check/.test(req.headers['user-agent'] ?? '') && { test: true }), ...(own && !proof ? { own } : {}), ...(empty && !proof ? { empty } : {}), ...(typeof body.early === 'string' && { early: body.early }), ...(soon && { soon }), ...(body.fresh === true && !empty && { fresh: true }), ...(ahead ? { seat: pass.who, seats: pass.seats } : {}) });
    const given = soon ? setTimeout(() => { if (this.active.some((j) => j.soon === soon && !j.went && !j.gone)) { leave(); res.end(); } }, SOON_MS) : undefined;
    res.on('close', () => { clearTimeout(given); if (!res.writableFinished) leave(); });
  }

  /** {id}: whoever this answer was begun for has pressed Ask. */
  private async go(req: IncomingMessage, res: ServerResponse) {
    let id: unknown;
    try { id = (JSON.parse((await readBody(req, 1024)).toString('utf8')) as { id?: unknown }).id; } catch { /* told below */ }
    if (typeof id !== 'string' || !EARLY_ID.test(id)) return json(res, 400, { error: 'body must be JSON: {id}' });
    const job = this.active.find((j) => j.soon === id && !j.gone);
    if (job) { job.went = true; this.counted(); }
    json(res, 200, { going: !!job });
  }

  /** The tokens a chat starts with whatever is still added to its last message. That one's last word may yet grow, unless a space follows it. */
  private sureOf(messages: Msg[], maxNew: number): number[] {
    const last = messages[messages.length - 1], sure = last.content.slice(0, Math.max(0, last.content.search(/\s\S*$/))).trimEnd();
    if (!sure) return [];
    const [a, b] = [' A', '\nZ'].map((next) => this.promptFor({ messages: [...messages.slice(0, -1), { role: 'user', content: sure + next }], proof: null, maxNew }));
    return a.slice(0, shared(a, b));
  }

  /** {id, messages, maxTokens}: a chat whose last message is still being written, and how long its answer may be. It is read as far as it goes, and /v1/chat with `early: id` starts from there. */
  private async readEarly(req: IncomingMessage, res: ServerResponse) {
    if (this.phase !== 'ready') return json(res, 503, { error: `the chamber is ${this.phase}: ${this.step}` });
    let ids: number[], id: string;
    try {
      const b = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8')) as { id?: unknown; messages?: Msg[]; maxTokens?: unknown };
      const messages = Array.isArray(b.messages) ? turnsOf(b.messages) : [];
      if (typeof b.id !== 'string' || !EARLY_ID.test(b.id) || messages.at(-1)?.role !== 'user') return json(res, 400, { error: 'body must be JSON: {id, messages}, the last message from the user' });
      id = b.id;
      ids = this.sureOf(messages, asked(b.maxTokens, 0, '').maxNew);
    } catch (e) {
      return json(res, 400, { error: e instanceof TooLong ? e.message : 'body must be JSON: {id, messages}' });
    }
    if (!ids.length || ids.length > this.left) return json(res, 200, { got: 0, of: ids.length });
    this.contexts.leave(Math.max(0, this.left - ids.length));
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const out = sseOut(res), all = await this.early.read(id, ids, (got, part) => out.event('read', { got, of: ids.length, ...(part && { heat: heat(this.o.c, part) }) }), () => res.destroyed);
    out.event('done', { all });
    out.end();
  }

  /** {text}: a sentence of two words or more. */
  private async enqueueRead(req: IncomingMessage, res: ServerResponse) {
    const no = this.refusal();
    if (no) return json(res, no.status, { error: no.message });
    let text = '';
    try {
      text = String((JSON.parse((await readBody(req, 16 * 1024)).toString('utf8')) as { text?: unknown }).text ?? '').trim().replace(/\s+/g, ' ');
    } catch {
      return json(res, 400, { error: 'body must be JSON: {text}' });
    }
    const read = this.tok!.encodeText(text);
    if (!text.includes(' ')) return json(res, 400, { error: 'write at least two words' });
    if (read.length > MOST_READ) return json(res, 400, { error: `that is ${read.length} tokens; keep it under ${MOST_READ}` });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const leave = this.join({ messages: [], topP: TOP_P, ...asked(1, 0, ''), proof: null, out: sseOut(res), gone: false, read });
    res.on('close', () => { if (!res.writableFinished) leave(); });
  }

  /** {kinds, lines}: up to a hundred short texts and the names of the kinds they may be. With `stream: false` everything comes at once, as one piece of JSON. */
  private async enqueueSort(req: IncomingMessage, res: ServerResponse, fill = 0) {
    const pass = this.lane.known(req.headers.authorization), ahead = !!pass && this.lane.ahead(pass) && !this.lane.full(pass, [...this.active, ...this.queue]), no = this.refusal(ahead);
    if (no) return json(res, no.status, { error: no.message });
    let body: { kinds?: unknown; lines?: unknown; stream?: unknown; test?: unknown };
    try {
      body = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8'));
    } catch {
      return json(res, 400, { error: 'body must be JSON: {kinds: [names], lines: [texts]}' });
    }
    const asks = sortingOf(body), tok = this.tok!;
    if (typeof asks === 'string') return json(res, 400, { error: asks });
    if (this.queue.filter((j) => j.sort || j.mend).length >= MAX_SORTS) return json(res, 429, { error: 'four lists are waiting already; try again in a moment' });
    let kinds: Kinds;
    try {
      kinds = kindsOf(asks.kinds.map((k) => tok.encodeText(spelledOut(k))));
    } catch {
      return json(res, 400, { error: 'two kinds have names this model can’t tell apart' });
    }
    const { ask, reply } = asking(asks.kinds), head = chatIds(tok, this.o.c, [{ role: 'user', content: ask }]), idsOf = (line: string) => [...head, ...tok.encodeText(reply + line + KIND), ...kinds.lead];
    // A first word may melt into the blank before it, so what all of them share is looked up and not assumed.
    const all = asks.lines.map((l) => (l ? idsOf(l) : null)), a = idsOf('A'), start = a.slice(0, Math.min(...[idsOf('9'), ...all].map((ids) => (ids ? shared(a, ids) : a.length))));
    const sort: ToSort = { start, kinds, names: asks.kinds, lines: all.map((ids) => ids?.slice(start.length) ?? null) }, longest = start.length + Math.max(0, ...sort.lines.map((l) => l?.length ?? 0)) + SPELLED;
    const whole = body.stream === false, out = whole ? this.atOnceOut(res, asks.kinds) : sseOut(res, fill);
    if (!whole) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const leave = this.join({ messages: [], topP: TOP_P, ...asked(1, 0, ''), proof: null, out: pass ? this.lane.count(pass, out) : out, gone: false, sort, fills: start.length + Math.min(SORTERS, sort.lines.length) * longest, ...(ahead ? { seat: pass.who, seats: pass.seats } : whole ? { app: true } : {}), ...(body.test === true && { test: true }) });
    res.on('close', () => { if (!res.writableFinished) leave(); });
  }

  /** {text}: says where the typos are and what belongs there. With `stream: false` as one piece of JSON, with the text put right. */
  private async enqueueMend(req: IncomingMessage, res: ServerResponse, fill = 0, file?: URLSearchParams) {
    const say = (status: number, error: string) => (file ? asText(res, status, `${error}\n`) : json(res, status, { error }));
    const pass = this.lane.known(req.headers.authorization), ahead = !!pass && this.lane.ahead(pass) && !this.lane.full(pass, [...this.active, ...this.queue]), no = this.refusal(ahead);
    if (no) return say(no.status, no.message);
    let body: { text?: unknown; stream?: unknown; test?: unknown };
    try {
      const sent = (await readBody(req, 64 * 1024)).toString('utf8');
      body = file ? { text: sent, stream: false, test: file.has('test') } : JSON.parse(sent);
    } catch {
      return say(400, file ? 'a text can be up to 64 KB' : 'body must be JSON: {text}');
    }
    const text = typeof body?.text === 'string' ? body.text : '', tok = this.tok!, vocab = (this.vocab ??= vocabOf(tok, this.o.c.vocab));
    if (!text.trim()) return say(400, file ? 'send a text: curl -T letter.txt https://quorumchamber.com/ask/typos' : 'body must be JSON: {text}');
    if (text.length > LETTERS) return say(400, `a text can be up to ${LETTERS} letters, and this one has ${text.length}`);
    if (this.queue.filter((j) => j.sort || j.mend).length >= MAX_SORTS) return say(429, 'four are waiting already; try again in a moment');
    const idsOf = (t: string) => chatIds(tok, this.o.c, [{ role: 'user', content: ASK + t }]), a = idsOf('A'), some = stretches(text).map((p) => ({ ...p, all: idsOf(p.text) }));
    const start = a.slice(0, Math.min(shared(a, idsOf('9')), ...some.map((p) => shared(a, p.all))));
    // A sentence whose words the tokens don't show one by one is left as it is.
    const parts = some.map((p) => ({ rest: p.all.slice(start.length), ids: tok.encodeText(p.text), words: p.words })).filter((p) => wordsIn(p.ids, vocab).length === p.words.length);
    const whole = body.stream === false, out = whole ? this.mendedOut(res, text, file) : sseOut(res, fill), longest = start.length + SPELLED + Math.max(0, ...parts.map((p) => p.rest.length + 2 * p.ids.length));
    if (!whole) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const leave = this.join({ messages: [], topP: TOP_P, ...asked(1, 0, ''), proof: null, out: pass ? this.lane.count(pass, out) : out, gone: false, mend: { text, start, parts }, fills: start.length + Math.min(SORTERS, parts.length) * longest, ...(ahead ? { seat: pass.who, seats: pass.seats } : whole ? { app: true } : {}), ...(body.test === true && { test: true }) });
    res.on('close', () => { if (!res.writableFinished) leave(); });
  }

  /**
   * `curl -T note.txt https://…/ask/table/invoice,client,total` gives the table back, and `.csv` at the end the same for a spreadsheet.
   * It is asked for the way /table/ does it (table.ts): in parts, three at a time, and once more about what a part left out.
   */
  private async tableFile(req: IncomingMessage, res: ServerResponse, url: URL) {
    const say = (status: number, s: string) => asText(res, status, `${s}\n`), how = 'curl -T note.txt https://quorumchamber.com/ask/table/invoice,client,total';
    let given: string;
    try { given = decodeURIComponent(url.pathname.slice('/ask/table'.length).replace(/^\//, '').replace(/\+/g, ' ')); } catch { return say(400, `the names of the columns can't be read. Like this: ${how}`); }
    const file = /\.csv$/i.test(given), columns = named(given.replace(/\.csv$/i, '').split(',').map((c) => c.trim().slice(0, COLUMN))), no = this.refusal();
    if (no) return say(no.status, no.message);
    let text: string;
    try { text = (await readBody(req, 64 * 1024)).toString('utf8').replace(/^\uFEFF/, ''); } catch { return say(400, 'a note can be up to 64 KB'); }
    if (!columns.length) return say(400, `name the columns after /ask/table/, with commas. Like this: ${how}`);
    if (columns.length > MOST_COLUMNS) return say(400, `a table can have up to ${MOST_COLUMNS} columns, and this one has ${columns.length}`);
    if (!text.trim()) return say(400, `send a note: ${how}`);
    if (text.length > LONGEST) return say(400, `a note can be up to ${LONGEST} letters, and this one has ${text.length}`);
    if (this.tables >= MAX_TABLES) return say(429, 'two tables are being made already; try again in a moment');
    const parts = partsOf(text), leaves = new Set<() => void>(), test = url.searchParams.has('test') || /quorum-check/.test(req.headers['user-agent'] ?? '');
    let gone = false;
    res.on('close', () => { if (!res.writableFinished) { gone = true; leaves.forEach((leave) => leave()); } });
    const ask = (part: Part) => new Promise<void>((done, fail) => {
      if (gone) return fail(new Error('gone'));
      const { messages, form, maxTokens } = askOf(part.text.trim(), columns, part.rest), broke = { why: 'this table stopped before its end; please send it again' as string | null };
      let leave = () => {}, ended = false;
      const out = this.join({
        messages, proof: null, topP: TOP_P, ...asked(maxTokens, 0, undefined, true), form: readForm({ type: 'json_schema', json_schema: { schema: form } }), gone: false, app: true, ...(test && { test }),
        out: {
          event: (name, data) => {
            const { text = '', message = '' } = data as { text?: string; message?: string };
            if (name === 'token' && !ended) {
              part.said += text;
              // What it begins to make up isn't waited for.
              if (text.includes('{') && over(part)) { ended = true; done(); leave(); }
            } else if (name === 'error') broke.why = message;
            else if (name === 'done') broke.why = null;
          },
          end: () => { leaves.delete(leave); if (broke.why) fail(new Error(broke.why)); else done(); },
        },
      });
      // One that leaves while it is in line is never told that it is over, so its place is given back here.
      leave = () => { leaves.delete(leave); out(); fail(new Error('gone')); };
      leaves.add(leave);
      if (gone) leave();
    });
    this.tables++;
    try {
      await askAll(parts, ask);
    } catch (e) {
      leaves.forEach((leave) => leave());
      return gone ? undefined : say(503, (e as Error).message);
    } finally {
      this.tables--;
    }
    const rows = tableOf(parts), cells = rows.map((r) => r.cells);
    if (!rows.length) return say(200, 'nothing in this note fits those columns');
    asText(res, 200, file ? csv(columns, cells) : grid(columns, cells, (i, j) => !rows[i].cuts[j]));
  }

  /** `curl -T report.txt https://…/ask/who+signed+it` answers from the file, however long it is, and without a question says what is in it (file.ts). */
  private async askFile(req: IncomingMessage, res: ServerResponse, url: URL) {
    const say = (status: number, s: string) => asText(res, status, `\n${s.split('\n').map((l) => (l ? `  ${l}` : l)).join('\n')}\n\n`), no = this.refusal();
    if (no) return say(no.status, no.message);
    if (this.files >= MAX_FILES) return say(429, 'Eight files are being asked about already. Try again in a moment.');
    this.files++;
    // One that leaves while it is in line is never told that it is over, so its place is given back here.
    let gone = false, leave = () => {};
    res.on('close', () => { if (!res.writableFinished) { gone = true; leave(); } });
    try {
      const { body, more } = await beginning(req), page = fileOf(body, more), q = isName(url.pathname) ? '' : questionIn(url.pathname, url.searchParams), test = url.searchParams.has('test') || /quorum-check/.test(req.headers['user-agent'] ?? '');
      if (typeof page === 'string') return say(400, page);
      const t0 = performance.now(), answer = (job: Pick<Job, 'messages' | 'proof' | 'topP' | 'maxNew' | 'temperature' | 'seed' | 'form'>) => new Promise<string>((done, fail) => {
        let text = '', why: string | null = 'this answer stopped before its end; please ask again';
        const out = this.join({ ...job, gone: false, app: true, from: 'terminal', ...(test && { test }), out: {
          event: (name, data) => { if (name === 'token') text += (data as { text: string }).text; else if (name === 'error') why = (data as { message: string }).message; else if (name === 'done') why = null; },
          end: () => (why ? fail(new Error(why)) : done(text)),
        } });
        leave = () => { out(); fail(new Error('gone')); };
        if (gone) leave();
      });
      const manual = q ? manualOf(body.toString('utf8')) : null, task = manual ? taskIn(manual, q) : '', near = manual && task ? closest(manual, task) : [];
      if (manual && near.length > 1) {
        const { content, form } = manualAsk(manual, task, near), said = await answer({ messages: [{ role: 'user', content }], proof: null, topP: TOP_P, ...asked(40, 0, undefined, true), form: readForm({ type: 'json_schema', json_schema: { schema: form } }) });
        return asText(res, 200, manualSays(manual, near, pickedIn(near, said) ?? near[0], performance.now() - t0));
      }
      const { ask, content, read } = askedOf(page, q), job = { messages: [{ role: 'user' as const, content }], proof: null, topP: TOP_P, ...asked(ANSWERS, 0, undefined) };
      this.promptFor(job);
      const said = await answer(job);
      asText(res, 200, answered(page, ask, read, said || 'It read that and chose to say nothing. Ask it something else.', performance.now() - t0));
    } catch (e) {
      if (!gone && !res.headersSent) say(e instanceof TooLong ? 400 : 503, (e as Error).message);
    } finally {
      this.files--;
    }
  }

  /** The typos of a text as one answer: {text, fixes: [{from, to, was, now, sure}]}, in the order they stand in the text. */
  private mendedOut(res: ServerResponse, text: string, file?: URLSearchParams): Out {
    const fixes: { from: number; to: number; now: string; sure: number }[] = [];
    let error: string | null = 'this text stopped before its end; please send it again', done: object = {};
    return {
      event: (name, data) => {
        if (name === 'fix') fixes.push(data as (typeof fixes)[number]);
        else if (name === 'error') error = (data as { message: string }).message;
        else if (name === 'done') { error = null; done = data as object; }
      },
      end: () => {
        fixes.sort((a, b) => a.from - b.from);
        if (file) return error ? asText(res, 503, `${error}\n`) : asText(res, 200, (file.has('show') ? crossedOut : mended)(text, fixes.map((f) => ({ ...f, now: plain(/’/.test(text) ? f.now.replace(/'/g, '’') : f.now) }))));
        return error ? json(res, 503, { error }) : json(res, 200, { model: this.o.c.repo.split('/')[1], text: mended(text, fixes), ...done, fixes: fixes.map(({ from, to, now, sure }) => ({ from, to, was: text.slice(from, to), now, sure })) });
      },
    };
  }

  /** The kinds of a list as one answer: {lines: [{kind, sure}]}, in the order the lines came. */
  private atOnceOut(res: ServerResponse, kinds: string[]): Out {
    const lines: { kind: string | null; sure?: number }[] = [];
    let error: string | null = 'this list stopped before its end; please send it again', done: object = {};
    return {
      event: (name, data) => {
        const d = data as { i: number; kind: number | null; sure?: number; message: string };
        if (name === 'line') lines[d.i] = { kind: d.kind === null ? null : kinds[d.kind], ...(d.sure !== undefined && { sure: d.sure }) };
        else if (name === 'error') error = d.message;
        else if (name === 'done') { error = null; done = data as object; }
      },
      end: () => (error ? json(res, 503, { error }) : json(res, 200, { model: this.o.c.repo.split('/')[1], lines, ...done })),
    };
  }

  /** {seat?}: reads the book to somebody and sends them the calls of that seat, for as long as they stay. */
  private async sitDown(req: IncomingMessage, res: ServerResponse) {
    if (!this.guests) return json(res, 503, { error: 'nobody is reading here right now' });
    let seats: unknown[], count: unknown, computer: unknown, look: unknown, by: unknown, test: unknown;
    try {
      const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { seat?: unknown; seats?: unknown; count?: unknown; computer?: unknown; look?: unknown; by?: unknown; test?: unknown };
      ({ count = 1, computer, look, by, test } = b);
      seats = Array.isArray(b.seats) ? b.seats : b.seat === undefined || b.seat === null ? [] : [b.seat];
    } catch {
      return json(res, 400, { error: 'body must be JSON: {seat}, {seats} or {count}' });
    }
    if (this.guests.full(look === true)) return json(res, 429, { error: 'every guest chair is taken; try again in a few minutes' });
    if (seats.length > MOST_SEATS || !(Number.isInteger(count) && (count as number) >= 1 && (count as number) <= MOST_SEATS)) return json(res, 400, { error: `a guest takes 1 to ${MOST_SEATS} seats` });
    const none = seats.find((s) => !(Number.isInteger(s) && (s as number) >= 0 && (s as number) < seatCount(this.o.c)));
    if (none !== undefined) return json(res, 400, { error: `there is no seat ${String(none).slice(0, 20)}` });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const leave = this.guests.join(sseOut(res), { seats: seats as number[], count: count as number, computer: computer === true, look: look === true, test: test === true, ...(Number.isInteger(by) && { by: by as number }) });
    res.on('close', leave);
  }

  /** {id, got: [[call, fingerprint], …]}: what a guest worked out. */
  private async worked(req: IncomingMessage, res: ServerResponse) {
    let body: { id?: unknown; got?: unknown };
    try {
      body = JSON.parse((await readBody(req, 32 * 1024)).toString('utf8'));
    } catch {
      return json(res, 400, { error: 'body must be JSON: {id, got}' });
    }
    const got = Array.isArray(body?.got) ? body.got.filter((g): g is [number, string] => Array.isArray(g) && typeof g[0] === 'number' && typeof g[1] === 'string') : [];
    const so = this.guests?.take(String(body?.id), got);
    return so ? json(res, 200, so) : json(res, 404, { error: 'you are not sitting here' });
  }

  /** The whole book: for each word the seat that first worked on it plus one, two bytes with the low one first, 0 for nobody. */
  private showBook(res: ServerResponse) {
    if (!this.guests) return json(res, 503, { error: 'nobody is reading here right now' });
    const b = this.guests.mural.bytes();
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': b.length, 'cache-control': 'public, max-age=5' });
    res.end(b);
  }

  private server: Server | null = null;

  listen(): Promise<string> {
    const server = (this.server = createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        if (!res.headersSent) json(res, 500, { error: (e as Error).message });
        else res.end();
      });
    }));
    server.keepAliveTimeout = 65_000;
    server.requestTimeout = 0;
    return new Promise((r) => server.listen(this.o.port, this.o.host, () => r(`http://${this.o.host}:${(server.address() as AddressInfo).port}`)));
  }

  close(): Promise<void> {
    if (this.reading) clearInterval(this.reading);
    if (this.clock) clearInterval(this.clock);
    this.rounds.close();
    this.rooms.close();
    this.guests?.close();
    this.chamber?.close();
    this.server?.closeAllConnections();
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}

const to = (ms?: number | null) => (ms == null ? null : Math.round(ms * 100) / 100);

function machineView(ch: Chamber, m: Machine) {
  return {
    index: m.index, label: m.label, node: m.node.toBase58(), seats: m.seats.size, calls: m.calls.toString(),
    owedMicro: ch.owed(m).toString(), paidMicro: m.paid.toString(), avgMs: m.requests ? Math.round((m.ms / m.requests) * 10) / 10 : null, tripMs: to(ch.trip(m)), workMs: to(m.work?.ms), bad: m.bad ?? null,
  };
}

function heat(c: MoeConfig, routes: Route[][]): number[] {
  const h = new Array<number>(c.layers * c.experts).fill(0);
  for (const tok of routes) for (const r of tok) for (const s of r.seats) h[s]++;
  return h;
}

export const shortHash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);
