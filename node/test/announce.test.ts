// The two public lists check a proof on our own domain. These stand-ins check it the way the real ones do.
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { addressesIn, list, LISTING, loginOf, proofOf, tell } from '../devtools/announce.ts';

const SEED = '07'.repeat(32);
type Seen = { path: string; auth?: string; body: Record<string, unknown> };
async function standIn(answer: (s: Seen) => [number, unknown]) {
  const seen: Seen[] = [], srv = createServer((q, r) => {
    let b = '';
    q.on('data', (d) => (b += d)).on('end', () => { const s = { path: q.url!, auth: q.headers.authorization, body: JSON.parse(b) }; seen.push(s); const [code, out] = answer(s); r.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(out)); });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, seen, close: () => srv.close() };
}
/** What the registry does with the line it fetched: read the key out of it, and check the signed time. */
function takes(line: string, login: { timestamp: string; signed_timestamp: string }) {
  const m = /v=MCPv1;\s*k=([^;]+);\s*p=([A-Za-z0-9+/=]+)/.exec(line)!;
  assert.equal(m[1], 'ed25519');
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(m[2], 'base64')]), format: 'der', type: 'spki' });
  return verify(null, Buffer.from(login.timestamp), key, Buffer.from(login.signed_timestamp, 'hex'));
}

test('the signed time matches the proof on the site, and no other', () => {
  const login = loginOf(SEED, new Date('2026-12-25T07:30:00.123Z'));
  assert.equal(login.timestamp, '2026-12-25T07:30:00Z');
  assert.ok(takes(proofOf(SEED), login));
  assert.ok(!takes(proofOf('08'.repeat(32)), login));
  assert.ok(!takes(proofOf(SEED), { ...login, timestamp: '2026-12-25T07:30:01Z' }));
});

test('listing signs in for our own domain, then publishes with the token it was given', async () => {
  const s = await standIn(({ path, body }) => (path === '/v0/auth/http' ? (takes(proofOf(SEED), body as never) ? [200, { registry_token: 'abc' }] : [401, {}]) : [200, { server: body }]));
  await list(SEED, s.url);
  assert.deepEqual(s.seen.map((x) => x.path), ['/v0/auth/http', '/v0/publish']);
  assert.equal(s.seen[0].body.domain, 'quorumchamber.com');
  assert.equal(s.seen[1].auth, 'Bearer abc');
  assert.deepEqual(s.seen[1].body, LISTING);
  s.close();
});

test('a refusal is said out loud and nothing is published', async () => {
  const s = await standIn(() => [401, { detail: 'signature does not match public key' }]);
  await assert.rejects(list(SEED, s.url), /401.*does not match/);
  assert.equal(s.seen.length, 1);
  s.close();
});

test('the listing fits the registry\'s rules', () => {
  assert.match(LISTING.name, /^com\.quorumchamber\/[a-zA-Z0-9._-]+$/);
  for (const [k, most] of [['title', 100], ['description', 100]] as const) assert.ok(LISTING[k].length >= 1 && LISTING[k].length <= most, `${k} is ${LISTING[k].length} long`);
  assert.doesNotMatch(LISTING.description, /private|decentrali|trustless|first|only/i);
});

test('search engines get our own addresses and no one else\'s', async () => {
  const urls = addressesIn('<urlset><url><loc>https://quorumchamber.com/</loc></url><url><loc>https://quorumchamber.com/word/</loc></url><url><loc>https://example.com/</loc></url></urlset>');
  assert.deepEqual(urls, ['https://quorumchamber.com/', 'https://quorumchamber.com/word/']);
  const s = await standIn(() => [202, {}]);
  assert.equal(await tell('ab'.repeat(16), urls, s.url), 202);
  assert.deepEqual(s.seen[0].body, { host: 'quorumchamber.com', key: 'ab'.repeat(16), keyLocation: `https://quorumchamber.com/${'ab'.repeat(16)}.txt`, urlList: urls });
  await assert.rejects(tell('ab', [], s.url), /1 to 10,000/);
  s.close();
});
