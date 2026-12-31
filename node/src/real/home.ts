// Asking with the floor at home. The question, its tokens, the attention that reads them and every word that comes out stay
// on the asker's machine. The live floor is sent, layer by layer, only what that machine hands the layer's experts: rows of
// numbers, the same thing every seat is sent. It answers with what the seats worked out, in the seats' own bytes.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { AHEAD } from '../ahead.ts';
import { readBody } from '../http.ts';
import { Arena, type QBatch } from './arena.ts';
import { chatIds, floorBytes, generate, loadFloor, subBatch, type ExpertCall, type ExpertJob, type GenStep, type MoeConfig, type Route } from './moe.ts';
import { HELPFUL } from './ofUs.ts';
import type { TensorInfo, TensorSource } from './source.ts';
import { Tokenizer } from './tokenizer.ts';
import { decodeCall, decodeOutputs, encodeCall, encodeOutputs } from './wire.ts';

/** Tokens in one call: the floor reads a question 64 at a time, and so does a floor at home. */
export const HOME_ROWS = 64;
/** Words one answer may have here, as from a terminal. */
export const HOME_WORDS = 160;

/** Calls to /v1/experts under way, all of them and from each address. A floor at home asks one layer at a time. */
export class HomeGate {
  private all = 0;
  private by = new Map<string, number>();
  constructor(readonly most = 6, readonly each = 2) {}
  enter(who: string): (() => void) | null {
    const n = this.by.get(who) ?? 0;
    if (this.all >= this.most || n >= this.each) return null;
    this.all++;
    this.by.set(who, n + 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.all--;
      const k = (this.by.get(who) ?? 1) - 1;
      if (k) this.by.set(who, k); else this.by.delete(who);
    };
  }
}

/** The largest call a floor at home can send: a full window of tokens, each with its share of seats. */
export const homeBytes = (c: MoeConfig) => 20 + HOME_ROWS * 8 + HOME_ROWS * c.hidden * 2 + HOME_ROWS * c.topK * 8;

/** A call from somebody's own floor, checked before any seat is asked: one layer, seats of that layer, a window of tokens. */
export function homeCall(body: Buffer, c: MoeConfig): { layer: number; x: QBatch; jobs: ExpertJob[] } {
  const call = decodeCall(body, c.hidden);
  if (call.layer >= c.layers) throw new Error(`there is no layer ${call.layer}`);
  if (call.x.t > HOME_ROWS) throw new Error(`at most ${HOME_ROWS} tokens in one call`);
  if (call.jobs.length > call.x.t * c.topK) throw new Error(`at most ${c.topK} seats for each token`);
  const first = call.layer * c.experts;
  for (const j of call.jobs) if (j.seat < first || j.seat >= first + c.experts) throw new Error(`seat ${j.seat} is not in layer ${call.layer}`);
  return call;
}

/** Where a call comes from, as the network in front of the floor says. */
export const callerOf = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || '?';

const said = (res: ServerResponse, status: number, message: string) => {
  if (res.headersSent) return void res.destroy();
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error: message }));
};

/** The floor's side of POST /v1/experts: a call in the seats' bytes, passed to the seats, answered in their bytes. */
export async function serveExperts(req: IncomingMessage, res: ServerResponse, o: { c: MoeConfig; call: ExpertCall; gate: HomeGate; counted?: (jobs: ExpertJob[]) => void }): Promise<void> {
  const leave = o.gate.enter(callerOf(req));
  if (!leave) { req.resume(); return said(res, 429, 'that is more calls at once than one floor makes: one layer at a time'); }
  try {
    let call: ReturnType<typeof homeCall>;
    try {
      call = homeCall(await readBody(req, homeBytes(o.c)), o.c);
    } catch (e) {
      return said(res, (e as Error).message === 'body too large' ? 413 : 400, (e as Error).message);
    }
    let outs: Float32Array[];
    try {
      outs = await o.call(call.layer, call.x, call.jobs);
    } catch (e) {
      return said(res, 502, `the seats did not answer: ${(e as Error).message}`);
    }
    o.counted?.(call.jobs);
    const b = encodeOutputs(outs, o.c.hidden);
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': b.length, 'cache-control': 'no-store' });
    res.end(b);
  } finally {
    leave();
  }
}

export type Traffic = { calls: number; up: number; down: number; ms: number };

/** Experts asked through the live floor: what forward() would ask seats of its own, sent as bytes and nothing else. */
export function floorExperts(base: string, c: MoeConfig, o: { signal?: AbortSignal; traffic?: Traffic; headers?: Record<string, string> } = {}): ExpertCall {
  const url = `${base.replace(/\/$/, '')}/v1/experts`;
  const once = async (layer: number, x: QBatch, jobs: ExpertJob[]): Promise<Float32Array[]> => {
    const body = Uint8Array.from(encodeCall(layer, x, jobs));
    for (let attempt = 0; ; attempt++) {
      const t0 = performance.now();
      let res: Response;
      try {
        res = await fetch(url, { method: 'POST', body, signal: o.signal, headers: { 'content-type': 'application/octet-stream', ...o.headers } });
      } catch (e) {
        if (o.signal?.aborted || attempt >= 3) throw new Error(`the live floor cannot be reached: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }
      if (res.ok) {
        const b = new Uint8Array(await res.arrayBuffer());
        if (o.traffic) { o.traffic.calls++; o.traffic.up += body.length; o.traffic.down += b.length; o.traffic.ms += performance.now() - t0; }
        return decodeOutputs(b, jobs.length, c.hidden);
      }
      const why = await res.json().then((j: { error?: string }) => j.error).catch(() => undefined);
      if ((res.status === 429 || res.status === 503) && attempt < 5) { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); continue; }
      throw new Error(why ?? `the live floor said ${res.status}`);
    }
  };
  return async (layer, x, jobs) => {
    if (x.t <= HOME_ROWS) return once(layer, x, jobs);
    const outs: Float32Array[] = new Array(jobs.length);
    for (let from = 0; from < x.t; from += HOME_ROWS) {
      const toks = Array.from({ length: Math.min(HOME_ROWS, x.t - from) }, (_, k) => from + k), mine: number[] = [];
      jobs.forEach((j, i) => { if (j.tok >= from && j.tok < from + toks.length) mine.push(i); });
      if (!mine.length) continue;
      const got = await once(layer, subBatch(x, toks), mine.map((i) => ({ seat: jobs[i].seat, tok: jobs[i].tok - from })));
      mine.forEach((i, k) => (outs[i] = got[k]));
    }
    return outs;
  };
}

/** Tensors read once and kept in a folder: the second question on this machine reads none of them from the network. */
export class KeptSource implements TensorSource {
  readonly label: string;
  constructor(readonly src: TensorSource, readonly dir: string) {
    this.label = `${src.label}, kept in ${dir}`;
  }
  info(name: string): Promise<TensorInfo> { return this.src.info(name); }
  private keep(p: string, b: Uint8Array | string) {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(`${p}.part`, b);
    renameSync(`${p}.part`, p);
  }
  async read(name: string): Promise<Uint8Array> {
    const p = join(this.dir, `${name}.bin`);
    if (existsSync(p)) return new Uint8Array(readFileSync(p));
    const b = await this.src.read(name);
    this.keep(p, b);
    return b;
  }
  async readJson<T>(file: string): Promise<T> {
    const p = join(this.dir, file);
    if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8')) as T;
    const j = await this.src.readJson<T>(file);
    this.keep(p, JSON.stringify(j));
    return j;
  }
}

/** What a floor at home tells whoever watches it, in the events the live floor sends a terminal. */
export type HomeOut = { event(name: string, data: unknown): void };

export type HomeAsk = {
  question: string; floor: string; c: MoeConfig; source: TensorSource;
  maxNew?: number; temperature?: number; topP?: number; seed?: string; threads?: number;
  out?: HomeOut; onLoad?: (step: string) => void; signal?: AbortSignal;
};

export type HomeAnswer = { text: string; tokens: number[]; fingerprint: string; ms: number; traffic: Traffic };

const heat = (c: MoeConfig, routes: Route[][]) => {
  const h = new Array<number>(c.layers * c.experts).fill(0);
  for (const tok of routes) for (const r of tok) for (const s of r.seats) h[s]++;
  return h;
};

/** Reads the floor's own weights onto this machine, then answers there, with only the experts' rows going out. */
export async function askHome(o: HomeAsk): Promise<HomeAnswer> {
  const { c } = o, a = new Arena({ threads: o.threads ?? 1 });
  a.reserve(floorBytes(c) + (1 << 24));
  o.onLoad?.('tokenizer');
  const tok = new Tokenizer(await o.source.readJson('tokenizer.json'));
  const floor = await loadFloor(a, o.source, c, o.onLoad);
  const ids = chatIds(tok, c, [{ role: 'system', content: HELPFUL }, { role: 'user', content: o.question }]);
  const traffic: Traffic = { calls: 0, up: 0, down: 0, ms: 0 }, dec = tok.stream(), t0 = performance.now();
  let text = '', words = 0, first = 0;
  o.out?.event('start', { promptTokens: ids.length });
  const r = await generate(a, floor, ids, floorExperts(o.floor, c, { signal: o.signal, traffic }), {
    maxNew: o.maxNew ?? HOME_WORDS, temperature: o.temperature ?? 0.7, topP: o.topP ?? 0.9, seed: o.seed ?? 'home', chunk: HOME_ROWS, ahead: AHEAD,
  }, (s: GenStep) => {
    if (s.prefill) return o.out?.event('prefill', { tokens: s.routes.length, ms: Math.round(s.ms), heat: heat(c, s.routes) });
    if (!first) first = performance.now();
    const piece = c.eos.includes(s.token) ? '' : dec(s.token);
    text += piece;
    words++;
    o.out?.event('token', { i: words, id: s.token, text: piece, e: s.routes[0].map((x) => x.seats.map((seat) => seat % c.experts)) });
  });
  const ms = performance.now() - t0, tokPerSec = words > 1 && first ? (words - 1) / ((performance.now() - first) / 1000) : 0;
  o.out?.event('done', { tokPerSec, traffic });
  return { text, tokens: r.tokens, fingerprint: r.fingerprint, ms, traffic };
}
