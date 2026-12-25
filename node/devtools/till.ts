// The till, end to end on a local validator (127.0.0.1 only): somebody asks the paid door, the answer comes back sealed, x402's
// own client pays the cent it asks for, and in that one transaction most of it lands with the holder who checked the answer.
// The official client is no dependency of ours: install @x402/fetch, @x402/core and @x402/svm somewhere and name the folder.
//
//   X402_CLIENT=/path/to/folder npx tsx devtools/till.ts
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Keypair } from '@solana/web3.js';
import { sealOf, Till } from '../src/real/till.ts';
import { randomChamber } from '../test/random-moe.ts';
import { houseChain, MODEL } from './house.ts';
import { RPC, until } from './testchain.ts';

const folder = process.env.X402_CLIENT;
if (!folder) throw new Error('set X402_CLIENT to a folder with @x402/fetch, @x402/core and @x402/svm installed');
const from = createRequire(pathToFileURL(join(folder, 'x.js'))), official = (name: string) => from(name);

async function main() {
  const { conn, usdc, fund, pay, wallet, second, money, close } = await houseChain();
  const key = await fund(0.05, 0n), shop = await fund(0.01, 0n), buyer = await fund(0, 0n), poor = await fund(0, 0n);
  // The holder's wallet gets its USDC account here, as it would with its first payout.
  for (const [w, n] of [[shop, 0n], [buyer, 1n], [wallet, 0n]] as const) await pay(w.publicKey, n);
  const till = (before?: ConstructorParameters<typeof Till>[0]['before']) => new Till({ before, conn, key, payTo: shop.publicKey, usdc, priceMicro: 10_000n, model: MODEL, url: 'https://quorumchamber.com/pay/v1/chat/completions' });
  const room = await randomChamber({ second, till }), door = `${room.url}/pay/v1/chat/completions`;
  await until('the second look', () => room.floor.house !== null);

  const { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } = official('@x402/fetch'), { ExactSvmScheme } = official('@x402/svm/exact/client'), { createKeyPairSignerFromBytes } = official('@solana/kit');
  // Left alone it pays in USDC and other coins it knows; the one on this chain was minted a minute ago.
  const payingAs = async (who: Keypair) => wrapFetchWithPayment(fetch, x402Client.fromConfig({ schemes: [], spendControls: { allowedAssets: true } }).register('solana:*', new ExactSvmScheme(await createKeyPairSignerFromBytes(who.secretKey), { rpcUrl: RPC })));
  const question = (content: string) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }], max_tokens: 24, seed: 's' }) });

  const sealed = await fetch(door, question('what does a cent buy?')), told = await sealed.text(), free = await (await fetch(`${room.url}/v1/chat/completions`, question('what does a cent buy?'))).json() as any, words = free.choices[0].message.content as string;
  assert.equal(sealed.status, 402);
  assert.ok(sealed.headers.get('payment-required'));
  assert.ok(!told.includes(JSON.stringify(words).slice(1, -1)), 'the words went out before they were paid for');
  assert.equal(JSON.parse(told).quorum.goes_to[0].wallet, wallet.publicKey.toBase58());

  const had = { buyer: await money(buyer.publicKey), sol: await conn.getBalance(key.publicKey) }, t0 = performance.now();
  const res = await (await payingAs(buyer))(door, question('what does a cent buy?')) as Response, got = await res.json() as any, ms = performance.now() - t0;
  assert.equal(res.status, 200, JSON.stringify(got).slice(0, 400));
  const { receipt } = got.quorum, said = got.choices[0].message.content;
  assert.equal(said, words, 'a paid answer has the words the same question gets for free');
  assert.equal(sealOf(receipt.nonce, said), receipt.seal);
  assert.equal(decodePaymentResponseHeader(res.headers.get('payment-response')).transaction, receipt.transaction);
  const on = await conn.getTransaction(receipt.transaction, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  assert.ok(on && !on.meta!.err);
  assert.ok(on.meta!.logMessages!.some((l) => l.includes(`quorum/${MODEL}/${receipt.seal}`)), 'the memo on chain names the answer');
  assert.deepEqual([had.buyer - await money(buyer.publicKey), await money(wallet.publicKey), await money(shop.publicKey)], [10_000n, 9_000n, 1_000n]);
  const fee = had.sol - await conn.getBalance(key.publicKey);
  assert.ok(fee > 0 && fee < 12_000, `the till spent ${fee} lamports`);
  assert.equal(await conn.getBalance(buyer.publicKey), 0, 'whoever pays needs no SOL');
  console.log(`paid with x402's own client in ${ms.toFixed(0)} ms: 1 cent out of the buyer's wallet, 0.9 to the holder who checked ${receipt.paid[0].calls_checked} calls, 0.1 to the till, ${fee} lamports of fees on the till`);

  await assert.rejects((await payingAs(poor))(door, question('and with nothing in it?')).then(async (r: Response) => { throw new Error(`${r.status} ${(await r.json() as any).error}`); }), /402 .*USDC/);
  const view = (await (await fetch(`${room.url}/v1/status`)).json() as any).till;
  assert.deepEqual([view.answers, view.micro, view.toSeatsMicro, view.last[0].transaction], [1, '10000', '9000', receipt.transaction]);
  const events = (await (await fetch(`${room.url}/pay/v1/watch`, question('and to look at?'))).text()).trim().split('\n\n').map((e) => { const [a, b] = e.split('\n'); return { name: a.slice(7), data: JSON.parse(b.slice(6)) }; });
  assert.deepEqual([...new Set(events.map((e) => e.name))], ['queue', 'prefill', 'token', 'sealed']);
  assert.ok(events.filter((e) => e.name === 'token').every((e) => Object.keys(e.data).join() === 'i,e'));
  const again = await fetch(`${room.url}/pay/a/${events.at(-1)!.data.quorum.seal}`);
  assert.equal(again.status, 402);
  assert.equal(JSON.parse(await again.text()).quorum.seal, events.at(-1)!.data.quorum.seal);
  console.log('a wallet without USDC opens nothing, a page sees the seats at work and not the words, and the count is right');
  await room.close();
  await close();
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
