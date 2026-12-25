// The paid door of a floor: OpenAI's chat format with x402 in front of it. Ask, and the answer is made and sealed; pay the
// cent it asks for, and it opens. `/pay/v1/watch` is the same for a page: it shows the seats at work, without the words.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readBody, sse, type Out } from '../http.ts';
import { chatOut, readAsk, Refused, refusal, type Ask } from '../openai.ts';
import { MAINNET, Unpaid, type Till } from './till.ts';

export type PayDoor = {
  till: Till;
  /** The name an app asks for. */
  id: string;
  experts: number;
  /** Looks a question over and throws `Refused`, or gives back what puts it in line. That returns what stops the answer. */
  take(ask: Ask): (out: Out) => () => void;
  /** Resolves when the holders have looked at what was just said, or after a moment. */
  looked(): Promise<void>;
};

const CHAT = '/pay/v1/chat/completions', WATCH = '/pay/v1/watch', ANSWER = /^\/pay\/a\/([0-9a-f]{64})$/;

function ask402(res: ServerResponse, q: { header: string; body: object }) {
  res.setHeader('PAYMENT-REQUIRED', q.header);
  res.setHeader('cache-control', 'no-store');
  json(res, 402, q.body);
}

/** False when the request is for something else. */
export async function payDoor(req: IncomingMessage, res: ServerResponse, path: string, d: PayDoor): Promise<boolean> {
  if (!path.startsWith('/pay/')) return false;
  const { till } = d;
  res.setHeader('access-control-expose-headers', 'PAYMENT-REQUIRED, PAYMENT-RESPONSE');
  try {
    if (req.method === 'GET' && path === '/pay/v1/status') { json(res, 200, till.view()); return true; }
    const one = ANSWER.exec(path);
    if (req.method === 'GET' && one) {
      if (till.has(one[1])) ask402(res, await till.ask(one[1])); else json(res, 404, refusal(new Refused('nobody is holding that answer any more; ask again', 404, 'gone')));
      return true;
    }
    if (path !== CHAT && path !== WATCH) { json(res, 404, { error: 'not found' }); return true; }
    const raw = req.method === 'POST' ? await readBody(req, 256 * 1024) : Buffer.alloc(0), pays = req.headers['payment-signature'];
    if (path === CHAT && typeof pays === 'string') {
      const got = await till.take(pays);
      res.setHeader('PAYMENT-RESPONSE', got.header);
      res.setHeader('cache-control', 'no-store');
      json(res, 200, got.body);
      return true;
    }
    // Directories of paid services knock without a question. They are told the terms.
    if (!raw.length || raw.toString('utf8').trim() === '{}') { ask402(res, till.sample()); return true; }
    let body: unknown;
    try { body = JSON.parse(raw.toString('utf8')); } catch { throw new Refused('the body is not JSON this floor can read'); }
    const ask = readAsk(body, d.id);
    if (ask.stream) throw new Refused('a paid answer comes whole, once it is paid for; leave stream out', 400, 'unsupported_parameter', 'stream');
    const start = d.take(ask), watch = path === WATCH;
    const seats = new Set<number>(), looked: { is?: Map<string, number> } = {};
    let quit = () => {};
    const whole = async (status: number, answer: Record<string, any>) => {
      if (status !== 200) { if (watch) { sse(res, 'error', { message: answer.error?.message }); res.end(); } else if (!res.destroyed) json(res, status, answer); return; }
      await d.looked();
      const { quorum, usage, choices } = answer, words = choices[0].message.content as string;
      const seal = await till.keep({ words, tokens: usage.completion_tokens, calls: Object.values((quorum?.seat_calls ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0), seats: seats.size, looked: looked.is ?? [], body: answer });
      const q = await till.ask(seal);
      if (res.destroyed) return;
      if (watch) { sse(res, 'sealed', q.body); res.end(); } else ask402(res, q);
    };
    const inner = chatOut(res, d.id, { stream: false, usage: false }, () => quit(), (s, b) => void whole(s, b).catch((e: Error) => {
      console.error('till:', e.message);
      if (watch) { sse(res, 'error', { message: 'the answer could not be sealed; please ask again' }); res.end(); } else if (!res.headersSent && !res.destroyed) json(res, 503, refusal(new Refused('the answer could not be sealed; please ask again', 503, 'till')));
    }));
    if (watch) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    quit = start({
      event(name, data) {
        const v = data as Record<string, any>;
        if (name === 'prefill') (v.heat as number[]).forEach((n, s) => { if (n) seats.add(s); });
        if (name === 'token') (v.e as number[][]).forEach((l, at) => l.forEach((e) => seats.add(at * d.experts + e)));
        if (name === 'done') looked.is = v.looked;
        inner.event(name, data);
        if (!watch) return;
        if (name === 'queue' || name === 'prefill') sse(res, name, v);
        if (name === 'token') sse(res, name, { i: v.i, e: v.e });
      },
      end: () => inner.end(),
    });
    res.on('close', () => { if (!res.writableFinished) quit(); });
  } catch (e) {
    if (e instanceof Unpaid) {
      // A client that pays reads the terms again and may try once more, so what went wrong comes with fresh ones.
      const header = String(req.headers['payment-signature'] ?? ''), seal = header && (() => { try { return till.read(header).seal; } catch { return ''; } })();
      const again = seal && till.has(seal) ? await till.ask(seal, e.message).catch(() => till.sample(e.message)) : till.sample(e.message);
      res.setHeader('PAYMENT-RESPONSE', Buffer.from(JSON.stringify({ success: false, errorReason: e.code, transaction: '', network: till.o.network ?? MAINNET })).toString('base64'));
      ask402(res, again);
    } else if (e instanceof Refused) {
      if (e.status === 429) res.setHeader('retry-after', '20');
      json(res, e.status, refusal(e));
    } else throw e;
  }
  return true;
}
