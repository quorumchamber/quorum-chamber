// OpenAI's two chat formats in front of a floor, so an app that already speaks it only has to change its address. A floor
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
export function readForm(v: unknown): Filled | undefined {
  if (v === undefined || v === null) return undefined;
  const f = v as { type?: unknown; json_schema?: { schema?: unknown } }, no = (why: string) => new Refused(why, 400, 'invalid_schema', 'response_format');
  if (f.type === 'text') return undefined;
  if (f.type === 'json_object') return { form: anyObject() };
  if (f.type !== 'json_schema') throw no('response_format is {"type": "text"}, {"type": "json_object"} or {"type": "json_schema", "json_schema": {"name": …, "schema": …}}');
  const schema = f.json_schema?.schema;
  if (typeof schema !== 'object' || schema === null) throw no('json_schema needs a schema');
  try { return { form: formOf(schema), schema }; } catch (e) { if (e instanceof BadForm) throw no(e.message); throw e; }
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

/** All there is to say about an answer once it is over. `stop`: the model ended it itself. */
type Over = { said: string; thought: string; stop: boolean; read: number; known?: number; words: number; quorum: Record<string, unknown> };
/** One of OpenAI's two ways to put an answer. Nothing is written before the end when the app didn't ask for a stream. */
type Voice = { open(): void; think(more: string): void; say(more: string): void; fail(e: Refused): void; over(a: Over): void };
type Line = (v: unknown, event?: string) => void;

/** A floor's events, both floors' names for them, said in one of those ways. `quit` is called when nobody can use the rest. */
function told(res: ServerResponse, stream: boolean, fill: number, quit: () => void, voice: (write: Line) => Voice): Out {
  const calls: Record<string, number> = {};
  // What a model thinks before it answers goes out beside the answer, under the name the makers of such models use.
  let said = '', sent = '', thought = '', sentThought = '', read = 0, known: number | undefined, words = 0, stop = false, over = false, extra: Record<string, unknown> = {};
  const say = voice((v, event) => {
    if (res.destroyed || res.writableEnded) return;
    const line = `${event ? `event: ${event}\n` : ''}data: ${typeof v === 'string' ? v : JSON.stringify(v)}\n\n`, rest = fill - Buffer.byteLength(line);
    // A comment in front, which every reader skips, carries a short word through a host that waits for a full block.
    res.write(rest > 4 ? `:${' '.repeat(rest - 3)}\n\n${line}` : line);
  });
  const fail = (e: Refused) => {
    if (over) return;
    over = true;
    say.fail(e);
  };
  // A line that begins with a colon is ignored by every reader; it keeps a waiting connection open.
  const waiting = stream ? setInterval(() => { if (!res.destroyed && !res.writableEnded) res.write(': waiting\n\n'); }, 15_000) : undefined;
  waiting?.unref();
  res.on('close', () => clearInterval(waiting));
  if (stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    say.open();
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
        if (thought.startsWith(sentThought)) { if (thought.length > sentThought.length) { say.think(thought.slice(sentThought.length)); sentThought = thought; } }
        else if (said || !sentThought.startsWith(thought)) { fail(CHANGED); return quit(); }
        if (said.startsWith(sent)) { if (said.length > sent.length) { say.say(said.slice(sent.length)); sent = said; } }
        else if (!sent.startsWith(said)) { fail(CHANGED); quit(); }
      }
      if (name === 'error') fail(STOPPED);
      if (name !== 'done') return;
      stop = d.cut !== true && (stop || d.stopped === true);
      for (const m of (d.machines ?? []) as { label: string; thisChat: string }[]) calls[m.label] = Number(m.thisChat);
      if (d.checked !== undefined) extra = { checked: d.checked, identical: d.identical, fingerprint: d.fingerprint, ...(d.given && { given: d.given }) };
      else if (d.given) extra = { given: d.given };
      over = true;
      say.over({ said, thought, stop, read, known, words, quorum: { seat_calls: calls, ...extra } });
    },
    end() {
      fail(STOPPED);
      if (stream && !res.writableEnded) res.end();
    },
  };
}

const nameOf = (kind: string) => `${kind}${randomBytes(12).toString('hex')}`;

/** An answer to `/v1/chat/completions`. `whole` takes one that isn't sent as it comes, instead of `res`. `fill`: the least bytes a piece is sent in. */
export function chatOut(res: ServerResponse, id: string, { stream, usage, fill = 0 }: { stream: boolean; usage: boolean; fill?: number }, quit: () => void, whole = (status: number, body: Record<string, unknown>) => { if (!res.destroyed) json(res, status, body); }): Out {
  const head = { id: nameOf('chatcmpl-'), created: Math.floor(Date.now() / 1000), model: id };
  return told(res, stream, fill, quit, (write) => {
    const chunk = (delta: object, finish: string | null = null, more: object = {}) => write({ ...head, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }], ...more });
    return {
      open: () => chunk({ role: 'assistant', content: '' }),
      think: (more) => chunk({ reasoning_content: more }),
      say: (more) => chunk({ content: more }),
      fail: (e) => { if (stream) write(refusal(e)); else whole(e.status, refusal(e)); },
      over: ({ said, thought, stop, read, known, words, quorum }) => {
        const finish = stop ? 'stop' : 'length', spent = { prompt_tokens: read, completion_tokens: words, total_tokens: read + words, ...(known !== undefined && { prompt_tokens_details: { cached_tokens: known } }) };
        if (!stream) return whole(200, { ...head, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: said, ...(thought && { reasoning_content: thought }) }, finish_reason: finish }], usage: spent, quorum });
        chunk({}, finish, { quorum });
        if (usage) write({ ...head, object: 'chat.completion.chunk', choices: [], usage: spent });
        write('[DONE]');
      },
    };
  });
}

/** What an app sends to `/v1/responses`, as the chat it stands for. Nothing is kept here between two of them. */
export function readResponse(body: unknown, id: string): Ask & { stream: boolean; format: unknown; told: string | null } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Refused('the body is a JSON object with model and input');
  const b = body as Record<string, unknown>, format = (b.text as { format?: unknown } | undefined)?.format ?? { type: 'text' }, f = format as { type?: unknown; schema?: unknown };
  for (const name of ['previous_response_id', 'conversation', 'prompt']) if (b[name] !== undefined && b[name] !== null) throw new Refused(`${name} is not something this floor does: it keeps no conversations, so send all of it in input`, 400, 'unsupported_parameter', name);
  if (b.background === true) throw new Refused('background is not something this floor does yet', 400, 'unsupported_parameter', 'background');
  const said = typeof b.input === 'string' ? [{ role: 'user', content: b.input }] : b.input;
  if (!Array.isArray(said) || !said.length) throw new Refused('input is some text, or a list of messages', 400, null, 'input');
  const messages = said.filter((m) => m?.type !== 'reasoning').map((m: { type?: unknown; role?: unknown; content?: unknown }) => {
    if (m?.type !== undefined && m.type !== 'message') throw new Refused(`${String(m.type).slice(0, 40)} is not something this floor reads: input takes messages`, 400, null, 'input');
    return { role: m?.role, content: Array.isArray(m?.content) ? m.content.map((p) => (/^(input|output)_text$/.test(p?.type) ? { type: 'text', text: p.text } : p)) : m?.content };
  });
  const told = typeof b.instructions === 'string' && b.instructions ? b.instructions : null;
  try {
    const ask = readAsk({
      model: b.model, messages: [...(told ? [{ role: 'system', content: told }] : []), ...messages], tools: b.tools, tool_choice: b.tool_choice, stream: b.stream, temperature: b.temperature, top_p: b.top_p, max_tokens: b.max_output_tokens,
      response_format: f.type === 'json_schema' ? { type: f.type, json_schema: { schema: f.schema } } : f,
    }, id);
    return { ...ask, format, told };
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    // It is named the way the app wrote it.
    const as: Record<string, string> = { messages: 'input', max_tokens: 'max_output_tokens', response_format: 'text.format' }, was = e.param ?? '';
    throw as[was] ? new Refused(e.message.replaceAll(was, as[was]).replace(', "json_schema": {"name": …, "schema": …}', ', "name": …, "schema": …'), e.status, e.code, as[was]) : e;
  }
}

/** An answer to `/v1/responses`, OpenAI's newer way: the whole of it as an object that fills up, and every step of that by name. */
export function responseOut(res: ServerResponse, id: string, ask: Pick<ReturnType<typeof readResponse>, 'stream' | 'format' | 'told' | 'most' | 'temperature' | 'topP'>, fill: number, quit: () => void): Out {
  const { stream } = ask, about = {
    id: nameOf('resp_'), object: 'response', created_at: Math.floor(Date.now() / 1000), model: id, instructions: ask.told, max_output_tokens: ask.most ?? null, temperature: ask.temperature ?? null, top_p: ask.topP ?? null,
    text: { format: ask.format }, tools: [], tool_choice: 'auto', parallel_tool_calls: true, previous_response_id: null, reasoning: { effort: null, summary: null }, store: false, truncation: 'disabled', metadata: {}, user: null,
  };
  const item = nameOf('msg_'), at = { item_id: item, output_index: 0, content_index: 0 }, part = (text: string) => ({ type: 'output_text', text, annotations: [], logprobs: [] });
  const message = (status: string, content: object[]) => ({ id: item, type: 'message', status, role: 'assistant', content }), begun = { ...about, status: 'in_progress', error: null, incomplete_details: null, output: [], usage: null };
  return told(res, stream, fill, quit, (write) => {
    let n = 0;
    const tell = (type: string, more: object) => write({ type, sequence_number: n++, ...more }, type);
    return {
      open() {
        tell('response.created', { response: begun }); tell('response.in_progress', { response: begun });
        tell('response.output_item.added', { output_index: 0, item: message('in_progress', []) }); tell('response.content_part.added', { ...at, part: part('') });
      },
      // What it thinks isn't part of the answer, and this format wants it left out unless there is a summary.
      think() {},
      say: (more) => tell('response.output_text.delta', { ...at, delta: more, logprobs: [] }),
      fail(e) {
        if (!stream) { if (!res.destroyed) json(res, e.status, refusal(e)); return; }
        tell('response.failed', { response: { ...begun, status: 'failed', error: { code: 'server_error', message: e.message } } });
      },
      over({ said, stop, read, known, words, quorum }) {
        const done = message(stop ? 'completed' : 'incomplete', [part(said)]), all = {
          ...about, status: stop ? 'completed' : 'incomplete', error: null, incomplete_details: stop ? null : { reason: 'max_output_tokens' }, output: [done],
          usage: { input_tokens: read, input_tokens_details: { cached_tokens: known ?? 0 }, output_tokens: words, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: read + words }, quorum,
        };
        if (!stream) { if (!res.destroyed) json(res, 200, all); return; }
        tell('response.output_text.done', { ...at, text: said, logprobs: [] }); tell('response.content_part.done', { ...at, part: part(said) }); tell('response.output_item.done', { output_index: 0, item: done });
        tell(stop ? 'response.completed' : 'response.incomplete', { response: all });
      },
    };
  });
}

/** The site's host sends an answer on in blocks of this size, so its word for word needs pieces no smaller. */
export const SITE_BLOCK = 4096;

/** Answers `/v1/models`, `/v1/chat/completions` and `/v1/responses`. False when the request is for something else. */
export async function openAi(req: IncomingMessage, res: ServerResponse, path: string, served: Served, fill = 0): Promise<boolean> {
  const model = { id: served.id, object: 'model', created: Math.floor(served.since / 1000), owned_by: served.owner };
  if (req.method === 'GET' && path === '/v1/models') { json(res, 200, { object: 'list', data: [model] }); return true; }
  if (req.method === 'GET' && path.startsWith('/v1/models/')) {
    const known = decodeURIComponent(path.slice(11)).toLowerCase() === served.id.toLowerCase();
    json(res, known ? 200 : 404, known ? model : refusal(new Refused(`the model here is ${served.id}`, 404, 'model_not_found', 'model')));
    return true;
  }
  const newer = path === '/v1/responses';
  if (req.method !== 'POST' || (!newer && path !== '/v1/chat/completions')) return false;
  try {
    let body: unknown;
    try { body = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8')); } catch { throw new Refused('the body is not JSON this floor can read'); }
    let quit = () => {};
    // The answer opens only once the floor has agreed to the question, so a refusal still has its own status.
    if (newer) {
      const ask = readResponse(body, served.id), start = served.take(ask, req.headers.authorization);
      quit = start(responseOut(res, served.id, ask, fill, () => quit()));
    } else {
      const ask = readAsk(body, served.id), start = served.take(ask, req.headers.authorization);
      quit = start(chatOut(res, served.id, { ...ask, fill }, () => quit()));
    }
    res.on('close', () => { if (!res.writableFinished) quit(); });
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    if (e.status === 429) res.setHeader('retry-after', '20');
    json(res, e.status, refusal(e));
  }
  return true;
}
