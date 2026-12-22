// GLM-5.2 as a service: messages in, words out as they come, with the seats every word called and who answered them.
// One conversation at a time: a pass through the model uses all of the machine it runs on.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { PoolOptions, SeatPool, SwarmEvent } from '../floor/pool.ts';
import { json, readBody, sse } from '../http.ts';
import { GLM_STOPS, chatTokens, introTokens, type Turn, type Words } from './chat.ts';
import { READ, startsWith, type Begun, type LiveGlm } from './live.ts';
import type { GlmRuntime } from './runtime.ts';

export type GlmServerOptions = {
  live: LiveGlm;
  words: Words;
  pool: Omit<PoolOptions<GlmRuntime>, 'wire' | 'onEvent'>;
  /** What the model is told about itself before every conversation. */
  intro?: string;
  stops?: number[];
  /** The longest conversation, in tokens, that is read. */
  longest?: number;
  /** After a conversation is over and paid for. */
  onAnswered?: () => void;
  queue?: number;
};
type Job = { ids: number[]; begun?: Begun; most: number; res: ServerResponse; gone: boolean; said: number[] };

const ROLES = ['system', 'user', 'assistant'], NEW = 160;

export class GlmServer {
  readonly pool: SeatPool<GlmRuntime>;
  readonly served = { chats: 0, tokens: 0, ms: 0, held: 0, spare: 0 };
  private readonly line: Job[] = [];
  private busy = false;
  private server: Server | null = null;
  /** The intro, read once by this machine's own seats and not again for every conversation. */
  private begun: Begun | undefined;
  /** Who answered what since the last word: the holder's label and seats, or no label for this machine's own. */
  private heard: { by: string | null; seats: number[] }[] = [];
  /** Turns the words of the answer being given into text. */
  private text: (id: number) => string = () => '';

  constructor(readonly o: GlmServerOptions) {
    this.pool = o.live.pool({ ...o.pool, onEvent: (e) => this.hear(e) });
  }

  private hear(e: SwarmEvent) {
    if (e.kind === 'call') this.heard.push({ by: e.replica, seats: e.seats });
    if (e.kind === 'local') this.heard.push({ by: null, seats: [e.seat] });
    if (e.kind === 'caught') sse(this.line[0].res, 'caught', { by: e.replica, seat: e.seat });
    if (e.kind === 'rewind') this.back(this.line[0], e.to);
  }

  /** A machine was caught, and the words from pass `to` on are worked out again without it: the asker's page drops them. */
  private back(job: Job, to: number) {
    this.heard = [];
    job.said.length = Math.min(job.said.length, Math.max(0, to + 1 - Math.ceil((job.ids.length - (job.begun?.tokens.length ?? 0)) / READ)));
    this.text = this.o.words.stream();
    sse(job.res, 'back', { words: job.said.length, text: job.said.map(this.text).join('') });
  }

  /** The seats of each holder, and this machine's own, in the answer to one word. */
  private who() {
    const by = new Map<string, number[]>(), own: number[] = [];
    for (const h of this.heard) if (h.by === null) own.push(...h.seats); else by.set(h.by, [...(by.get(h.by) ?? []), ...h.seats]);
    this.heard = [];
    return { by: Object.fromEntries(by), own };
  }

  status() {
    const { layers, dense, experts, window } = this.o.live.s, held = new Set(this.pool.replicas.flatMap((r) => (r.bad || r.unseated ? [] : [...r.seats])));
    return {
      model: 'GLM-5.2', seats: (layers - dense) * experts, held: held.size, window, queue: this.line.length, served: this.served,
      machines: this.pool.replicas.map((r) => ({ node: r.address.toBase58(), label: r.label, seats: r.seats.size, calls: r.calls.toString(), owed: this.pool.owed(r).toString(), bad: r.bad ?? null })),
    };
  }

  private async run() {
    if (this.busy) return;
    this.busy = true;
    for (let job = this.line[0]; job; job = this.line[0]) {
      if (!job.gone) await this.answer(job).catch((e: Error) => { console.error('a conversation stopped:', e.message); sse(job.res, 'error', { message: 'this answer stopped before its end; please ask again' }); });
      job.res.end();
      await this.pool.settle().catch((e: Error) => console.error('settling after a conversation:', e.message));
      this.o.onAnswered?.();
      this.line.shift();
      this.line.forEach((j, i) => sse(j.res, 'queue', { position: i }));
    }
    this.busy = false;
  }

  private async answer(job: Job) {
    const { live, words, stops = GLM_STOPS } = this.o, { ids, begun, most, res, said } = job, began = performance.now();
    let first = 0;
    sse(res, 'start', { read: ids.length, known: begun?.tokens.length ?? 0, most });
    this.heard = [];
    this.text = words.stream();
    await live.say(ids, most, this.pool, (t, _, ms) => {
      if (job.gone) throw new Error('the asker left');
      const seats = this.who(), own = seats.own.length;
      this.served.spare += own; this.served.held += t.calls.reduce((n, c) => n + c.seats.length, 0) - own;
      if (t.next < 0) return sse(res, 'read', { tokens: t.read.length, ms: Math.round(ms), ...seats });
      first ||= performance.now() - began;
      const stop = stops.includes(t.next);
      if (!stop) said.push(t.next);
      sse(res, 'word', { i: said.length, id: t.next, stop, text: stop ? '' : this.text(t.next), chance: t.chance, ms: Math.round(ms), calls: t.calls, ...seats });
    }, stops, begun);
    const ms = performance.now() - began;
    this.served.chats++; this.served.tokens += said.length; this.served.ms += Math.round(ms);
    sse(res, 'done', { words: said.length, ms: Math.round(ms), firstMs: Math.round(first) });
  }

  async handle(req: IncomingMessage, res: ServerResponse) {
    const { pathname } = new URL(req.url ?? '/', 'http://glm');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, OPTIONS' }); return res.end(); }
    if (req.method === 'GET' && pathname === '/healthz') return json(res, 200, { ok: true });
    if (req.method === 'GET' && pathname === '/v1/status') return json(res, 200, this.status());
    if (req.method !== 'POST' || pathname !== '/v1/chat') return json(res, 404, { error: 'not found' });
    if (this.line.length > (this.o.queue ?? 6)) return json(res, 429, { error: 'many people are asking right now; try again in a minute' });
    let turns: Turn[], most: number;
    try {
      const body = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8')) as { messages?: unknown; prompt?: unknown; maxTokens?: unknown };
      turns = Array.isArray(body.messages) ? (body.messages as Turn[]) : [{ role: 'user', content: body.prompt as string }];
      most = Math.max(1, Math.min(NEW, Math.floor(Number(body.maxTokens ?? NEW)) || NEW));
    } catch { return json(res, 400, { error: 'body must be JSON: {messages:[{role,content}]} or {prompt}' }); }
    if (!turns.length || turns.at(-1)?.role !== 'user' || turns.some((t) => !ROLES.includes(t?.role) || typeof t.content !== 'string' || !t.content)) return json(res, 400, { error: 'messages need a role and some text, and the last one is the user\'s' });
    const { intro, words, live, longest = live.s.window } = this.o, ids = chatTokens(words, [...(intro && turns[0].role !== 'system' ? [{ role: 'system' as const, content: intro }] : []), ...turns]);
    if (ids.length + most > longest) return json(res, 400, { error: `that is ${ids.length} tokens; this conversation can be ${longest - most} at most` });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const job: Job = { ids, begun: this.begun && startsWith(ids, this.begun.tokens) ? this.begun : undefined, most, res, gone: false, said: [] };
    res.on('close', () => { job.gone = true; });
    sse(res, 'queue', { position: this.line.push(job) - 1 });
    void this.run();
  }

  async listen(port = 0, host = '127.0.0.1'): Promise<string> {
    const { intro, words, live, pool } = this.o;
    if (intro && pool.spare) this.begun = await live.begin(introTokens(words, intro), live.pool({ ...pool, replicas: [] }));
    this.server = createServer((req, res) => { this.handle(req, res).catch((e: Error) => { console.error(e); if (res.headersSent) res.end(); else json(res, 500, { error: 'this machine could not take that' }); }); });
    this.server.requestTimeout = 0;
    return new Promise((ok) => this.server!.listen(port, host, () => { const a = this.server!.address(); ok(`http://${host}:${typeof a === 'object' && a ? a.port : port}`); }));
  }

  close() {
    this.server?.closeAllConnections();
    return new Promise<void>((ok) => (this.server ? this.server.close(() => ok()) : ok()));
  }
}
