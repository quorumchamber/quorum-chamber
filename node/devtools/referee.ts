// Two computers answer the same GLM-5.2 expert call and one of them is wrong. A Solana program says which, by doing one row.
// On a validator of our own, with made-up weights at the real size. The site runs the same disputes
// in the reader's browser (web/src/lib/dispute.ts); test/dispute.test.ts holds it to the compute units written down here.
//   (cd onchain && cargo-build-sbf --arch v3 --no-default-features --sbf-out-dir target/court) && cd node && npx tsx devtools/referee.ts [--out ../onchain/proof/disputes.json]
import { writeFileSync } from 'node:fs';
import { Keypair, SystemProgram, TransactionInstruction, type PublicKey } from '@solana/web3.js';
import { DISPUTE, LIES, Model, asked, evidence, narrowed, parted, tell, work, type Run } from '../../web/src/lib/dispute.ts';
import { madeUpInput, madeUpSeat, squeeze } from '../../web/src/lib/trial.ts';
import { benchChain } from './bench-chain.ts';

const seat = madeUpSeat(), x = squeeze(madeUpInput()), question = asked(x), model = new Model(seat), honest = work(seat, x);
const lies = { bits: LIES.bits(seat, x), round: LIES.round(seat, x), nudge: LIES.nudge(seat, x), weight: LIES.weight(seat, x) };
const other = work(narrowed(seat, (v) => 2 * Math.trunc(v / 2)), x);

const { conn, payer, program, send, attempt, each, used, forget } = await benchChain([], 'court');
const results: { lie: string; step: number; at: number; transactions: number; judge: number; all: number; verdict: number }[] = [];
let wrong = 0;
const other3 = Keypair.generate();
const check = (ok: boolean, what: string) => { console.log(`  ${ok ? 'ok' : 'WRONG'}  ${what}`); if (!ok) wrong++; };

async function dispute(lie: string, a: Run, b: Run, expect: number, tamper = false) {
  const at = Keypair.generate(), keys = [Keypair.generate(), Keypair.generate()], place = parted(a, b)!, proof = evidence(model, question, a, b, place);
  const ix = (data: Uint8Array, signer: { publicKey: PublicKey } | null = payer, writable = false) => new TransactionInstruction({ programId: program, data: Buffer.from(data), keys: [{ pubkey: at.publicKey, isSigner: false, isWritable: true }, ...(signer ? [{ pubkey: signer.publicKey, isSigner: true, isWritable: writable }] : [])] });
  const hand = (p: Uint8Array) => send(tell.hand(p).map((d) => ix(d))), judge = ix(tell.judge(place), null); // Anybody may ask, so nobody has to sign.
  const deposit = await conn.getMinimumBalanceForRentExemption(DISPUTE), made = (lamports = deposit) => SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: at.publicKey, lamports, space: DISPUTE, programId: program });
  const open = ix(tell.open(model, question, [keys[0].publicKey.toBytes(), keys[1].publicKey.toBytes()]));
  forget();
  // In one transaction, or somebody else could open the account in between and close it for the deposit.
  await send([[made(), open]], [at]);
  if (tamper) {
    check((await attempt(ix(tell.sign(0, b), other3), [other3])).error === 36, 'somebody else signs for a side: refused');
    check((await attempt(ix(tell.sign(1, a), keys[0]), [keys[0]])).error === 36, 'one side signs for the other: refused');
    check((await attempt(ix(tell.hand(proof)[0].subarray(0, 99), keys[1]), [keys[1]])).error === 36, 'a side writes over the evidence: refused');
    check((await attempt(open)).error === 30, 'opened a second time: refused');
    check((await attempt(ix(tell.late()))).error === 37, 'nobody signed yet, and one is called late: refused');
    check((await attempt([ix(tell.sign(0, a), keys[0]), ix(tell.late())], [keys[0]])).error === 38, 'called late before the time is up: refused');
    check((await attempt(ix(tell.judge(place)))).error === 33, 'judged before both signed: refused');
  }
  await Promise.all([send([ix(tell.sign(0, a), keys[0])], [keys[0]]), send([ix(tell.sign(1, b), keys[1])], [keys[1]])]);
  if (tamper) {
    // One bit off anywhere in what is handed over, and there is no verdict.
    const places = place.step === 1 ? { 'the question': 100, 'an opened answer': question.length + 5, 'its proof': question.length + 70, 'a weight': question.length + 640 + 9, 'the proof of a row': question.length + 640 + 3_268 + 40 }
      : place.step === 2 ? { 'the middle': 4_000, 'an opened number': a.mixed.length + 3 } : { 'the middle': 900, 'a weight': a.mid.length + 2 * (64 + 288) + 7 };
    for (const [what, where] of Object.entries(places)) {
      const bad = proof.slice();
      bad[where] ^= 1;
      await hand(bad);
      const { error } = await attempt(judge);
      check(error !== null && error >= 40, `one bit of ${what} changed: ${error === null ? 'a verdict' : `refused (${error})`}`);
    }
    await hand(proof);
    const next = await attempt(ix(tell.judge({ ...place, at: place.at + 1 })));
    check(next.error !== null, `the next row's number with this row's evidence: refused (${next.error})`);
    const elsewhere = await attempt(ix(tell.judge({ ...place, step: place.step === 3 ? 1 : 3 })));
    check(elsewhere.error !== null, `a step they didn't part at: refused (${elsewhere.error})`);
  } else await hand(proof);
  const units = await send([judge]), [verdict, how] = (await conn.getAccountInfo(at.publicKey))!.data.subarray(8, 10);
  check(verdict === expect && how === place.step, `${lie}: parted at ${['', 'the middle', 'the rounding', 'the answer'][place.step]}, number ${place.at}. ${proof.length.toLocaleString('en-US')} bytes of evidence, ${units.toLocaleString('en-US')} compute units to judge. Right: ${['none', 'the first', 'the second', 'neither'][verdict]}`);
  if (!tamper) results.push({ lie, ...place, transactions: each.length, judge: units, all: used(), verdict });
  else {
    check((await attempt(judge)).error === 33, 'a second verdict: refused');
    check((await attempt(ix(tell.close(), keys[0], true), [keys[0]])).error === 39, 'a side takes the deposit: refused');
    check((await attempt([ix(tell.close(), payer, true), SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: at.publicKey, lamports: deposit }), open])).error === 30, 'closed, paid for again and opened in one transaction: refused');
  }
  const had = await conn.getBalance(payer.publicKey);
  await send([ix(tell.close(), payer, true)]);
  check((await conn.getAccountInfo(at.publicKey)) === null && (await conn.getBalance(payer.publicKey)) === had + deposit - 5_000, 'closed: the deposit is back and the account is gone');
}

for (const [lie, run] of Object.entries(lies)) {
  await dispute(lie, honest, run, 1);
  await dispute(`${lie}, told first`, run, honest, 2);
}
await dispute('both short of bits', lies.bits, other, 3);
for (const lie of ['bits', 'round', 'nudge'] as const) await dispute(lie, honest, lies[lie], 1, true);
console.log(wrong ? `${wrong} WRONG` : 'every verdict right');
const out = process.argv.indexOf('--out');
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ at: new Date().toISOString().slice(0, 10), results }, null, 1) + '\n');
process.exit(wrong ? 1 : 0);
