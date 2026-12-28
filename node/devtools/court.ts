// The referee (onchain/src/judge.rs) on a chain we don't run: one staged dispute, start to finish.
// A machine that worked with one weight of 37,748,736 changed by a step answers against an honest one, with made-up weights.
//
//   npx tsx devtools/court.ts cost                                                       what it would take, asked of the chain
//   npx tsx devtools/court.ts dispute --program <address> --wallet <key.json> [--yes]    open, sign, hand over, judge
//   npx tsx devtools/court.ts close   --program <address> --wallet <key.json> --at <account> [--yes]    the deposit back
//   npx tsx devtools/court.ts rehearse                                                   all of it on a validator of our own
//
// Without --yes nothing is sent. The program itself goes up with the Solana CLI (the lines are in onchain/README.md).
// RPC: --rpc or QUORUM_RPC, else the public mainnet endpoint. Keys are read from the paths given and never printed.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction, type Signer } from '@solana/web3.js';
import { sendIxs } from '../src/chain/send.ts';
import { loadKeypair } from '../src/keys.ts';
import { DISPUTE, Model, asked, evidence, parted, stepped, tell, work } from '../../web/src/lib/dispute.ts';
import { madeUpInput, madeUpSeat, squeeze } from '../../web/src/lib/trial.ts';

const argv = process.argv.slice(2), cmd = argv[0], flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
const need = (name: string) => { const v = flag(name); if (!v) throw new Error(`--${name} is missing`); return v; };
const COURT = new URL('../../onchain/target/court/quorum_expert.so', import.meta.url), sol = (lamports: number) => `${(lamports / LAMPORTS_PER_SOL).toFixed(6)} SOL`;
/** The weight changed in the post and on the picture. */
const WEIGHT = 1_330_651;
/** Paid on top of the 5,000 lamports a signature, in millionths of a lamport for a compute unit. */
const TIP = 20_000;
const limit = (units: number) => [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: TIP })];

async function cost(conn: Connection) {
  const size = readFileSync(COURT).length, [data, stub, dispute] = await Promise.all([size + 45, 36, DISPUTE].map((n) => conn.getMinimumBalanceForRentExemption(n)));
  console.log(`the program, ${size.toLocaleString('en-US')} bytes: ${sol(data + stub)} for as long as it is up`);
  console.log(`one dispute, ${DISPUTE.toLocaleString('en-US')} bytes: ${sol(dispute)}, back when it is closed`);
  return { program: data + stub, dispute };
}

async function dispute(conn: Connection, program: PublicKey, payer: Keypair, yes: boolean) {
  const seat = madeUpSeat(), x = squeeze(madeUpInput()), model = new Model(seat), honest = work(seat, x), lied = work(stepped(seat, WEIGHT).seat, x);
  const place = parted(honest, lied)!, question = asked(x), proof = evidence(model, question, honest, lied, place);
  const at = Keypair.generate(), sides = [Keypair.generate(), Keypair.generate()], pieces = tell.hand(proof);
  console.log(`the two part at step ${place.step}, number ${place.at + 1}: ${proof.length.toLocaleString('en-US')} bytes of evidence in ${pieces.length} pieces`);
  if (!(await conn.getAccountInfo(program))?.executable) throw new Error('no program at that address');
  if (!yes) return console.log(`nothing sent: ${pieces.length + 4} transactions would go out from ${payer.publicKey.toBase58()}. Add --yes to send them.`);
  const ix = (data: Uint8Array, signer?: Signer) => new TransactionInstruction({ programId: program, data: Buffer.from(data), keys: [{ pubkey: at.publicKey, isSigner: false, isWritable: true }, ...(signer ? [{ pubkey: signer.publicKey, isSigner: true, isWritable: false }] : [])] });
  const go = async (what: string, units: number, ixs: TransactionInstruction[], signers: Signer[] = []) => { const s = await sendIxs(conn, [...limit(units), ...ixs], [payer, ...signers]); console.log(`${what}: ${s}`); return s; };
  const had = await conn.getBalance(payer.publicKey), lamports = await conn.getMinimumBalanceForRentExemption(DISPUTE);
  await go('opened', 20_000, [SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: at.publicKey, lamports, space: DISPUTE, programId: program }), ix(tell.open(model, question, [sides[0].publicKey.toBytes(), sides[1].publicKey.toBytes()]), payer)], [at]);
  console.log(`the dispute: ${at.publicKey.toBase58()}`);
  await Promise.all([honest, lied].map((r, i) => go(`side ${i + 1} signed`, 20_000, [ix(tell.sign(i as 0 | 1, r), sides[i])], [sides[i]])));
  await Promise.all(pieces.map((p, i) => go(`evidence ${i + 1}`, 20_000, [ix(p, payer)])));
  const judged = await go('judged', 300_000, [ix(tell.judge(place))]);
  const [right, how] = (await conn.getAccountInfo(at.publicKey, 'confirmed'))!.data.subarray(8, 10), units = (await conn.getTransaction(judged, { commitment: 'confirmed', maxSupportedTransactionVersion: 1 }))?.meta?.computeUnitsConsumed;
  console.log(right === 1 && how === place.step ? `side 1 was right, side 2 lied. ${units?.toLocaleString('en-US')} compute units` : `UNEXPECTED: ${right} ${how}`);
  console.log(`paid ${sol(had - (await conn.getBalance(payer.publicKey, 'confirmed')) - lamports)} in fees, ${sol(lamports)} waits in the dispute`);
  return at.publicKey;
}

async function close(conn: Connection, program: PublicKey, payer: Keypair, at: PublicKey, yes: boolean) {
  const back = (await conn.getAccountInfo(at))?.lamports;
  if (!back) throw new Error('no such dispute');
  if (!yes) return console.log(`nothing sent: ${sol(back)} would come back to ${payer.publicKey.toBase58()}. Add --yes to send it.`);
  await sendIxs(conn, [...limit(20_000), new TransactionInstruction({ programId: program, data: Buffer.from(tell.close()), keys: [{ pubkey: at, isSigner: false, isWritable: true }, { pubkey: payer.publicKey, isSigner: true, isWritable: true }] })], [payer]);
  console.log(`closed, ${sol(back)} back`);
}

async function rehearse() {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-court-')), bin = join(homedir(), '.local/share/solana/install/active_release/bin'), url = 'http://127.0.0.1:28799';
  const validator = spawn(join(bin, 'solana-test-validator'), ['--reset', '--quiet', '--ledger', join(dir, 'ledger'), '--bind-address', '127.0.0.1', '--rpc-port', '28799', '--faucet-port', '28797', '--gossip-port', '28790', '--dynamic-port-range', '28760-28789'], { stdio: 'ignore' });
  process.on('exit', () => { validator.kill('SIGTERM'); rmSync(dir, { recursive: true, force: true }); });
  const conn = new Connection(url, 'confirmed'), payer = Keypair.generate(), program = Keypair.generate(), file = (name: string, k: Keypair) => { const p = join(dir, name); writeFileSync(p, JSON.stringify([...k.secretKey]), { mode: 0o600 }); return p; };
  for (let i = 0; ; i++) try { await conn.getLatestBlockhash(); break; } catch { if (i > 120) throw new Error('the validator did not start'); await new Promise((r) => setTimeout(r, 500)); }
  await conn.confirmTransaction(await conn.requestAirdrop(payer.publicKey, LAMPORTS_PER_SOL), 'confirmed');
  const { program: kept } = await cost(conn), wallet = file('wallet.json', payer), before = await conn.getBalance(payer.publicKey);
  const cli = (...args: string[]) => execFileSync(join(bin, 'solana'), [...args, '--url', url, '--keypair', wallet, '--commitment', 'confirmed'], { encoding: 'utf8' }).trim();
  console.log(cli('program', 'deploy', COURT.pathname, '--program-id', file('program.json', program), '--with-compute-unit-price', String(TIP), '--use-rpc').split('\n').filter((l) => !l.startsWith('Signature')).join('\n'));
  const deployed = await conn.getBalance(payer.publicKey);
  console.log(`putting it up: ${sol(before - deployed - kept)} in fees beside its deposit`);
  await new Promise((r) => setTimeout(r, 1_500)); // A program answers from the block after the one it landed in.
  const at = await dispute(conn, program.publicKey, payer, true);
  await close(conn, program.publicKey, payer, at!, true);
  console.log(`everything but the program's deposit: ${sol(before - (await conn.getBalance(payer.publicKey)) - kept)}`);
}

if (cmd === 'rehearse') await rehearse();
else {
  const conn = new Connection(flag('rpc') ?? process.env.QUORUM_RPC ?? 'https://api.mainnet-beta.solana.com', 'confirmed'), yes = argv.includes('--yes');
  if (cmd === 'cost') await cost(conn);
  else if (cmd === 'dispute') await dispute(conn, new PublicKey(need('program')), loadKeypair(need('wallet')), yes);
  else if (cmd === 'close') await close(conn, new PublicKey(need('program')), loadKeypair(need('wallet')), new PublicKey(need('at')), yes);
  else throw new Error('cost, dispute, close or rehearse');
}
process.exit(0);
