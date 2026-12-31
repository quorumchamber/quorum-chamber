// `quorum onchain` reads Quorum's accounts in one request and says what is in them, without anything to sign or keep.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, PublicKey, type AccountInfo } from '@solana/web3.js';
import { USDC_MAINNET } from '../src/brand.ts';
import { ACCOUNT, pda, programId } from '../src/chain/program.ts';
import { ADDRESSES, ONCHAIN_MODELS, onchainLines, programHash, readOnchain } from '../src/onchain.ts';

const DEV = new PublicKey('EipvCxuWYftYKwAMe7bVpCiorNgUMhrZdPjee7BF3NC6'), QRM = new PublicKey('7V97mtgrdBbbU22zY2msogjCH7UZ9e2iKhzPSZuzwQRM');
const acct = (data: Buffer, executable = false): AccountInfo<Buffer> => ({ data, executable, lamports: 1, owner: programId() });

function model(id: number, name: string, root: Buffer, experts: number, layers: number, dense: number, seats: bigint, active: boolean) {
  const a = Buffer.alloc(110);
  ACCOUNT.Model.copy(a, 0); a.writeUInt16LE(id, 8); a.write(name, 10); root.copy(a, 42);
  a.writeUInt16LE(layers, 74); a.writeUInt16LE(dense, 76); a.writeUInt16LE(experts, 78); a.writeUInt8(8, 80);
  a.writeUInt8(active ? 1 : 0, 89); a.writeUInt32LE(0, 90); a.writeBigUInt64LE(seats, 102);
  return a;
}
function config(admin: PublicKey) {
  const a = Buffer.alloc(222);
  ACCOUNT.Config.copy(a, 0); admin.toBuffer().copy(a, 8); new PublicKey(USDC_MAINNET).toBuffer().copy(a, 72); QRM.toBuffer().copy(a, 104);
  a.writeBigUInt64LE(1_000_000_000n, 152); a.writeBigUInt64LE(2_000n, 168);
  return a;
}
function programData(authority: PublicKey | null, elf: Buffer) {
  const head = Buffer.alloc(45); head.writeUInt32LE(3, 0);
  if (authority) { head[12] = 1; authority.toBuffer().copy(head, 13); }
  return Buffer.concat([head, elf]);
}

const ELF = Buffer.concat([Buffer.from('\x7fELF quorum program'), Buffer.alloc(64)]), GLM = Buffer.alloc(32, 0x47);
function chain(authority: PublicKey | null, admin = DEV) {
  const asked: string[][] = [];
  const byKey = new Map<string, AccountInfo<Buffer>>([
    [programId().toBase58(), acct(Buffer.alloc(36), true)],
    [pda.programData().toBase58(), acct(programData(authority, ELF))],
    [pda.config().toBase58(), acct(config(admin))],
    [pda.model(1).toBase58(), acct(model(1, 'GLM-5.2', GLM, 256, 78, 3, 8n, true))],
    [pda.model(3).toBase58(), acct(model(3, 'OLMoE-1B-7B-0125-Instruct', Buffer.alloc(32, 3), 64, 16, 0, 64n, true))],
  ]);
  return { asked, getMultipleAccountsInfo: async (keys: PublicKey[]) => { asked.push(keys.map((k) => k.toBase58())); return keys.map((k) => byKey.get(k.toBase58()) ?? null); } };
}

test('one request reads the program, who can change it, the settings and every model', async () => {
  const c = chain(DEV), o = await readOnchain(c);
  assert.equal(c.asked.length, 1, 'gentle on a public endpoint: one call');
  assert.equal(c.asked[0].length, 3 + ONCHAIN_MODELS.length);
  assert.ok(o.deployed);
  assert.ok(o.authority?.equals(DEV));
  assert.equal(o.hash, programHash(Buffer.from('\x7fELF quorum program')), 'trailing zero padding is not part of the build');
  const lines = onchainLines(o, 'the public mainnet endpoint').join('\n');
  assert.match(lines, /upgrade key EipvCxuWYftYKwAMe7bVpCiorNgUMhrZdPjee7BF3NC6, Quorum's dev wallet/);
  assert.match(lines, /settles in USDC at \$0\.002 per million expert calls\n {12}a seat is held with 1,000 of token 7V97mtgrdBbbU22zY2msogjCH7UZ9e2iKhzPSZuzwQRM/);
  assert.ok(onchainLines(o, 'the public mainnet endpoint').every((l) => l.length <= 104), 'fits a terminal 104 wide');
  assert.match(lines, /model 1 {3}GLM-5\.2: 19,200 seats, 8 held, open to claim/);
  assert.match(lines, new RegExp(`weights root ${GLM.toString('hex')}`));
  assert.match(lines, /model 3 {3}OLMoE-1B-7B-0125-Instruct: 1,024 seats, 64 held/);
  assert.match(lines, /model 4 {3}not listed/);
  assert.ok(lines.includes(ADDRESSES));
});

test('a stranger as admin, and a program nobody can change, are said as they are', async () => {
  const someone = Keypair.generate().publicKey, lines = onchainLines(await readOnchain(chain(null, someone)), 'x').join('\n');
  assert.match(lines, /no upgrade key: nobody can change it/);
  assert.ok(lines.includes(`admin ${someone.toBase58()}\n`), 'no label on a wallet that is not ours');
});

test('nothing deployed: says so and stops', async () => {
  const none = { getMultipleAccountsInfo: async (keys: PublicKey[]) => keys.map(() => null) };
  const lines = onchainLines(await readOnchain(none), 'x');
  assert.equal(lines.at(-1)?.trim(), 'not deployed on this cluster');
});
