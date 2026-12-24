import { Connection, PublicKey } from '@solana/web3.js';
const conn = new Connection(process.env.QUORUM_RPC!, 'confirmed'), w = new PublicKey(process.argv[2]), MINT = new PublicKey('7V97mtgrdBbbU22zY2msogjCH7UZ9e2iKhzPSZuzwQRM');
const names: Record<string, string> = { EipvCxuWYftYKwAMe7bVpCiorNgUMhrZdPjee7BF3NC6: 'DEV', '2YgpMk93wHXpBtfB1dudq1iQ8DcUkfqMCTkQ88vqfWGc': 'HOUSE' };
for (const a of (await conn.getParsedTokenAccountsByOwner(w, { mint: MINT })).value) {
  const s = await conn.getSignaturesForAddress(a.pubkey, { limit: 50 });
  console.log('token account txs', s.length);
  for (const x of s.reverse()) {
    const t = await conn.getParsedTransaction(x.signature, { maxSupportedTransactionVersion: 1 as 0 }).catch(() => null); if (!t) { console.log(x.signature.slice(0, 10), 'unreadable'); continue; }
    const m = new Map<string, number>(); const add = (b: any[], k: number) => b?.filter((y) => y.mint === MINT.toBase58()).forEach((y) => m.set(y.owner, (m.get(y.owner) ?? 0) + k * Number(y.uiTokenAmount.uiAmount ?? 0)));
    add(t.meta!.postTokenBalances!, 1); add(t.meta!.preTokenBalances!, -1);
    const signer = t.transaction.message.accountKeys.filter((k) => k.signer).map((k) => names[k.pubkey.toBase58()] ?? k.pubkey.toBase58().slice(0, 8));
    console.log(new Date(x.blockTime! * 1000).toISOString().slice(5, 19), 'signed by', signer.join(','), [...m].filter(([, v]) => v).map(([o, v]) => `${names[o] ?? o.slice(0, 8)} ${v.toFixed(0)}`).join(' | '), [...new Set(t.transaction.message.instructions.map((y: any) => y.programId.toBase58().slice(0, 6)))].join(','));
  }
}
