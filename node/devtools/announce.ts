// Telling two public lists that the site exists. Neither needs an account: both check a file on our own domain instead.
//   MCP registry  registry.modelcontextprotocol.io, where agents' catalogs look for servers. We list https://quorumchamber.com/mcp.
//   IndexNow      Bing, Naver, Yandex and the others that share it. We hand over the addresses in our own sitemap.
//
//   npx tsx devtools/announce.ts keys                 makes the key and writes the two proof files into web/public (deploy the site after)
//   npx tsx devtools/announce.ts mcp [--send]         prints what would be listed. --send lists it
//   npx tsx devtools/announce.ts search [--send]      prints how many addresses would be sent. --send sends them
//
// A listing is public and a version can't be edited afterwards, only replaced or marked deleted, so nothing goes out without --send.
import { createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const DOMAIN = 'quorumchamber.com', SITE = `https://${DOMAIN}`, AGENT = 'quorumchamber';
const ROOT = new URL('../../', import.meta.url), KEY = fileURLToPath(new URL('.local/keys/site-ed25519.hex', ROOT)), PUBLIC = fileURLToPath(new URL('web/public/', ROOT));

export const LISTING = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
  name: 'com.quorumchamber/quorum',
  title: 'Quorum',
  description: 'Ask a live open AI split across several computers, and find which of its 1,024 experts you are.',
  version: '1.0.0',
  websiteUrl: `${SITE}/agents/`,
  remotes: [{ type: 'streamable-http', url: `${SITE}/mcp` }],
};

const keyOf = (seed: string) => createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed, 'hex')]), format: 'der', type: 'pkcs8' });
/** The line the registry fetches from /.well-known/mcp-registry-auth. */
export const proofOf = (seed: string) => `v=MCPv1; k=ed25519; p=${createPublicKey(keyOf(seed)).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')}`;
/** What proves the domain is ours: the time, signed. The registry takes it for fifteen seconds. */
export function loginOf(seed: string, now = new Date()) {
  const timestamp = `${now.toISOString().slice(0, 19)}Z`;
  return { domain: DOMAIN, timestamp, signed_timestamp: sign(null, Buffer.from(timestamp), keyOf(seed)).toString('hex') };
}

async function post(url: string, body: unknown, more: Record<string, string> = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', 'user-agent': AGENT, ...more }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}: ${text.slice(0, 400)}`);
  return { status: r.status, text };
}

export async function list(seed: string, registry = 'https://registry.modelcontextprotocol.io') {
  const { registry_token: token } = JSON.parse((await post(`${registry}/v0/auth/http`, loginOf(seed))).text) as { registry_token?: string };
  if (!token) throw new Error('the registry gave no token');
  return JSON.parse((await post(`${registry}/v0/publish`, LISTING, { authorization: `Bearer ${token}` })).text) as unknown;
}

export const addressesIn = (sitemap: string) => [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).filter((u) => new URL(u).host === DOMAIN);
export async function tell(key: string, urls: string[], engine = 'https://api.indexnow.org') {
  if (!urls.length || urls.length > 10_000) throw new Error(`${urls.length} addresses, and it takes 1 to 10,000`);
  return (await post(`${engine}/indexnow`, { host: DOMAIN, key, keyLocation: `${SITE}/${key}.txt`, urlList: urls })).status;
}

const searchKey = () => readdirSync(PUBLIC).map((f) => /^([0-9a-f]{32})\.txt$/.exec(f)?.[1]).find((k) => k);
async function live(path: string, want: string) {
  const r = await fetch(`${SITE}${path}`, { redirect: 'manual', headers: { accept: 'text/plain', 'user-agent': 'mcp-registry/1.0' } });
  if (r.status !== 200 || (await r.text()).trim() !== want) throw new Error(`${SITE}${path} doesn't have the proof yet (${r.status}). Deploy the site first.`);
}

async function main([what, flag]: string[]) {
  const send = flag === '--send';
  if (what === 'keys') {
    if (!existsSync(KEY)) writeFileSync(KEY, randomBytes(32).toString('hex'), { mode: 0o600 });
    mkdirSync(`${PUBLIC}.well-known`, { recursive: true });
    writeFileSync(`${PUBLIC}.well-known/mcp-registry-auth`, `${proofOf(readFileSync(KEY, 'utf8').trim())}\n`);
    const k = searchKey() ?? randomBytes(16).toString('hex');
    writeFileSync(`${PUBLIC}${k}.txt`, k);
    return console.log('proof files are in web/public. Deploy the site, then run mcp or search.');
  }
  if (what === 'mcp') {
    console.log(JSON.stringify(LISTING, null, 2));
    const seed = readFileSync(KEY, 'utf8').trim();
    await live('/.well-known/mcp-registry-auth', proofOf(seed));
    console.log('the proof is on the site');
    return console.log(send ? JSON.stringify(await list(seed), null, 2) : 'nothing sent. Add --send to list it.');
  }
  if (what === 'search') {
    const key = searchKey();
    if (!key) throw new Error('run keys first');
    await live(`/${key}.txt`, key);
    const urls = addressesIn(await (await fetch(`${SITE}/sitemap.xml`)).text());
    console.log(`${urls.length} addresses, from ${urls[0]} to ${urls.at(-1)}`);
    return console.log(send ? `sent, answered ${await tell(key, urls)}` : 'nothing sent. Add --send to send them.');
  }
  throw new Error('say keys, mcp or search');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch((e: Error) => { console.error(e.message); process.exit(1); });
