import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { Keypair, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { ACCOUNT, IX, IX_NAMES, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, ins, pda, programId } from '../src/chain/program.ts';

type Idl = {
  address: string;
  instructions: { name: string; discriminator: number[]; accounts: { name: string; writable?: boolean; signer?: boolean }[] }[];
  accounts: { name: string; discriminator: number[] }[];
};
// anchor build writes it, so a fresh checkout has none.
const file = new URL('../../program/target/idl/quorum.json', import.meta.url), built = existsSync(file);
const idl = (built ? JSON.parse(readFileSync(file, 'utf8')) : { address: '', instructions: [], accounts: [] }) as Idl;
const needs = { skip: built ? false : 'build the program first: anchor build' };
const k = () => Keypair.generate().publicKey;

test('the client talks to the program the IDL describes', needs, () => {
  assert.equal(idl.address, programId().toBase58());
  assert.deepEqual(new Set(idl.instructions.map((i) => i.name)), new Set(IX_NAMES));
  for (const i of idl.instructions) assert.deepEqual([...IX[i.name as keyof typeof IX]], i.discriminator, i.name);
  for (const a of idl.accounts) assert.deepEqual([...ACCOUNT[a.name as keyof typeof ACCOUNT]], a.discriminator, a.name);
});

test('every encoder lists its accounts in the IDL order, with the IDL flags', needs, () => {
  const params = { closeGraceSecs: 3600n, minDeposit: 1n, seatUnit: 1n, frontMin: 1n, pricePerMCalls: 1n, tier1Min: 1n, tier1Bp: 1, tier2Min: 1n, tier2Bp: 1 };
  const shape = { id: 1, name: 'x', weightsRoot: Buffer.alloc(32), layers: 2, denseLayers: 1, experts: 2, topK: 1, hidden: 1, expertBytes: 1 };
  const tab = k();
  const encoded = {
    initialize: ins.initialize(k(), k(), params),
    set_params: ins.setParams(k(), params),
    set_seat_mint: ins.setSeatMint(k(), k()),
    propose_admin: ins.proposeAdmin(k(), k()),
    accept_admin: ins.acceptAdmin(k()),
    create_model: ins.createModel(k(), shape),
    set_front: ins.setFront(k(), 1, 0, Buffer.from([1])),
    set_model_active: ins.setModelActive(k(), 1, false),
    register_node: ins.registerNode(k(), 1, k(), 'https://x', 0),
    update_node: ins.updateNode(k(), 1, { region: 2 }),
    set_seats: ins.setSeats(k(), 1, 0, Buffer.from([1]), k()),
    open_tab: ins.openTab(k(), k(), 1n, 1n, k()),
    top_up: ins.topUp(k(), tab, k(), 1n),
    redeem: ins.redeem({ caller: k(), modelId: 1, nodeAuthority: k(), tab, sessionKey: k(), mint: k(), holderTokens: k(), cumulative: 1n, usageHash: Buffer.alloc(32) }),
    request_close: ins.requestClose(k(), tab),
    close_tab: ins.closeTab(k(), tab, k()),
    close_slip: ins.closeSlip(k(), 1, k(), tab, k()),
  } as const;
  for (const [name, ix] of Object.entries(encoded)) {
    const spec = idl.instructions.find((i) => i.name === name)!;
    assert.equal(ix.keys.length, spec.accounts.length, `${name}: account count`);
    spec.accounts.forEach((a, n) => {
      assert.equal(ix.keys[n].isSigner, !!a.signer, `${name}.${a.name} signer`);
      assert.equal(ix.keys[n].isWritable, !!a.writable, `${name}.${a.name} writable`);
    });
    assert.deepEqual([...ix.data.subarray(0, 8)], spec.discriminator, `${name}: discriminator`);
  }
});

test('a left-out optional account is the program id, as Anchor expects', () => {
  const ix = ins.setSeats(k(), 1, 0, Buffer.from([1]), undefined);
  assert.ok(ix.keys[4].pubkey.equals(programId()));
});

test('addresses are derived from the documented seeds', () => {
  const m = pda.model(1);
  assert.ok(m.equals(PublicKey.findProgramAddressSync([Buffer.from('model'), Buffer.from([1, 0])], programId())[0]));
  const [tab, node, session] = [k(), k(), k()];
  const slip = PublicKey.findProgramAddressSync([Buffer.from('slip'), tab.toBuffer(), node.toBuffer(), session.toBuffer()], programId())[0];
  assert.ok(pda.slip(tab, node, session).equals(slip), 'a slip belongs to one tab, one node and one session key');
});

test('holder accounts follow the token program of the mint, classic or Token-2022', () => {
  assert.ok(TOKEN_PROGRAM.equals(TOKEN_PROGRAM_ID) && TOKEN_2022_PROGRAM.equals(TOKEN_2022_PROGRAM_ID));
  const [owner, mint] = [k(), k()];
  assert.ok(pda.ata(owner, mint).equals(getAssociatedTokenAddressSync(mint, owner, false, TOKEN_PROGRAM_ID)));
  assert.ok(pda.ata(owner, mint, TOKEN_2022_PROGRAM).equals(getAssociatedTokenAddressSync(mint, owner, false, TOKEN_2022_PROGRAM_ID)));
  assert.ok(!pda.ata(owner, mint).equals(pda.ata(owner, mint, TOKEN_2022_PROGRAM)));
});
