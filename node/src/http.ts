// What the servers that stream answers share.
import type { IncomingMessage, ServerResponse } from 'node:http';

export function sse(res: ServerResponse, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Where the events of one answer go: the page that asked, or an app that expects another format. */
export type Out = { event(name: string, data: unknown): void; end(): void };
export const sseOut = (res: ServerResponse): Out => ({ event: (name, data) => sse(res, name, data), end: () => void res.end() });

/** Lets any page call this server. True when the request was only a browser asking whether it may. */
export function cors(req: IncomingMessage, res: ServerResponse): boolean {
  res.setHeader('access-control-allow-origin', '*');
  if (req.method !== 'OPTIONS') return false;
  res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': req.headers['access-control-request-headers'] ?? 'content-type, authorization' });
  res.end();
  return true;
}

export function json(res: ServerResponse, status: number, v: unknown) {
  const b = Buffer.from(JSON.stringify(v));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': b.length });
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
