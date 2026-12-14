// A real payment on mainnet before the token: a throwaway asker wallet opens a tab with real USDC, asks the toy
// chamber (model 2) through the seed node, and closes the tab, so the seat redeems its tally on chain and the rest
// comes back. This tool only moves money around that run; the tab itself goes through the `quorum` CLI.
//
//   tsx devtools/smoke.ts balances --from <dev.json> --asker <asker.json> [--node-key <node.json>]
//   tsx devtools/smoke.ts keygen   --out <asker.json>                         (refuses to overwrite)
//   tsx devtools/smoke.ts fund     --from <dev.json> --asker <asker.json> --sol 0.04 [--yes]
//   tsx devtools/smoke.ts swap     --asker <asker.json> --sol 0.025 [--yes]    (SOL to USDC through Jupiter)
//   tsx devtools/smoke.ts sweep    --asker <asker.json> --to <address> [--yes] (all USDC, then all SOL)
//
// RPC: --rpc or QUORUM_RPC, else the public mainnet endpoint. Keys are read from the paths given and never printed.
import { existsSync, writeFileSync } from 'node:fs';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, VersionedTransaction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { USDC_MAINNET } from '../src/brand.ts';
import { sendIxs } from '../src/chain/send.ts';
import { loadKeypair } from '../src/keys.ts';

const argv = process.argv.slice(2);
const cmd = argv[0] ?? 'balances';
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const need = (name: string) => {
  const v = flag(name);
  if (!v) throw new Error(`--${name} is required for ${cmd}`);
  return v;
};
const yes = argv.includes('--yes');
const rpc = flag('rpc') ?? process.env.QUORUM_RPC ?? 'https://api.mainnet-beta.solana.com';
const conn = new Connection(rpc, 'confirmed');
const USDC = new PublicKey(USDC_MAINNET);
const JUP = 'https://lite-api.jup.ag/swap/v1';
const sol = (lamports: number | bigint) => `${(Number(lamports) / LAMPORTS_PER_SOL).toFixed(6)} SOL`;
const usd = (micro: bigint) => `$${(Number(micro) / 1e6).toFixed(6)}`;
const lamportsOf = (s: string) => {
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n > 1) throw new Error('give an amount of SOL between 0 and 1');
  return Math.round(n * LAMPORTS_PER_SOL);
};

async function usdcOf(owner: PublicKey): Promise<bigint> {
  const ata = getAssociatedTokenAddressSync(USDC, owner, true);
  const info = await conn.getTokenAccountBalance(ata).catch(() => null);
  return info ? BigInt(info.value.amount) : 0n;
}

async function show(label: string, owner: PublicKey) {
  console.log(`${label.padEnd(9)} ${owner.toBase58()}  ${sol(await conn.getBalance(owner))}  ${usd(await usdcOf(owner))} USDC`);
}

function gate(what: string) {
  console.log(what);
  if (!yes) {
    console.log('not sent: add --yes to send');
    process.exit(0);
  }
}

async function main() {
  if (cmd === 'balances') {
    if (flag('from')) await show('dev', loadKeypair(need('from')).publicKey);
    if (flag('asker')) await show('asker', loadKeypair(need('asker')).publicKey);
    if (flag('node-key')) await show('node key', loadKeypair(need('node-key')).publicKey);
    if (flag('address')) await show('address', new PublicKey(need('address')));
  } else if (cmd === 'keygen') {
    const out = need('out');
    if (existsSync(out)) throw new Error(`${out} exists; not overwriting it`);
    const k = Keypair.generate();
    writeFileSync(out, JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 });
    console.log(`asker ${k.publicKey.toBase58()} written to ${out}`);
  } else if (cmd === 'fund') {
    const from = loadKeypair(need('from'));
    const asker = loadKeypair(need('asker')).publicKey;
    const lamports = lamportsOf(need('sol'));
    gate(`fund: ${sol(lamports)} from ${from.publicKey.toBase58()} to ${asker.toBase58()}`);
    const sig = await sendIxs(conn, [SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: asker, lamports })], [from]);
    console.log(`sent ${sig}`);
  } else if (cmd === 'swap') {
    const asker = loadKeypair(need('asker'));
    const lamports = lamportsOf(need('sol'));
    const q = await (await fetch(`${JUP}/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=${USDC.toBase58()}&amount=${lamports}&slippageBps=100`)).json() as { inAmount?: string; outAmount?: string; priceImpactPct?: string; error?: string };
    if (!q.outAmount || q.inAmount !== String(lamports)) throw new Error(`no quote: ${q.error ?? 'unexpected answer'}`);
    if (Number(q.priceImpactPct ?? 0) > 0.01) throw new Error(`price impact ${q.priceImpactPct} is too high`);
    gate(`swap: ${sol(lamports)} to about ${usd(BigInt(q.outAmount))} USDC for ${asker.publicKey.toBase58()}`);
    const before = await usdcOf(asker.publicKey);
    const r = await fetch(`${JUP}/swap`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteResponse: q, userPublicKey: asker.publicKey.toBase58(), wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }) });
    const j = (await r.json()) as { swapTransaction?: string; error?: string };
    if (!r.ok || !j.swapTransaction) throw new Error(`the swap could not be built: ${j.error ?? r.status}`);
    const tx = VersionedTransaction.deserialize(Buffer.from(j.swapTransaction, 'base64'));
    tx.sign([asker]);
    const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 5 });
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
    const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    if (res.value.err) throw new Error(`the swap failed on chain: ${JSON.stringify(res.value.err)}`);
    console.log(`swapped ${sig}: ${usd((await usdcOf(asker.publicKey)) - before)} USDC arrived`);
  } else if (cmd === 'sweep') {
    const asker = loadKeypair(need('asker'));
    const to = new PublicKey(need('to'));
    const held = await usdcOf(asker.publicKey);
    const lamports = await conn.getBalance(asker.publicKey);
    gate(`sweep: ${usd(held)} USDC and the SOL left (${sol(lamports)} less fees) from ${asker.publicKey.toBase58()} to ${to.toBase58()}`);
    if (held > 0n) {
      const src = getAssociatedTokenAddressSync(USDC, asker.publicKey, true);
      const dst = getAssociatedTokenAddressSync(USDC, to, true);
      const sig = await sendIxs(conn, [
        createAssociatedTokenAccountIdempotentInstruction(asker.publicKey, dst, to, USDC),
        createTransferCheckedInstruction(src, USDC, dst, asker.publicKey, held, 6),
        createCloseAccountInstruction(src, to, asker.publicKey),
      ], [asker]);
      console.log(`USDC sent ${sig}`);
    }
    const left = await conn.getBalance(asker.publicKey);
    const fee = 5_000;
    if (left > fee) {
      const sig = await sendIxs(conn, [SystemProgram.transfer({ fromPubkey: asker.publicKey, toPubkey: to, lamports: left - fee })], [asker]);
      console.log(`SOL sent ${sig}`);
    }
  } else throw new Error(`unknown command ${cmd}`);
}

main().catch((e) => {
  console.error((e as Error).message.replace(/\/v2\/[^\s"']+/g, '/v2/***'));
  process.exit(1);
});
