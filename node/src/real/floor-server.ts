// The public floor of a real chamber: it holds the words, attention and router of the model, calls seat machines for
// every expert, and streams the answer to whoever asked, token by token, with the seats each token touched.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { countSeatCalls, seatStats } from './seat-stats.ts';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Arena } from './arena.ts';
import { Chamber, CaughtLying, discoverMachines, type Machine } from './chamber.ts';
import { chatPrompt, generate, LocalExperts, loadFloor, placeOf, prefill, seatOf, Session, shared, type FloorW, type MoeConfig, type Route } from './moe.ts';
import type { TensorSource } from './source.ts';
import { Tokenizer } from './tokenizer.ts';

export type ProofPrompt = { prompt: string; seed: string; maxNew: number; temperature: number; topP: number };
export type ProofRun = ProofPrompt & { tokens: number[]; text: string; fingerprint: string; ms: number };

export const PROOF_PROMPTS: ProofPrompt[] = [
  { prompt: 'In two sentences, what is a mixture-of-experts language model?', seed: 'quorum-proof-1', maxNew: 48, temperature: 0.7, topP: 0.9 },
  { prompt: 'Name three useful things a computer can do with spare memory.', seed: 'quorum-proof-2', maxNew: 48, temperature: 0.7, topP: 0.9 },
  { prompt: 'Write a haiku about many machines thinking together.', seed: 'quorum-proof-3', maxNew: 40, temperature: 0.7, topP: 0.9 },
];

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

/** What the model is told about itself before every chat (never before a proof, whose fingerprints stay fixed). */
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

  /** The kept session sharing the most tokens with `ids`, taken out so no one else extends it, if it beats `floor`. */
  take(ids: number[], floor: number): Session | null {
    const now = Date.now();
    this.items = this.items.filter((x) => now - x.at < this.ttlMs);
    let best = -1, most = floor;
    this.items.forEach((x, i) => {
      const n = shared(x.s.tokens, ids);
      if (n > most) { most = n; best = i; }
    });
    return best < 0 ? null : this.items.splice(best, 1)[0].s;
  }

  put(s: Session) {
    this.items.push({ s, at: Date.now() });
    if (this.items.length > this.max) this.items.shift();
  }
}
type Job = { messages: Msg[]; maxNew: number; temperature: number; topP: number; seed: string; proof: string | null; res: ServerResponse; gone: boolean };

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
};

const MAX_QUEUE = 6;
const MAX_PROMPT = 800;
const MAX_MESSAGES = 40;
const DROP_STEP = 4;
const MAX_NEW = 200;

export class FloorServer {
  phase: 'loading' | 'waiting' | 'proving' | 'ready' | 'error' = 'loading';
  step = 'starting';
  error: string | null = null;
  readonly a: Arena;
  floor: FloorW | null = null;
  tok: Tokenizer | null = null;
  audit: LocalExperts | null = null;
  chamber: Chamber | null = null;
  proof: ProofRun[] = [];
  reference: { runs: ProofRun[]; weightsRoot?: string; machine?: string } | null = null;
  queue: Job[] = [];
  running: Job | null = null;
  served = { chats: 0, tokens: 0, ms: 0, reusedTokens: 0 };
  readonly started = Date.now();
  /** The intro already read, copied into each new conversation. */
  intro: Session | null = null;
  readonly contexts = new Contexts();

  constructor(readonly o: FloorOptions) {
    this.a = new Arena({ threads: o.threads });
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
      const ids = this.introIds();
      this.intro = new Session(c);
      await prefill(this.a, this.floor!, this.intro, ids, this.chamber.call);
      this.phase = 'ready';
      this.step = 'ready';
      console.log(`floor ready: ${machines.length} machines, proof ${this.proof.map((r) => r.fingerprint.slice(0, 12)).join(' ')}`);
      this.pump();
    } catch (e) {
      this.phase = 'error';
      this.error = (e as Error).message;
      console.error('floor failed:', e);
    }
  }

  async runProof(p: ProofPrompt): Promise<ProofRun> {
    const ids = this.tok!.encode(chatPrompt([{ role: 'user', content: p.prompt }]));
    const t0 = performance.now();
    const r = await generate(this.a, this.floor!, ids, this.chamber!.call, p);
    return { ...p, tokens: r.tokens, text: this.tok!.decode(r.tokens.filter((t) => !this.o.c.eos.includes(t))), fingerprint: r.fingerprint, ms: Math.round(performance.now() - t0) };
  }

  introMsg(): Msg {
    const c = this.o.c;
    return { role: 'system', content: introFor(c, c.layers * c.experts, this.chamber?.machines.length ?? 0) };
  }

  /** The tokens every chat starts with: the intro and the opening of the first user turn. */
  introIds(): number[] {
    const sys = this.introMsg();
    const a = this.tok!.encode(chatPrompt([sys, { role: 'user', content: 'A' }]));
    const b = this.tok!.encode(chatPrompt([sys, { role: 'user', content: 'Z' }]));
    return a.slice(0, shared(a, b));
  }

  /**
   * The prompt for a chat: the intro, then the latest turns that fit. Old turns are dropped two exchanges at a time,
   * so the start of the window stays put for several turns and the floor keeps reusing what it has already read.
   */
  promptFor(job: Job): number[] {
    const tok = this.tok!;
    const own = job.messages[0]?.role === 'system';
    const lead = own ? [job.messages[0]] : job.proof ? [] : [this.introMsg()];
    const turns = own ? job.messages.slice(1) : job.messages;
    const last = turns.length - 1;
    for (let from = 0; from <= last; from += DROP_STEP) {
      let at = from;
      while (at < last && turns[at].role !== 'user') at++;
      const ids = tok.encode(chatPrompt([...lead, ...turns.slice(at)]));
      if (ids.length <= MAX_PROMPT) return ids;
    }
    const ids = tok.encode(chatPrompt([...lead, turns[last]]));
    if (ids.length > MAX_PROMPT) throw new Error(`your message is ${ids.length} tokens with the intro; keep it under ${MAX_PROMPT}`);
    return ids;
  }

  /** A session to start this prompt from: a kept conversation that shares more than the intro, or a copy of the intro. */
  startFor(ids: number[]): Session | undefined {
    const intro = this.intro;
    const fromIntro = intro ? shared(intro.tokens, ids) : 0;
    const kept = this.contexts.take(ids, fromIntro);
    if (kept) return kept;
    return intro && fromIntro > 0 ? intro.copy(fromIntro) : undefined;
  }

  machineOf(seat: number): number {
    const m = this.chamber?.machines.find((x) => !x.bad && x.seats.has(seat));
    return m ? m.index : -1;
  }

  private seatCalls: number[] = [];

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
      phase: this.phase, step: this.step, error: this.error, upSecs: Math.round((Date.now() - this.started) / 1000),
      floorBytes: this.a.bytes,
      threads: this.a.threads,
      machines: (ch?.machines ?? []).map((m) => machineView(ch!, m)),
      audit: { seats: this.audit ? [...this.audit.held.keys()] : [], checked: ch?.checked ?? 0, identical: ch?.identical ?? 0 },
      proof: this.proof.map((r) => ({ seed: r.seed, prompt: r.prompt, maxNew: r.maxNew, temperature: r.temperature, topP: r.topP, text: r.text, fingerprint: r.fingerprint, ms: r.ms, reference: ref.find((x) => x.seed === r.seed)?.fingerprint ?? null })),
      reference: this.reference ? { machine: this.reference.machine ?? null, weightsRoot: this.reference.weightsRoot ?? null } : null,
      queue: this.queue.length + (this.running ? 1 : 0),
      served: this.served,
      seatCalls: seatStats(this.seatCallsFor()),
      tab: ch?.tab.toBase58() ?? null,
    };
  }

  private async pump() {
    if (this.running || this.phase !== 'ready') return;
    const job = this.queue.shift();
    if (!job) return;
    this.running = job;
    this.queue.forEach((j, i) => sse(j.res, 'queue', { position: i + 1 }));
    try {
      await this.chat(job);
    } catch (e) {
      const msg = e instanceof CaughtLying ? e.message : (e as Error).message;
      if (!job.gone) sse(job.res, 'error', { message: msg });
      if (!(e instanceof CaughtLying)) await this.rediscover();
    } finally {
      if (!job.gone) job.res.end();
      this.running = null;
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
    const c = this.o.c;
    const tok = this.tok!;
    const ids = this.promptFor(job);
    const from = job.proof ? undefined : this.startFor(ids);
    const ch = this.chamber!;
    const before = ch.machines.map((m) => m.calls);
    const checked0 = ch.checked, identical0 = ch.identical;
    sse(job.res, 'start', { promptTokens: ids.length, reused: from ? Math.min(shared(from.tokens, ids), ids.length - 1) : 0, seed: job.seed, temperature: job.temperature, topP: job.topP, maxNew: job.maxNew, proof: job.proof, tab: ch.tab.toBase58(), machines: ch.machines.map((m) => ({ index: m.index, label: m.label, node: m.node.toBase58(), seats: m.seats.size })) });
    ch.onVoucher = (m, v) => sse(job.res, 'voucher', { m: m.index, node: m.node.toBase58(), tab: ch.tab.toBase58(), cumulative: v.cumulative.toString(), usage: v.usageHash.toString('hex'), sig: v.signature.toString('hex') });
    const dec = tok.stream();
    const wait0 = ch.waitMs;
    const t0 = performance.now();
    let n = 0;
    let firstMs = 0;
    const r = await generate(this.a, this.floor!, ids, ch.call, { maxNew: job.maxNew, temperature: job.temperature, topP: job.topP, seed: job.seed }, (s) => {
      if (job.gone) throw new Error('the asker left');
      countSeatCalls(this.seatCallsFor(), s.routes);
      if (s.prefill) {
        sse(job.res, 'prefill', { tokens: s.routes.length, ms: Math.round(s.ms), heat: heat(c, s.routes) });
        return;
      }
      n++;
      if (n === 1) firstMs = performance.now() - t0;
      const text = c.eos.includes(s.token) ? '' : dec(s.token);
      const route = s.routes[0];
      sse(job.res, 'token', {
        i: n, id: s.token, text, ms: Math.round(s.ms),
        e: route.map((x) => x.seats.map((seat) => placeOf(c, seat).expert)),
        m: route.map((x) => x.seats.map((seat) => this.machineOf(seat))),
        c: ch.machines.map((m, i) => Number(m.calls - before[i])),
        a: [ch.checked - checked0, ch.identical - identical0],
      });
    }, from).finally(() => (ch.onVoucher = undefined));
    if (!job.proof) {
      this.contexts.put(r.session);
      const introIds = this.introIds();
      if (this.intro && shared(this.intro.tokens, introIds) < introIds.length && shared(r.session.tokens, introIds) === introIds.length) this.intro = r.session.copy(introIds.length);
    }
    const ms = performance.now() - t0;
    const waitMs = ch.waitMs - wait0;
    this.served.chats++;
    this.served.tokens += r.tokens.length;
    this.served.ms += ms;
    this.served.reusedTokens += r.reused;
    sse(job.res, 'done', {
      tokens: r.tokens.length, fingerprint: r.fingerprint, ms: Math.round(ms), firstMs: Math.round(firstMs), promptTokens: ids.length, reused: r.reused,
      tokPerSec: r.tokens.length / ((ms - firstMs) / 1000 || 1),
      floorMs: Math.round(ms - waitMs), waitMs: Math.round(waitMs), threads: this.a.threads,
      checked: ch.checked - checked0, identical: ch.identical - identical0,
      machines: ch.machines.map((m, i) => ({ ...machineView(ch, m), thisChat: (m.calls - before[i]).toString() })),
      proof: job.proof ? this.proofCheck(job.proof, r.fingerprint) : null,
    });
  }

  proofCheck(seed: string, fingerprint: string) {
    const boot = this.proof.find((p) => p.seed === seed)?.fingerprint ?? null;
    const reference = this.reference?.runs.find((p) => p.seed === seed)?.fingerprint ?? null;
    return { seed, fingerprint, boot, reference, matchesBoot: boot === fingerprint, matchesReference: reference === null ? null : reference === fingerprint };
  }

  async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://floor');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, OPTIONS' });
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/healthz') return json(res, 200, { ok: true, phase: this.phase });
    if (req.method === 'GET' && (url.pathname === '/v1/status' || url.pathname === '/')) return json(res, 200, this.status());
    if (req.method === 'POST' && url.pathname === '/v1/chat') return this.enqueue(req, res);
    return json(res, 404, { error: 'not found' });
  }

  private async enqueue(req: IncomingMessage, res: ServerResponse) {
    if (this.phase !== 'ready') return json(res, 503, { error: `the chamber is ${this.phase}: ${this.step}` });
    if (this.queue.length >= MAX_QUEUE) return json(res, 429, { error: 'the chamber is busy; try again in a minute' });
    let body: { messages?: Msg[]; prompt?: string; maxTokens?: number; temperature?: number; seed?: string; proof?: string };
    try {
      body = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8'));
    } catch {
      return json(res, 400, { error: 'body must be JSON: {messages:[{role,content}]} or {prompt}' });
    }
    const proof = typeof body.proof === 'string' ? PROOF_PROMPTS.find((p) => p.seed === body.proof) ?? null : null;
    if (body.proof !== undefined && !proof) return json(res, 400, { error: `unknown proof; one of ${PROOF_PROMPTS.map((p) => p.seed).join(', ')}` });
    if (proof) body = { prompt: proof.prompt, maxTokens: proof.maxNew, temperature: proof.temperature, seed: proof.seed };
    const messages: Msg[] = Array.isArray(body.messages)
      ? body.messages.filter((m) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string').map((m) => ({ role: m.role, content: m.content.slice(0, 4000) })).slice(-MAX_MESSAGES)
      : typeof body.prompt === 'string' ? [{ role: 'user', content: body.prompt.slice(0, 4000) }] : [];
    if (!messages.length || messages[messages.length - 1].role !== 'user') return json(res, 400, { error: 'the last message must be from the user' });
    const maxNew = Math.max(1, Math.min(MAX_NEW, Math.floor(Number(body.maxTokens ?? 160)) || 160));
    const temperature = Math.max(0, Math.min(1.2, Number(body.temperature ?? 0.7)));
    const seed = typeof body.seed === 'string' && body.seed.length <= 64 ? body.seed : randomBytes(6).toString('hex');
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const job: Job = { messages, maxNew, temperature, topP: proof?.topP ?? 0.9, seed, proof: proof?.seed ?? null, res, gone: false };
    req.on('close', () => {
      if (!res.writableEnded) job.gone = true;
      this.queue = this.queue.filter((j) => j !== job);
    });
    this.queue.push(job);
    sse(res, 'queue', { position: this.queue.length + (this.running ? 1 : 0) - 1 });
    this.pump();
  }

  listen(): Promise<void> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        if (!res.headersSent) json(res, 500, { error: (e as Error).message });
        else res.end();
      });
    });
    server.keepAliveTimeout = 65_000;
    server.requestTimeout = 0;
    return new Promise((r) => server.listen(this.o.port, this.o.host, () => r()));
  }
}

function machineView(ch: Chamber, m: Machine) {
  return {
    index: m.index, label: m.label, node: m.node.toBase58(), seats: m.seats.size, calls: m.calls.toString(),
    owedMicro: ch.owed(m).toString(), paidMicro: m.paid.toString(), avgMs: m.requests ? Math.round((m.ms / m.requests) * 10) / 10 : null, bad: m.bad ?? null,
  };
}

function heat(c: MoeConfig, routes: Route[][]): number[] {
  const h = new Array<number>(c.layers * c.experts).fill(0);
  for (const tok of routes) for (const r of tok) for (const s of r.seats) h[s]++;
  return h;
}

function sse(res: ServerResponse, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function json(res: ServerResponse, status: number, v: unknown) {
  const b = Buffer.from(JSON.stringify(v));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': b.length });
  res.end(b);
}

function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let n = 0;
    req.on('data', (ch: Buffer) => {
      n += ch.length;
      if (n > max) {
        reject(new Error('body too large'));
        req.destroy();
      } else parts.push(ch);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

export const shortHash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);
