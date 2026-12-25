// The second look, end to end on a local validator (127.0.0.1 only): a small model with made-up weights is listed, a wallet
// claims seats of it and serves them through a relay, the demo's floor answers a chat, the holder looks again at every
// call it can, and the USDC lands in its wallet. Then the floor starts over with nothing on disk and goes on where it was.
//
//   npx tsx devtools/second.ts
import assert from 'node:assert/strict';
import { bitmapLen, bitsOf } from '../src/chain/program.ts';
import { redeemAll } from '../src/seat/redeem.ts';
import { randomChamber } from '../test/random-moe.ts';
import { houseChain, MODEL, U } from './house.ts';
import { until } from './testchain.ts';

async function main() {
  const { conn, reader, cfg, wallet, nodeKey, node, seats, total, seat, second, money, close } = await houseChain();
  const chat = async (room: Awaited<ReturnType<typeof randomChamber>>, prompt: string) => {
    const t0 = performance.now(), text = await (await fetch(`${room.url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt, maxTokens: 24, seed: 's' }) })).text(), ms = performance.now() - t0;
    assert.match(text, /event: done/);
    await room.floor.house!.look.done();
    return { ms, print: text.match(/"fingerprint":"(\w+)"/)![1] };
  };

  const plain = await randomChamber(), before = await fetch(`${plain.url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt: 'who looks twice?', maxTokens: 24, seed: 's' }) }).then((r) => r.text());
  await plain.close();
  const room = await randomChamber({ second });
  await until('the second look', () => room.floor.house !== null);
  const one = await chat(room, 'who looks twice?'), v = room.floor.house!.view();
  assert.equal(one.print, before.match(/"fingerprint":"(\w+)"/)![1], 'the words changed because somebody looked again');
  assert.deepEqual([v.holders, v.seats, v.caught, v.same], [1, 32, 0, v.asked]);
  assert.ok(v.asked > 100, `${v.asked}`);
  const ledger = [...seat.ledgers.values()][0];
  assert.equal(ledger.calls, BigInt(v.asked));
  assert.equal(ledger.best!.cumulative.toString(), v.paidMicro);
  assert.equal(ledger.best!.cumulative, (ledger.calls * cfg.pricePerMCalls * 2n) / U, 'the house pays twice the program\'s price');
  console.log(`a chat of 24 words in ${one.ms.toFixed(0)} ms, then ${v.asked} of its calls again: ${v.same} the same, $${Number(v.paidMicro) / 1e6} signed (local prices are 1,000x)`);

  await room.close();
  const again = await randomChamber({ second });
  await until('the second look after a restart', () => again.floor.house !== null);
  assert.equal(again.floor.house!.pool.replicas[0].calls, ledger.calls, 'a floor with no disk must go on from the voucher it signed');
  await chat(again, 'and after a restart?');
  const w = again.floor.house!.view();
  assert.equal(ledger.calls, BigInt(v.asked + w.asked));
  assert.equal(ledger.best!.cumulative.toString(), w.paidMicro);

  const [r] = await redeemAll({ conn, reader, caller: nodeKey, modelId: MODEL, authority: wallet.publicKey, ledgers: seat.ledgers });
  assert.ok(r.ok, r.error);
  assert.equal(await money(wallet.publicKey), ledger.best!.cumulative);
  await again.floor.house!.meet();
  const { holders, ...list } = await (await fetch(`${again.url}/v1/holders`)).json() as ReturnType<NonNullable<typeof again.floor.house>['who']>, sum = ledger.best!.cumulative.toString();
  assert.deepEqual([list.model, list.seats, list.paidMicro, holders.length], [MODEL, total, sum, 1]);
  assert.deepEqual(holders[0], { wallet: wallet.publicKey.toBase58(), node: node.toBase58(), map: bitsOf(seats, bitmapLen(total)).toString('base64'), count: 32, calls: ledger.calls.toString(), signedMicro: sum, cashedMicro: sum, state: 'here', quietMs: null });
  console.log(`the list says ${holders[0].count} of ${list.seats} seats are held and $${Number(holders[0].cashedMicro) / 1e6} was cashed in`);
  console.log(`after a restart it went on at call ${v.asked + 1}, and the holder's wallet has ${Number(await money(wallet.publicKey)) / 1e6} USDC for ${ledger.calls} calls`);
  await again.close();
  await close();
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
