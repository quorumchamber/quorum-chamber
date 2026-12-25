// The Model Context Protocol in front of a floor, so an agent such as Claude Code or Cursor can use it as a tool.
// One request, one JSON answer, nothing kept between two of them. The revision of July 2026 works that way by itself.
// Clients from before it open with a handshake, and get the one they expect.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readBody } from './http.ts';

export const NOW = '2026-07-28', BEFORE = ['2025-11-25', '2025-06-18'];
const SAYS = 'io.modelcontextprotocol/protocolVersion', CAN = 'io.modelcontextprotocol/clientCapabilities', WHO = 'io.modelcontextprotocol/serverInfo';
const DAY = 86_400_000;

export type Args = Record<string, unknown>;
export type Tool = {
  name: string; title: string; description: string; inputSchema: { type: 'object'; properties: Record<string, object>; required?: string[]; additionalProperties: false };
  /** The text the agent reads. `left` is called when nobody waits for it any more. Throws `Sorry` to tell the agent what went wrong. */
  run(args: Args, left: (then: () => void) => void): Promise<string>;
};
export type Agents = { name: string; title: string; version: string; instructions: string; tools: Tool[]; /** Where a person who opens the address in a browser belongs. */ page: string };

/** Something the agent can read and act on: another argument, or another minute. */
export class Sorry extends Error {}

class Bad extends Error {
  constructor(readonly code: number, message: string, readonly status: number, readonly data?: object) { super(message); }
}

type Call = { id?: unknown; method?: unknown; params?: { name?: unknown; arguments?: unknown; protocolVersion?: unknown; _meta?: Record<string, unknown> } };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** True when the request opens with the July 2026 revision, which says who it is every time. Refuses what that revision refuses. */
function modern(req: IncomingMessage, c: Call): boolean {
  const meta = c.params?._meta, says = meta?.[SAYS], head = one(req.headers['mcp-protocol-version']);
  if (says === undefined) {
    if (head === NOW || c.method === 'server/discover') throw new Bad(-32602, `every request names its version in _meta["${SAYS}"]`, 400);
    if (head !== undefined && !BEFORE.includes(head) && head !== '2025-03-26') throw new Bad(-32022, 'Unsupported protocol version', 400, { supported: [NOW, ...BEFORE], requested: head });
    return false;
  }
  if (says !== NOW) throw new Bad(-32022, 'Unsupported protocol version', 400, { supported: [NOW, ...BEFORE], requested: says });
  if (head !== says) throw new Bad(-32020, 'the MCP-Protocol-Version header and _meta name different versions', 400);
  if (one(req.headers['mcp-method']) !== c.method) throw new Bad(-32020, 'the Mcp-Method header and the body name different methods', 400);
  if (c.method === 'tools/call' && one(req.headers['mcp-name']) !== c.params?.name) throw new Bad(-32020, 'the Mcp-Name header and the body name different tools', 400);
  if (typeof meta![CAN] !== 'object' || meta![CAN] === null) throw new Bad(-32602, `every request says what the client can do in _meta["${CAN}"]`, 400);
  return true;
}

async function answer(c: Call, now: boolean, a: Agents, left: (then: () => void) => void): Promise<object> {
  const is = { name: a.name, title: a.title, version: a.version };
  const done = (v: object) => (now ? { resultType: 'complete', ...v, _meta: { [WHO]: is } } : v);
  if (now && c.method === 'server/discover') return done({ supportedVersions: [NOW, ...BEFORE], capabilities: { tools: {} }, instructions: a.instructions, ttlMs: DAY, cacheScope: 'public' });
  if (!now && c.method === 'initialize') {
    const asked = String(c.params?.protocolVersion);
    return { protocolVersion: BEFORE.includes(asked) ? asked : BEFORE[0], capabilities: { tools: {} }, serverInfo: is, instructions: a.instructions };
  }
  if (!now && c.method === 'ping') return {};
  if (c.method === 'tools/list') {
    const tools = a.tools.map(({ run: _, ...t }) => ({ ...t, annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }));
    return done({ tools, ...(now && { ttlMs: DAY, cacheScope: 'public' }) });
  }
  if (c.method === 'tools/call') {
    const tool = a.tools.find((t) => t.name === c.params?.name), args = c.params?.arguments ?? {};
    if (!tool) throw new Bad(-32602, `Unknown tool: ${String(c.params?.name).slice(0, 64)}`, 200);
    if (typeof args !== 'object' || Array.isArray(args)) throw new Bad(-32602, 'arguments is an object', 200);
    try {
      return done({ content: [{ type: 'text', text: await tool.run(args as Args, left) }], isError: false });
    } catch (e) {
      if (!(e instanceof Sorry)) throw e;
      return done({ content: [{ type: 'text', text: e.message }], isError: true });
    }
  }
  // Before July 2026 a 404 means the session is gone, and there is none to lose.
  throw new Bad(-32601, `Method not found: ${String(c.method).slice(0, 64)}`, now ? 404 : 200);
}

/** Any site may call this: it reads no cookie, knows nobody and changes nothing, so the Origin of a request makes no difference. */
export async function mcp(req: IncomingMessage, res: ServerResponse, a: Agents): Promise<void> {
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'GET' && req.headers.accept?.includes('text/html')) { res.writeHead(302, { location: a.page }); return void res.end(); }
  if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return json(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'This address takes POST. It keeps no stream and no session.' } }); }
  let id: unknown = null;
  try {
    let c: Call;
    try { c = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8')); } catch { throw new Bad(-32700, 'the body is not JSON', 400); }
    if (typeof c !== 'object' || c === null || Array.isArray(c) || typeof c.method !== 'string') throw new Bad(-32600, 'the body is one JSON-RPC request', 400);
    // What a client tells us without an id wants no answer.
    if (c.id === undefined) { res.writeHead(202); return void res.end(); }
    if (typeof c.id !== 'string' && typeof c.id !== 'number') throw new Bad(-32600, 'an id is a string or a number', 400);
    id = c.id;
    const now = modern(req, c), leave: (() => void)[] = [];
    res.on('close', () => { if (!res.writableFinished) for (const f of leave) f(); });
    const result = await answer(c, now, a, (f) => leave.push(f));
    if (!res.destroyed) json(res, 200, { jsonrpc: '2.0', id, result });
  } catch (e) {
    if (res.destroyed) return;
    if (e instanceof Bad) return json(res, e.status, { jsonrpc: '2.0', id, error: { code: e.code, message: e.message, ...(e.data && { data: e.data }) } });
    console.error('mcp:', (e as Error).message);
    json(res, 200, { jsonrpc: '2.0', id, error: { code: -32603, message: 'something went wrong here; please ask again' } });
  }
}
