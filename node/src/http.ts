// What the servers that stream answers share.
import type { IncomingMessage, ServerResponse } from 'node:http';

export function sse(res: ServerResponse, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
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
