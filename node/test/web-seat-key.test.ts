// The site makes a holder's key in the browser. It has to be the one a node makes, or the floor would turn it away.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { TOKENS_A_DAY } from '../src/real/floor-server.ts';
import { PASS_DAYS, makeKey, makePass, readKey, readPass, today } from '../src/seat/key.ts';

test('a browser and a node make the same key', async () => {
  const web = await import(new URL('../../web/src/lib/seatKey.ts', import.meta.url).href) as { TOKENS_A_DAY: number; makeKey: (m: Uint8Array, s: (b: Uint8Array) => Promise<Uint8Array>, until?: number) => Promise<string> };
  for (let i = 0; i < 20; i++) {
    const k = Keypair.generate(), sign = signer(k.secretKey), until = today() + i, here = await web.makeKey(k.publicKey.toBytes(), async (m) => sign(m), until);
    assert.equal(here, await makeKey(k.publicKey.toBytes(), sign, until));
    assert.deepEqual(readKey(here), { machine: k.publicKey.toBase58(), until });
  }
  const k = Keypair.generate(), sign = signer(k.secretKey);
  assert.equal(await web.makeKey(k.publicKey.toBytes(), async (m) => sign(m)), await makeKey(k.publicKey.toBytes(), sign), 'and for as long');
  assert.equal(web.TOKENS_A_DAY, TOKENS_A_DAY, 'the seat page promises what the floor gives');
});

test('a browser and a node lend the same pass, and the page that is opened with it reads what it lends', async () => {
  type Make = (m: Uint8Array, s: (b: Uint8Array) => Promise<Uint8Array>, o: { tokens: number; number: number; until?: number }) => Promise<string>;
  const web = await import(new URL('../../web/src/lib/seatKey.ts', import.meta.url).href) as { makePass: Make; PASS_DAYS: number; lends: (share: number) => number };
  const { passSays } = await import(new URL('../../web/src/lib/friendPass.ts', import.meta.url).href) as { passSays: (p: string) => { until: number; tokens: number } | null };
  for (const [tokens, number] of [[2_000, 1], [100, 65_535], [54_321, 70_000], [6_553_500, 0]] as const) {
    const k = Keypair.generate(), sign = signer(k.secretKey), here = await web.makePass(k.publicKey.toBytes(), async (m) => sign(m), { tokens, number });
    assert.equal(here, await makePass(k.publicKey.toBytes(), sign, { tokens, number }));
    const read = readPass(here);
    assert.deepEqual(passSays(here), { until: read.until, tokens: read.tokens });
    assert.equal(passSays(here.slice(0, -2)), null);
  }
  assert.equal(web.PASS_DAYS, PASS_DAYS);
  assert.deepEqual([54_000, 6_750, 843, 100].map(web.lends), [2_000, 2_000, 400, 100]);
});
