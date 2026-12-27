// What the servers that stream answers share.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/** `fill`: no fewer bytes than this at a time. A comment in front, which every reader skips, carries a short event through a host that waits for a full block. */
export function sse(res: ServerResponse, event: string, data: unknown, fill = 0) {
  if (res.writableEnded || res.destroyed) return;
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`, rest = fill - Buffer.byteLength(line);
  res.write(rest > 4 ? `:${' '.repeat(rest - 3)}\n\n${line}` : line);
}

/** Where the events of one answer go: the page that asked, or an app that expects another format. */
export type Out = { event(name: string, data: unknown): void; end(): void };
export const sseOut = (res: ServerResponse, fill = 0): Out => ({ event: (name, data) => sse(res, name, data, fill), end: () => void res.end() });

/** Lets any page call this server. True when the request was only a browser asking whether it may. */
export function cors(req: IncomingMessage, res: ServerResponse): boolean {
  res.setHeader('access-control-allow-origin', '*');
  if (req.method !== 'OPTIONS') return false;
  res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': req.headers['access-control-request-headers'] ?? 'content-type, authorization', 'access-control-max-age': '7200' });
  res.end();
  return true;
}

export function json(res: ServerResponse, status: number, v: unknown) {
  const b = Buffer.from(JSON.stringify(v));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': b.length });
  res.end(b);
}

/** Words and nothing around them, for a terminal or a file. */
export function asText(res: ServerResponse, status: number, s: string) {
  const b = Buffer.from(s);
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'content-length': b.length, 'cache-control': 'no-store, no-transform' });
  res.end(b);
}

export function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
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

export type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<unknown>;
/** Takes the port before a model is ready, which can be an hour. The host sees a live program, and whoever asks hears how far it is. */
export async function openEarly(port: number, host: string, model: string): Promise<{ url: string; step: string; hand: (to: Handler) => void; server: Server }> {
  let to: Handler | null = null;
  const early: Handler = async (req, res) => {
    if (cors(req, res)) return;
    const { pathname } = new URL(req.url ?? '/', 'http://early');
    if (req.method === 'GET' && pathname === '/healthz') return json(res, 200, { ok: true, phase: 'loading', step: front.step });
    if (req.method === 'GET' && pathname === '/v1/status') return json(res, 200, { model, phase: 'loading', step: front.step });
    res.setHeader('retry-after', '30');
    return json(res, 503, { error: { message: `${model} is still loading: ${front.step}`, type: 'server_error', code: 'not_ready' } });
  };
  const server = createServer((req, res) => { (to ?? early)(req, res).catch((e: Error) => { console.error(e); if (res.headersSent) res.end(); else json(res, 500, { error: 'this machine could not take that' }); }); });
  server.requestTimeout = 0;
  await new Promise<void>((ok, no) => server.once('error', no).listen(port, host, ok));
  const a = server.address(), front = { url: `http://${host}:${typeof a === 'object' && a ? a.port : port}`, step: 'starting', hand: (h: Handler) => { to = h; }, server };
  return front;
}
