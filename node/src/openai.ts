// OpenAI's chat format in front of a floor, so an app that already speaks it only has to change its address. A floor
// says what happens in its own events; this turns them into the chunks, or the one answer, such an app expects.
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { anyObject, BadForm, formOf, type Form } from './form.ts';
import { json, readBody, type Out } from './http.ts';

export type Turn = { role: 'system' | 'user' | 'assistant'; content: string };
/** The form an answer has to fill in, and the schema it was made from. An app that only wants some JSON object has no schema. */
export type Filled = { form: Form; schema?: unknown };
export type Ask = { turns: Turn[]; most?: number; temperature?: number; topP?: number; seed?: string; form?: Filled };
export type Served = {
  /** The name an app asks for, and whose model it is. */
  id: string; owner: string; since: number;
  /** Looks a question over and throws `Refused`, or gives back what puts it in line. That returns what stops the answer. The second is the header an app sends its key in. */
  take(ask: Ask, authorization?: string): (out: Out) => () => void;
};

export class Refused extends Error {
  constructor(message: string, readonly status = 400, readonly code: string | null = null, readonly param: string | null = null) { super(message); }
}

export const refusal = (e: Refused) => ({ error: { message: e.message, type: e.status === 429 ? 'rate_limit_error' : e.status >= 500 ? 'server_error' : 'invalid_request_error', param: e.param, code: e.code } });
const STOPPED = new Refused('this answer stopped before its end; please ask again', 500, 'stopped');
const CHANGED = new Refused('a machine was caught answering wrong, and words you already have came out different without it; please ask again', 500, 'words_changed');

function text(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) throw new Refused('every message needs some text in its content', 400, null, 'messages');
  return content.map((p: { type?: unknown; text?: unknown }) => {
    if (p?.type !== 'text' || typeof p.text !== 'string') throw new Refused('this model reads text only', 400, null, 'messages');
    return p.text;
  }).join('');
}

const number = (b: Record<string, unknown>, name: string, low: number, high: number) => {
  const v = b[name];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !(v >= low && v <= high)) throw new Refused(`${name} is a number from ${low} to ${high}`, 400, null, name);
  return v;
};

/** The form in `response_format`, or in a schema by itself. */
export function readForm(v: unknown, style = 0): Filled | undefined {
  if (v === undefined || v === null) return undefined;
  const f = v as { type?: unknown; json_schema?: { schema?: unknown } }, no = (why: string) => new Refused(why, 400, 'invalid_schema', 'response_format');
  if (f.type === 'text') return undefined;
  if (f.type === 'json_object') return { form: anyObject() };
  if (f.type !== 'json_schema') throw no('response_format is {"type": "text"}, {"type": "json_object"} or {"type": "json_schema", "json_schema": {"name": …, "schema": …}}');
  const schema = f.json_schema?.schema;
  if (typeof schema !== 'object' || schema === null) throw no('json_schema needs a schema');
  try { return { form: formOf(schema, style), schema }; } catch (e) { if (e instanceof BadForm) throw no(e.message); throw e; }
}

/** What an app asked for. A setting that shapes the answer and is not done here is refused, so nobody thinks it was. */
export function readAsk(body: unknown, id: string): Ask & { stream: boolean; usage: boolean } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Refused('the body is a JSON object with model and messages');
  const b = body as Record<string, unknown>;
  if (b.model !== undefined && (typeof b.model !== 'string' || b.model.toLowerCase() !== id.toLowerCase())) throw new Refused(`the model here is ${id}`, 404, 'model_not_found', 'model');
  for (const [name, off] of Object.entries({ n: 1, logprobs: false, stop: null, tools: null, tool_choice: 'none', frequency_penalty: 0, presence_penalty: 0 })) {
    const v = b[name], plain = v === undefined || v === null || v === off || (Array.isArray(v) && !v.length) || (name === 'tool_choice' && v === 'auto');
    if (!plain) throw new Refused(`${name} is not something this floor does yet`, 400, 'unsupported_parameter', name);
  }
  if (!Array.isArray(b.messages) || !b.messages.length) throw new Refused('messages needs at least one message', 400, null, 'messages');
  const turns = b.messages.map((m: { role?: unknown; content?: unknown }): Turn => {
    const role = m?.role === 'developer' ? 'system' : m?.role;
    if (role !== 'system' && role !== 'user' && role !== 'assistant') throw new Refused('a message is from system, user or assistant', 400, null, 'messages');
    return { role, content: text(m.content) };
  });
  if (turns.at(-1)!.role !== 'user' || !turns.at(-1)!.content.trim()) throw new Refused('the last message is the user\'s, with some text in it', 400, null, 'messages');
  const seed = b.seed === undefined || b.seed === null ? undefined : String(b.seed).slice(0, 64), form = readForm(b.response_format);
  return {
    turns, seed, ...(form && { form }), most: number(b, 'max_completion_tokens', 1, 1e6) ?? number(b, 'max_tokens', 1, 1e6), temperature: number(b, 'temperature', 0, 2), topP: number(b, 'top_p', 0, 1),
    stream: b.stream === true, usage: (b.stream_options as { include_usage?: unknown } | undefined)?.include_usage === true,
  };
}

/**
 * A floor's events, both floors' names for them, as one OpenAI answer. `quit` is called when nobody can use the rest.
 * `whole` takes an answer that isn't sent as it comes, instead of `res`. `fill`: the least bytes a piece is sent in.
 */
export function chatOut(res: ServerResponse, id: string, { stream, usage, fill = 0 }: { stream: boolean; usage: boolean; fill?: number }, quit: () => void, whole = (status: number, body: Record<string, unknown>) => { if (!res.destroyed) json(res, status, body); }): Out {
  const head = { id: `chatcmpl-${randomBytes(12).toString('hex')}`, created: Math.floor(Date.now() / 1000), model: id };
  const calls: Record<string, number> = {};
  // What a model thinks before it answers goes out beside the answer, under the name the makers of such models use.
  let said = '', sent = '', thought = '', sentThought = '', read = 0, known: number | undefined, words = 0, stop = false, over = false, extra: Record<string, unknown> = {};
  const write = (v: unknown) => {
    if (res.destroyed || res.writableEnded) return;
    const line = `data: ${typeof v === 'string' ? v : JSON.stringify(v)}\n\n`, rest = fill - Buffer.byteLength(line);
    // A comment in front, which every reader skips, carries a short word through a host that waits for a full block.
    res.write(rest > 4 ? `:${' '.repeat(rest - 3)}\n\n${line}` : line);
  };
  const chunk = (delta: object, finish: string | null = null, more: object = {}) => write({ ...head, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }], ...more });
  const spent = () => ({ prompt_tokens: read, completion_tokens: words, total_tokens: read + words, ...(known !== undefined && { prompt_tokens_details: { cached_tokens: known } }) });
  const fail = (e: Refused) => {
    if (over) return;
    over = true;
    if (stream) write(refusal(e)); else whole(e.status, refusal(e));
  };
  // A line that begins with a colon is ignored by every reader; it keeps a waiting connection open.
  const waiting = stream ? setInterval(() => { if (!res.destroyed && !res.writableEnded) res.write(': waiting\n\n'); }, 15_000) : undefined;
  waiting?.unref();
  res.on('close', () => clearInterval(waiting));
  if (stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    chunk({ role: 'assistant', content: '' });
  }
  return {
    event(name, data) {
      if (over) return;
      const d = data as Record<string, any>;
      if (name === 'start') { read = d.promptTokens ?? d.read; known = d.known; }
      if (name === 'back') { said = d.text; thought = d.thought ?? ''; words = d.words; }
      if (name === 'token' || name === 'word') {
        if (d.thinking) thought += d.text; else said += d.text;
        stop = d.stop === true; if (!stop) words++;
        for (const [who, seats] of Object.entries((d.by ?? {}) as Record<string, number[]>)) calls[who] = (calls[who] ?? 0) + seats.length;
        if (!stream) return;
        // After a rewind the same words usually come out again: say nothing until there is something new.
        if (thought.startsWith(sentThought)) { if (thought.length > sentThought.length) { chunk({ reasoning_content: thought.slice(sentThought.length) }); sentThought = thought; } }
        else if (said || !sentThought.startsWith(thought)) { fail(CHANGED); return quit(); }
        if (said.startsWith(sent)) { if (said.length > sent.length) { chunk({ content: said.slice(sent.length) }); sent = said; } }
        else if (!sent.startsWith(said)) { fail(CHANGED); quit(); }
      }
      if (name === 'error') fail(STOPPED);
      if (name !== 'done') return;
      stop ||= d.stopped === true;
      for (const m of (d.machines ?? []) as { label: string; thisChat: string }[]) calls[m.label] = Number(m.thisChat);
      if (d.checked !== undefined) extra = { checked: d.checked, identical: d.identical, fingerprint: d.fingerprint, ...(d.given && { given: d.given }) };
      const quorum = { seat_calls: calls, ...extra }, finish = stop ? 'stop' : 'length';
      over = true;
      if (!stream) return whole(200, { ...head, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: said, ...(thought && { reasoning_content: thought }) }, finish_reason: finish }], usage: spent(), quorum });
      chunk({}, finish, { quorum });
      if (usage) write({ ...head, object: 'chat.completion.chunk', choices: [], usage: spent() });
      write('[DONE]');
    },
    end() {
      fail(STOPPED);
      if (stream && !res.writableEnded) res.end();
    },
  };
}

/** The site's host sends an answer on in blocks of this size, so its word for word needs pieces no smaller. */
export const SITE_BLOCK = 4096;

/** Answers `/v1/models` and `/v1/chat/completions`. False when the request is for something else. */
export async function openAi(req: IncomingMessage, res: ServerResponse, path: string, served: Served, fill = 0): Promise<boolean> {
  const model = { id: served.id, object: 'model', created: Math.floor(served.since / 1000), owned_by: served.owner };
  if (req.method === 'GET' && path === '/v1/models') { json(res, 200, { object: 'list', data: [model] }); return true; }
  if (req.method === 'GET' && path.startsWith('/v1/models/')) {
    const known = decodeURIComponent(path.slice(11)).toLowerCase() === served.id.toLowerCase();
    json(res, known ? 200 : 404, known ? model : refusal(new Refused(`the model here is ${served.id}`, 404, 'model_not_found', 'model')));
    return true;
  }
  if (req.method !== 'POST' || path !== '/v1/chat/completions') return false;
  try {
    let body: unknown;
    try { body = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8')); } catch { throw new Refused('the body is not JSON this floor can read'); }
    const ask = readAsk(body, served.id);
    // The answer opens only once the floor has agreed to the question, so a refusal still has its own status.
    const start = served.take(ask, req.headers.authorization);
    let quit = () => {};
    quit = start(chatOut(res, served.id, { ...ask, fill }, () => quit()));
    res.on('close', () => { if (!res.writableFinished) quit(); });
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    if (e.status === 429) res.setHeader('retry-after', '20');
    json(res, e.status, refusal(e));
  }
  return true;
}
