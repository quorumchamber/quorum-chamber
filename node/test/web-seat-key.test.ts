// The site makes a holder's key in the browser. It has to be the one a node makes, or the floor would turn it away.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { signer } from '../src/keys.ts';
import { TOKENS_A_DAY } from '../src/real/floor-server.ts';
import { makeKey, readKey, today } from '../src/seat/key.ts';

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
