// `quorum onchain`: Quorum's own accounts, read from Solana by this computer in one request, so nobody has to take a web
// page's word for what the program is, who can change it, or which hash each model's seats are checked against.
import { createHash } from 'node:crypto';
import { PublicKey, type AccountInfo } from '@solana/web3.js';
import { CLI, USDC_MAINNET } from './brand.ts';
import { decodeConfig, decodeModel, pda, programId, seatCount, type ConfigAccount, type ModelAccount } from './chain/program.ts';
import { OUR_WALLETS } from './ours.ts';

export const ADDRESSES = 'https://quorumchamber.com/onchain/';
export const ONCHAIN_MODELS = [1, 4, 3, 2] as const;
const DEV = 'EipvCxuWYftYKwAMe7bVpCiorNgUMhrZdPjee7BF3NC6';

export type Reads = { getMultipleAccountsInfo(keys: PublicKey[]): Promise<(AccountInfo<Buffer> | null)[]> };
export type Onchain = {
  program: PublicKey; deployed: boolean; authority: PublicKey | null; hash: string | null;
  config: ConfigAccount | null; models: { id: number; model: ModelAccount | null }[];
};

/** sha256 of the deployed program with its trailing zero padding cut off, the number a build is compared with. */
export function programHash(elf: Uint8Array): string {
  let end = elf.length;
  while (end > 0 && elf[end - 1] === 0) end--;
  return createHash('sha256').update(elf.subarray(0, end)).digest('hex');
}

export async function readOnchain(conn: Reads, pid: PublicKey = programId()): Promise<Onchain> {
  const keys = [pid, pda.programData(pid), pda.config(pid), ...ONCHAIN_MODELS.map((id) => pda.model(id, pid))];
  const [prog, data, cfg, ...models] = await conn.getMultipleAccountsInfo(keys);
  const deployed = !!prog?.executable && !!data;
  return {
    program: pid, deployed,
    authority: deployed && data!.data[12] === 1 ? new PublicKey(data!.data.subarray(13, 45)) : null,
    hash: deployed ? programHash(data!.data.subarray(45)) : null,
    config: cfg ? decodeConfig(cfg.data) : null,
    models: ONCHAIN_MODELS.map((id, i) => ({ id, model: models[i] ? decodeModel(models[i]!.data) : null })),
  };
}

const whose = (k: PublicKey) => k.toBase58() === DEV ? ", Quorum's dev wallet" : OUR_WALLETS.includes(k.toBase58()) ? ", one of Quorum's wallets" : '';
const usd = (micro: bigint) => `$${(Number(micro) / 1e6).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
const n = (v: number | bigint) => Number(v).toLocaleString('en-US');

export function onchainLines(o: Onchain, from: string): string[] {
  const out = [`Read from Solana by this computer just now, through ${from}:`, ''];
  out.push(`  program   ${o.program.toBase58()}`);
  if (!o.deployed) return [...out, '            not deployed on this cluster'];
  out.push(`            ${o.authority ? `upgrade key ${o.authority.toBase58()}${whose(o.authority)}` : 'no upgrade key: nobody can change it'}`);
  out.push(`            sha256 of the deployed program ${o.hash}`);
  const c = o.config;
  if (c) {
    out.push(`  settings  ${pda.config(o.program).toBase58()}`);
    const settles = c.settleMint.toBase58() === USDC_MAINNET ? 'USDC' : c.settleMint.toBase58();
    out.push(`            settles in ${settles} at ${usd(c.pricePerMCalls)} per million expert calls; ${n(c.seatUnit / 1_000_000n)} of token ${c.seatMint.toBase58()} hold a seat`);
    out.push(`            admin ${c.admin.toBase58()}${whose(c.admin)}`);
  }
  for (const { id, model: m } of o.models) {
    if (!m) { out.push(`  model ${id}   not listed`); continue; }
    out.push(`  model ${id}   ${m.name}: ${n(seatCount(m))} seats, ${n(m.seats)} held, ${m.active ? 'open to claim' : 'paused'}`);
    out.push(`            weights root ${Buffer.from(m.weightsRoot).toString('hex')}`);
  }
  out.push('', `What each address is for: ${ADDRESSES}`);
  out.push(`${CLI} check folds all 19,200 of GLM-5.2's seat prints on this computer and holds the result against model 1's root.`);
  return out;
}
