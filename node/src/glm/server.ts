// GLM-5.2 or GLM-5.4 as a service: messages in, words out as they come, with the seats every word called and who answered them.
// Several conversations at once: a word waits for seats 75 times, and while one waits another is worked on. Each keeps
// what it has read in memory, so all of them together may hold only so many tokens.
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { PoolOptions, SeatPool, SwarmEvent } from '../floor/pool.ts';
import { cors, json, openEarly, readBody, sseOut, type Out } from '../http.ts';
import { Alphabet, Pen, Source, askedFor, type Letters } from '../form.ts';
import { SITE_BLOCK, openAi, readForm, refusal, Refused, type Filled, type Tools } from '../openai.ts';
import type { Rounds } from '../real/second.ts';
import { SeatLane, type Held } from '../seat/key.ts';
import { ofUs } from '../real/ofUs.ts';
import { GLM52, GLM54, GLM_STOPS, chatTokens, introTokens, mark, openers, type Speech, type Turn, type Words } from './chat.ts';
import { AHEAD, Ahead } from '../ahead.ts';
import { Filling, GIVEN } from './filling.ts';
import { Kept } from './kept.ts';
import { READ, startsWith, talkBytes, tokenBytes, type Begun, type LiveGlm } from './live.ts';
import type { GlmRuntime } from './runtime.ts';

export type GlmServerOptions = {
  live: LiveGlm;
  /** Its tokenizer. One that knows the letters of every token can fill in forms. */
  words: Words & Partial<Letters>;
  pool: Omit<PoolOptions<GlmRuntime>, 'wire' | 'onEvent'>;
  /** The pool's machines are all our own, so the intro may be read with their seats too. */
  ours?: boolean;
  /** What the model is told about itself when somebody asks about it or about us. */
  intro?: string;
  stops?: number[];
  /** How it is spoken to; left out, the model's own shape says which of the two it is. */
  speech?: Speech;
  /** The longest conversation, in tokens, that is read. */
  longest?: number;
  /** After a conversation is over and paid for. */
  onAnswered?: () => void;
  /** People who may wait. */
  queue?: number;
  /** Conversations answered at once. */
  atOnce?: number;
  /** Words tried in one pass when the conversation repeats itself; 0 tries none. */
  ahead?: number;
  /** Tokens those may hold together, `tokenBytes` each; one conversation is always let in. What they leave free holds the ones before. */
  together?: number;
  /** Whether a conversation is kept for ten minutes, so the next question goes on from it. */
  keep?: boolean;
  /** Holders who look again at what this machine answered, and are paid for it. The pool then has no holders of its own. */
  rounds?: Rounds<GlmRuntime>;
  /** Tokens this machine can read and write in a day, dealt out over the seats for the apps of whoever holds them (seat/key.ts). */
  tokensADay?: number;
};
/** Who answered what since the last word: the holder's label and seats, or no label for this machine's own. */
type Heard = { by: string | null; seats: number[] };
type Job = {
  ids: number[]; most: number;
  /** How many of its tokens had been read before, and whether every one since was worked out by our own seats. */
  known: number; sure: boolean;
  /** Tokens there is room for in the memory it took over from an earlier one. */
  room?: number;
  /** Its answer is out, and its memory counts among the kept. */
  over?: boolean;
  out: Out; gone: boolean; said: number[];
  pool: SeatPool<GlmRuntime>; heard: Heard[];
  /** Turns the words of the answer into text. */
  text: (id: number) => string;
  /** The form its answer is written into, and the first tokens of that, which are read with the question. */
  form?: Filling; lead: number[];
  /** The wallet whose seats let this one go first. */
  seat?: string;
};

const ROLES = ['system', 'user', 'assistant'], AT_ONCE = 4;
/** The longest answers, in tokens. Much of a form is written without asking the model, so it may be longer. */
const NEW = 160, FORM = 480, THOUGHT = 480;
/** The longest answer for a holder's app, in tokens. */
const HOLDER_NEW = 1024;

export class GlmServer {
  readonly pool: SeatPool<GlmRuntime>;
  readonly served = { chats: 0, tokens: 0, ms: 0, known: 0, held: 0, spare: 0, passes: 0, tried: 0, right: 0 };
  private readonly line: Job[] = [];
  private readonly active = new Set<Job>();
  private readonly started = Date.now();
  private server: Server | null = null;
  /** The intro, read once by this machine's own seats and not again for every conversation. */
  private begun: Begun | undefined;
  private readonly kept: Kept | null;
  /** What a conversation takes however short it is, in tokens' memory. */
  private readonly flat: number;
  readonly speech: Speech;
  /** The token that ends the thinking, for a model that writes it down. */
  private readonly thought: number;
  private readonly lane: SeatLane | null;
  private letters: Alphabet | undefined;

  constructor(readonly o: GlmServerOptions) {
    this.pool = o.live.pool(o.pool);
    const { layers, dense, experts } = o.live.s;
    this.lane = o.tokensADay ? new SeatLane({ of: (layers - dense) * experts, tokensADay: o.tokensADay, held: (machine) => this.behind(machine) }) : null;
    this.speech = o.speech ?? (o.live.s.loop ? GLM54 : GLM52);
    this.flat = Math.ceil(talkBytes(o.live.s) / tokenBytes(o.live.s));
    this.kept = o.keep === false ? null : new Kept(openers(o.words, this.speech), undefined, this.flat);
    this.thought = this.speech.thinks ? mark(o.words, '</think>') : -1;
  }

  private hear(job: Job, e: SwarmEvent) {
    if (e.kind === 'call') { job.heard.push({ by: e.replica, seats: e.seats }); job.sure &&= !!this.o.ours; }
    if (e.kind === 'local') job.heard.push({ by: null, seats: [e.seat] });
    if (e.kind === 'caught') job.out.event('caught', { by: e.replica, seat: e.seat });
    if (e.kind === 'rewind') this.back(job, e.to);
    if (e.kind === 'quiet') console.error(`${e.replica} went quiet, others answer for it: ${e.why}`);
  }

  /** A machine was caught, and the words from pass `to` on are worked out again without it: the asker's page drops them. */
  private back(job: Job, to: number) {
    job.heard = [];
    job.said.length = Math.min(job.said.length, job.lead.length + Math.max(0, to + 1 - Math.ceil((job.ids.length - job.known) / READ)));
    const read = (ids: number[]) => { job.text = this.o.words.stream(); return ids.map((i) => job.text(i)).join(''); };
    if (!this.speech.thinks) return job.out.event('back', { words: job.said.length, text: read(job.said) });
    const at = job.said.indexOf(this.thought), thought = read(at < 0 ? job.said : job.said.slice(0, at));
    job.out.event('back', { words: job.said.length, text: at < 0 ? '' : read(job.said.slice(at + 1)), thought });
  }

  /** The seats of each holder, and this machine's own, in the answer to one word. */
  private who(job: Job) {
    const by = new Map<string, number[]>(), own: number[] = [];
    for (const h of job.heard) if (h.by === null) own.push(...h.seats); else by.set(h.by, [...(by.get(h.by) ?? []), ...h.seats]);
    job.heard = [];
    return { by: Object.fromEntries(by), own };
  }

  status() {
    const { layers, dense, experts, window } = this.o.live.s, held = new Set(this.pool.replicas.flatMap((r) => (r.bad || r.unseated ? [] : [...r.seats])));
    return {
      model: this.speech.name, phase: 'ready', seats: (layers - dense) * experts, held: held.size, window, queue: this.active.size + this.line.length, answering: this.active.size, served: this.served, second: this.o.rounds?.house?.view() ?? null,
      machines: this.pool.replicas.map((r) => ({ node: r.address.toBase58(), label: r.label, seats: r.seats.size, calls: r.calls.toString(), owed: this.pool.owed(r).toString(), bad: r.bad ?? null })),
    };
  }

  /** Whose seats a machine serves, as this floor last read it from the chain. */
  private behind(machine: string): Held | null {
    if (this.o.rounds) return this.o.rounds.behind(machine);
    const r = this.pool.replicas.find((x) => !x.bad && x.seats.size && x.nodeKey?.toBase58() === machine);
    return r ? { wallet: r.authority.toBase58(), seats: r.seats.size, short: !!r.unseated, quietMs: null } : null;
  }

  /** What is left of a holder's share today. */
  private showKey(req: IncomingMessage, res: ServerResponse) {
    try {
      const pass = this.lane!.read(req.headers.authorization);
      if (!pass) throw new Refused('send your seat key as "Authorization: Bearer qrm_…"', 401, 'invalid_api_key');
      return json(res, 200, { model: this.speech.name, ...this.lane!.view(pass) });
    } catch (e) { if (!(e instanceof Refused)) throw e; return json(res, e.status, refusal(e)); }
  }

  /** Tokens' memory a conversation takes, or may take before it is done. */
  private holds(j: Job) { return j.over ? 0 : Math.max(j.ids.length + j.most, j.room ?? 0) + this.flat; }

  /** Tokens' memory the conversations being answered leave. */
  private free() {
    return (this.o.together ?? this.o.live.s.window) - [...this.active].reduce((n, j) => n + this.holds(j), 0);
  }

  /** Whether the first in line can start: there is a place, and memory for what it may hold. */
  private room() {
    return this.line.length > 0 && (!this.active.size || (this.active.size < (this.o.atOnce ?? AT_ONCE) && this.holds(this.line[0]) <= this.free()));
  }

  /** Starts whoever can start. True if anybody did. */
  private run() {
    const before = this.line.length;
    while (this.room()) {
      const job = this.line.shift()!;
      this.active.add(job);
      void this.see(job);
    }
    return this.line.length < before;
  }

  private async see(job: Job) {
    if (!job.gone) await this.answer(job).catch((e: Error) => { console.error('a conversation stopped:', e.message); job.out.event('error', { message: 'this answer stopped before its end; please ask again' }); });
    job.out.end();
    await this.pool.settle().catch((e: Error) => console.error('settling after a conversation:', e.message));
    this.o.onAnswered?.();
    this.active.delete(job);
    if (this.run()) this.line.forEach((j, i) => j.out.event('queue', { position: i + 1 }));
  }

  private async answer(job: Job) {
    const { live, words, stops = this.speech.stops ?? GLM_STOPS, ahead: tries = AHEAD } = this.o, { ids, most, out, said } = job, ahead = new Ahead(tries), began = performance.now();
    const intro = this.begun && startsWith(ids, this.begun.tokens) ? this.begun : undefined, from = this.kept?.from(ids, intro?.tokens.length ?? 0, this.free());
    let first = 0;
    if (from?.last) job.room = from.begun.pasts[0].room;
    this.served.known += job.known = from?.count ?? intro?.tokens.length ?? 0;
    out.event('start', { read: ids.length - job.lead.length, known: job.known, most: most + job.lead.length });
    job.text = words.stream();
    const word = (id: number, text: string, more: object) => out.event('word', { i: said.length, id, text, ...more });
    await live.say(ids, most, job.pool, (t, _, ms) => {
      if (job.gone) throw new Error('the asker left');
      const seats = this.who(job), own = seats.own.length;
      this.served.spare += own; this.served.held += t.calls.reduce((n, c) => n + c.seats.length, 0) - own;
      if (t.next < 0) return out.event('read', { tokens: t.read.length, ms: Math.round(ms), ...seats });
      first ||= performance.now() - began;
      // The beginning of a form was read with the question.
      if (!said.length) for (const id of job.lead) { said.push(id); word(id, job.text(id), { stop: false, chance: 1, given: true, ms: 0, calls: [], by: {}, own: [] }); }
      const stop = stops.includes(t.next), thinking = this.speech.thinks && !said.includes(this.thought), done = thinking && t.next === this.thought;
      if (!stop) said.push(t.next);
      const text = stop || done ? '' : job.text(t.next);
      if (done) job.text = words.stream();
      word(t.next, text, { stop, ...(thinking && { thinking }), ...(t.given && { given: true }), chance: t.chance, ms: Math.round(ms), calls: t.calls, ...seats });
    }, stops, from?.begun ?? intro, ahead, { ...from, form: job.form, ...(this.kept && { keep: (read: Begun) => this.keep(job, read) }) }).finally(() => { for (const k of ['passes', 'tried', 'right'] as const) this.served[k] += ahead.tally[k]; });
    const ms = performance.now() - began;
    this.served.chats++; this.served.tokens += said.length; this.served.ms += Math.round(ms);
    out.event('done', { words: said.length, ms: Math.round(ms), firstMs: Math.round(first), ...(job.form && { given: job.lead.length + job.form.given, ...ahead.tally, ...(job.form.cut && { cut: true }) }) });
  }

  /** Keeps what a conversation read, for the next question. One a holder answered may still be taken back, so nobody goes on from it. */
  private keep(job: Job, read: Begun) {
    if (!job.sure) return;
    job.over = true;
    this.kept!.put(read, job.ids.length - job.lead.length);
  }

  async handle(req: IncomingMessage, res: ServerResponse) {
    const { pathname: asked, searchParams } = new URL(req.url ?? '/', 'http://glm'), bySite = asked.startsWith('/site/v1/'), pathname = bySite ? asked.slice(5) : asked;
    if (cors(req, res)) return;
    if (req.method === 'GET' && pathname === '/healthz') return json(res, 200, { ok: true, phase: 'ready' });
    if (req.method === 'GET' && pathname === '/v1/status') return json(res, 200, this.status());
    if (this.o.rounds && req.method === 'GET' && pathname === '/v1/holders') return json(res, 200, this.o.rounds.seated(searchParams.get('wallet')));
    if (this.lane && req.method === 'GET' && pathname === '/v1/key') return this.showKey(req, res);
    if (await openAi(req, res, pathname, { id: this.speech.name, owner: this.speech.owner, since: this.started, tools: this.speech.tools === true, take: (ask, key) => this.take(ask.turns, ask.most, key, ask.form, ask.tools) }, bySite ? SITE_BLOCK : 0)) return;
    if (req.method !== 'POST' || pathname !== '/v1/chat') return json(res, 404, { error: 'not found' });
    let turns: Turn[], most: unknown, schema: unknown;
    try {
      const body = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8')) as { messages?: unknown; prompt?: unknown; maxTokens?: unknown; form?: unknown };
      turns = Array.isArray(body.messages) ? (body.messages as Turn[]) : [{ role: 'user', content: body.prompt as string }];
      most = body.maxTokens; schema = body.form;
    } catch { return json(res, 400, { error: 'body must be JSON: {messages:[{role,content}]} or {prompt}' }); }
    if (!turns.length || turns.at(-1)?.role !== 'user' || turns.some((t) => !ROLES.includes(t?.role) || typeof t.content !== 'string' || !t.content)) return json(res, 400, { error: 'messages need a role and some text, and the last one is the user\'s' });
    let start: ReturnType<GlmServer['take']>;
    // The site sends the key of the seats its browser serves by itself.
    try { start = this.take(turns, most, this.lane?.known(req.headers.authorization) ? req.headers.authorization : undefined, schema === undefined ? undefined : readForm({ type: 'json_schema', json_schema: { schema } })); } catch (e) { if (e instanceof Refused) return json(res, e.status, { error: e.message }); throw e; }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.on('close', start(sseOut(res)));
  }

  /** Looks a conversation over, and gives back what puts it in line. That returns what stops its answer. */
  private take(turns: Turn[], wanted: unknown, key?: string, form?: Filled, tools?: Tools): (out: Out) => () => void {
    const pass = this.lane?.read(key) ?? null, ahead = !!pass && this.lane!.ahead(pass);
    if (ahead && this.lane!.full(pass, [...this.active, ...this.line])) throw new Refused('two of your questions are being answered already; ask again when one is done', 429, 'busy');
    if (!ahead && this.line.length >= (this.o.queue ?? 6)) throw new Refused('many people are asking right now; try again in a minute', 429, 'busy');
    const { intro, words, live, longest = live.s.window } = this.o, top = (ahead ? HOLDER_NEW : form ? FORM : NEW) + (this.speech.thinks ? THOUGHT : 0), most = Math.max(1, Math.min(top, Math.floor(Number(wanted ?? top)) || top));
    const ids = chatTokens(words, [...(intro && turns[0].role !== 'system' && turns.some((m) => m.role === 'user' && ofUs(m.content)) ? [{ role: 'system' as const, content: intro }] : []), ...(form ? [...turns.slice(0, -1), { ...turns.at(-1)!, content: `${turns.at(-1)!.content}\n\n${askedFor(form.schema)}` }] : turns)], this.speech, tools?.list.map((t) => t.sent));
    if (ids.length + most > longest) throw new Refused(`that is ${ids.length} tokens; this conversation can be ${longest - most} at most`, 400, 'context_length_exceeded', 'messages');
    // An app that wants a call gets its answer begun with the model's mark for one, and with the function's name when it named one.
    const calling = tools && tools.choice !== 'auto' ? [mark(words, '<tool_call>'), ...(typeof tools.choice === 'object' ? words.encodeText(tools.choice.name) : [])] : [];
    if (calling.length >= most) throw new Refused(`this call is begun with ${calling.length} tokens, so max_tokens is more than that`, 400, null, 'max_tokens');
    const filled = form && this.fill(form, turns.at(-1)!.content, most), lead = filled?.lead ?? calling;
    return (to) => {
      const out = pass ? this.lane!.count(pass, to) : to;
      const job: Job = { ...(ahead && { seat: pass.who }), ids: [...ids, ...lead], known: 0, sure: true, most: most - lead.length, form: filled?.form, lead, out, gone: false, said: [], heard: [], text: () => '', pool: this.pool.talk((e) => this.hear(job, e)) };
      // Holders go before the others, in the order they came.
      const at = ahead ? this.line.findIndex((j) => !j.seat) : -1, place = at < 0 ? this.line.length : at;
      this.line.splice(place, 0, job);
      const first = place === 0 && this.room();
      out.event('queue', { position: first ? 0 : place + 1 });
      this.run();
      return () => { job.gone = true; };
    };
  }

  /** A form ready to be filled in with `most` tokens. A model that thinks first may do that with half of them. */
  private fill({ form, schema }: Filled, about: string, most: number): { form: Filling; lead: number[] } {
    const { words, stops = this.speech.stops ?? GLM_STOPS } = this.o, letters = words as Letters;
    if (!words.bytesOf || !stops.length) throw new Refused('response_format is not something this floor does yet', 400, 'unsupported_parameter', 'response_format');
    const pen = new Pen(form, (this.letters ??= new Alphabet(letters, stops)), new Source(about)), think = this.speech.thinks ? Math.min(THOUGHT, most >> 1) : 0, lead: number[] = [];
    if (pen.shortest > most - think - 1) throw new Refused(`this form needs an answer of at least ${pen.shortest + (think ? think + 1 : 0)} tokens`, 400, 'context_length_exceeded', 'max_tokens');
    if (!think) for (let id; lead.length < GIVEN && !pen.full && (id = pen.next(most - lead.length)) !== undefined;) lead.push(id);
    return { form: new Filling(pen, most - lead.length, stops, think ? { token: this.thought, by: think } : undefined), lead };
  }

  /** Reads the intro once, for every conversation to go on from. */
  async begin() {
    const { intro, words, live, pool } = this.o;
    if (intro && pool.spare) this.begun = await live.begin(introTokens(words, intro, this.speech), live.pool({ ...pool, replicas: this.o.ours ? pool.replicas : [] }));
  }

  /** Answers at a port of its own, or at one that was taken while the model was still loading. */
  async listen(port = 0, host = '127.0.0.1', early?: Awaited<ReturnType<typeof openEarly>>): Promise<string> {
    await this.begin();
    const front = early ?? await openEarly(port, host, this.speech.name);
    front.hand((req, res) => this.handle(req, res));
    this.server = front.server;
    return front.url;
  }

  close() {
    this.kept?.clear();
    this.pool.close();
    this.server?.closeAllConnections();
    return new Promise<void>((ok) => (this.server ? this.server.close(() => ok()) : ok()));
  }
}
