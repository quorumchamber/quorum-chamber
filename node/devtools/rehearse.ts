// The whole chamber on a local validator, on this machine only (127.0.0.1): the real program, real token accounts,
// six seat servers and one user. It checks the claims the site makes and writes what happened to rehearsal.json.
//
//   1. the swarm's answer is the same, bit for bit, as one machine's
//   2. a seat that lies is caught, dropped and not paid, and the answer is still exact
//   3. a wallet that sells its tokens stops being paid for its seats (the program refuses the redeem)
//   4. every unit deposited is either paid to a seat or still in the tab: nothing is taken in between
//
// The model is the toy (random weights, 80 seats). Prices are scaled up so the amounts are visible.
//
//   pnpm rehearse            (needs `anchor build --arch v2` in ../program first)
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo, transfer } from '@solana/spl-token';
import { loadKeypair, signer } from '../src/keys.ts';
import { bitsOf, decodeSlip, decodeTab, ins, pda, programId, type Params } from '../src/chain/program.ts';
import { voucherMessage } from '../src/chain/voucher.ts';
import bs58 from 'bs58';
import { ChainReader } from '../src/chain/reader.ts';
import { sendIxs } from '../src/chain/send.ts';
import { holderRateBp } from '../src/pricing.ts';
import { leafHash, merkleProof, merkleRoot, verifyProof } from '../src/model/merkle.ts';
import { TOY, encode, expertBlob, expertBytesOf, expertFromBlob, expertWeights, fingerprint, floorWeights, generate, localExperts, seatCountOf, show } from '../src/model/toy.ts';
import { Seat, toyRuntime } from '../src/seat/server.ts';
import { redeemAll } from '../src/seat/redeem.ts';
import { Swarm, discover, type SwarmEvent } from '../src/floor/swarm.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const RPC = 'http://127.0.0.1:28899';
const SO = join(root, 'program/target/deploy/quorum.so');
const LEDGER = join(root, '.local/test-ledger');
const OUT = join(here, '..', 'rehearsal', 'rehearsal.json');
const LATENCY_MS = Number(process.env.LATENCY_MS ?? 20);

const U = 1_000_000n;
const SUPPLY = 1_000_000_000n * U;
const PCT = (n: bigint) => Number((n * 1_000_000n) / SUPPLY) / 10_000;

const PARAMS: Params = {
  closeGraceSecs: 600n,
  minDeposit: U / 10n,
  seatUnit: 1_000n * U,
  frontMin: SUPPLY / 1_000n,
  pricePerMCalls: 2_000n * U,
  tier1Min: SUPPLY / 1_000n,
  tier1Bp: 2_000,
  tier2Min: SUPPLY / 100n,
  tier2Bp: 3_500,
};

const PUBLIC_PROMPTS = ['the floor keeps the words', 'every layer calls a quorum', 'eight of two hundred fifty six', 'hold a seat, earn per call', 'one model, many machines', 'routing heat decides the bench'];
const RUN_PROMPTS = ['who holds the experts?', 'seat 41, you are called', 'sell and the seat goes quiet'];
const GEN = 24;

function log(...a: unknown[]) {
  console.log(...a);
}

async function waitFor(conn: Connection, ms = 60_000) {
  const t0 = Date.now();
  for (;;) {
    try {
      await conn.getLatestBlockhash();
      return;
    } catch {
      if (Date.now() - t0 > ms) throw new Error('local validator did not start');
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
}

async function main() {
  const admin = loadKeypair(join(root, '.local/keys/local-wallet.json'));
  const bin = join(process.env.HOME ?? '', '.local/share/solana/install/active_release/bin/solana-test-validator');
  mkdirSync(LEDGER, { recursive: true });
  rmSync(join(root, '.local/seats'), { recursive: true, force: true });
  const validator: ChildProcess = spawn(bin, ['--reset', '--quiet', '--ledger', LEDGER, '--bind-address', '127.0.0.1', '--rpc-port', '28899', '--faucet-port', '29900', '--gossip-port', '28000', '--dynamic-port-range', '28001-28100', '--upgradeable-program', programId().toBase58(), SO, admin.publicKey.toBase58()], { stdio: 'ignore' });
  const stop = () => validator.kill('SIGTERM');
  process.on('exit', stop);
  const seats: Seat[] = [];
  try {
    const conn = new Connection(RPC, 'confirmed');
    await waitFor(conn);
    log('local validator up');
    const air = async (k: PublicKey, sol = 20) => {
      const sig = await conn.requestAirdrop(k, sol * LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, 'confirmed');
    };
    await air(admin.publicKey, 100);

    const usdc = await createMint(conn, admin, admin.publicKey, null, 6);
    const token = await createMint(conn, admin, admin.publicKey, null, 6);
    const treasury = await getOrCreateAssociatedTokenAccount(conn, admin, token, admin.publicKey);
    await mintTo(conn, admin, token, treasury.address, admin, SUPPLY);

    await sendIxs(conn, [ins.initialize(admin.publicKey, usdc, PARAMS)], [admin]);

    const leaves = [...Array(seatCountOf(TOY)).keys()].map((s) => leafHash(s, expertBlob(expertWeights(TOY, s))));
    const weightsRoot = merkleRoot(leaves);
    await sendIxs(conn, [ins.createModel(admin.publicKey, { id: 1, name: TOY.name, weightsRoot, layers: TOY.layers, denseLayers: TOY.dense, experts: TOY.experts, topK: TOY.topK, hidden: TOY.hidden, expertBytes: expertBytesOf(TOY) })], [admin]);

    const floor = floorWeights(TOY);
    const heat = new Array(seatCountOf(TOY)).fill(0);
    for (const p of PUBLIC_PROMPTS) {
      const r = await generate(floor, encode(p), 16, localExperts(TOY));
      for (const t of r.traces) for (const rt of t.routes) for (const s of rt.seats) heat[s]++;
    }
    const frontN = Math.max(1, Math.round(seatCountOf(TOY) * 0.05));
    const front = heat.map((h, s) => [h, s] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, frontN).map(([, s]) => s).sort((a, b) => a - b);
    await sendIxs(conn, [ins.setFront(admin.publicKey, 1, 0, bitsOf(front, 10))], [admin]);
    await sendIxs(conn, [ins.setSeatMint(admin.publicKey, token)], [admin]);
    log(`model listed, weights root ${weightsRoot.toString('hex').slice(0, 16)}…, front bench ${front.join(',')}`);

    const all = [...Array(seatCountOf(TOY)).keys()];
    const back = all.filter((s) => !front.includes(s));
    const plan = [
      { label: 'Ridge', hold: 15_000_000n * U / 10n, seats: [...front, ...all.filter((s) => s < 40)], lie: false, role: 'front bench' },
      { label: 'Harbor', hold: 12_000_000n * U, seats: [...front, ...all.filter((s) => s >= 40)], lie: false, role: 'front bench' },
      { label: 'Linden', hold: 60_000n * U, seats: back.filter((s) => s % 2 === 0), lie: false, role: 'back bench' },
      { label: 'Quarry', hold: 60_000n * U, seats: back.filter((s) => s % 2 === 1), lie: false, role: 'back bench' },
      { label: 'Mallow', hold: 3_000_000n * U, seats: back.filter((s) => s < 40), lie: true, role: 'answers wrong on purpose' },
      { label: 'Tamsin', hold: 4_000_000n * U, seats: back.filter((s) => s >= 40), lie: false, role: 'sells mid-run' },
    ].map((p) => ({ ...p, seats: [...new Set(p.seats)].sort((a, b) => a - b) }));

    const reader = new ChainReader(conn, programId(), 2_000);
    const chain = {
      tab: (t: PublicKey) => reader.tab(t),
      rateBp: async (payer: PublicKey) => holderRateBp(await reader.config(), (await reader.holding(payer)) ?? 0n),
      redeemed: async (t: PublicKey, n: PublicKey, key: PublicKey) => (await reader.slip(t, n, key))?.redeemed ?? 0n,
    };
    const hands: { label: string; wallet: Keypair; key: Keypair; seat: Seat; address: PublicKey; role: string; hold: bigint }[] = [];
    let port = 7401;
    for (const p of plan) {
      const wallet = Keypair.generate();
      const key = Keypair.generate();
      await air(wallet.publicKey);
      await air(key.publicKey, 2);
      const holder = await getOrCreateAssociatedTokenAccount(conn, admin, token, wallet.publicKey);
      await transfer(conn, admin, treasury.address, holder.address, admin, p.hold);
      const endpoint = `http://127.0.0.1:${port}`;
      await sendIxs(conn, [ins.registerNode(wallet.publicKey, 1, key.publicKey, endpoint, 1)], [wallet]);
      await sendIxs(conn, [ins.setSeats(wallet.publicKey, 1, 0, bitsOf(p.seats, 10), holder.address)], [wallet]);
      const address = pda.node(pda.model(1), wallet.publicKey);
      const seat = new Seat({ runtime: toyRuntime(TOY, p.seats, p.lie), node: address, chain, pricePerMCalls: PARAMS.pricePerMCalls, creditMicro: 20_000n, store: join(root, `.local/seats/${p.label}.json`), port, latencyMs: LATENCY_MS });
      await seat.listen();
      seats.push(seat);
      hands.push({ label: p.label, wallet, key, seat, address, role: p.role, hold: p.hold });
      port++;
    }
    log(`${hands.length} seats listening on 127.0.0.1:7401-${port - 1}`);

    const user = Keypair.generate();
    const session = Keypair.generate();
    await air(user.publicKey);
    const userUsdc = await getOrCreateAssociatedTokenAccount(conn, admin, usdc, user.publicKey);
    await mintTo(conn, admin, usdc, userUsdc.address, admin, 25n * U);
    const userHold = 1_200_000n * U;
    const userTokens = await getOrCreateAssociatedTokenAccount(conn, admin, token, user.publicKey);
    await transfer(conn, admin, treasury.address, userTokens.address, admin, userHold);
    const deposit = 5n * U;
    const tab = pda.tab(user.publicKey, 1n);
    await sendIxs(conn, [ins.openTab(user.publicKey, usdc, 1n, deposit, session.publicKey)], [user]);
    const rateBp = holderRateBp(await reader.config(), userHold);
    log(`tab open: ${deposit / U} USDC, holder rate ${rateBp / 100}%`);

    const labels = new Map(hands.map((h) => [h.address.toBase58(), h.label]));
    const replicas = await discover(reader, 1, labels);
    const audit = new Map<number, ReturnType<typeof expertWeights>>();
    const rand = seeded(41);
    const auditSeats = [...all].sort(() => rand() - 0.5).slice(0, 6).sort((a, b) => a - b);
    for (const s of auditSeats) {
      const blob = expertBlob(expertWeights(TOY, s));
      if (!verifyProof(weightsRoot, leafHash(s, blob), s, merkleProof(leaves, s))) throw new Error(`seat ${s} failed its proof`);
      audit.set(s, expertFromBlob(TOY, blob));
    }
    const events: (SwarmEvent & { at: number; run: number })[] = [];
    let run = 0;
    const t0 = Date.now();
    const swarm = new Swarm({
      shape: TOY, floor, tab, sign: signer(session.secretKey), pricePerMCalls: PARAMS.pricePerMCalls, rateBp, creditMicro: 20_000n, replicas, audit, crossCheck: 0.25, probation: 3,
      fetchExpert: async (s) => {
        const blob = expertBlob(expertWeights(TOY, s));
        if (!verifyProof(weightsRoot, leafHash(s, blob), s, merkleProof(leaves, s))) throw new Error(`seat ${s} failed its proof`);
        return expertFromBlob(TOY, blob);
      },
      random: seeded(1729),
      onEvent: (e) => events.push({ ...e, at: Date.now() - t0, run }),
    });

    const runs = [];
    const seller = hands.find((h) => h.label === 'Tamsin')!;
    for (const [n, prompt] of RUN_PROMPTS.entries()) {
      run = n;
      const p = encode(prompt);
      const alone = await generate(floor, p, GEN, localExperts(TOY));
      const steps: { ms: number; routes: number[][] }[] = [];
      const split = await swarm.generate(p, GEN, (t, _i, ms) => steps.push({ ms: Math.round(ms * 10) / 10, routes: t.routes.map((r) => r.seats) }));
      const same = fingerprint(split.traces) === fingerprint(alone.traces);
      runs.push({ prompt, local: show(alone.tokens), swarm: show(split.tokens), fingerprintLocal: fingerprint(alone.traces), fingerprintSwarm: fingerprint(split.traces), identical: same, rewinds: split.rewinds, steps });
      log(`run ${n + 1}: ${same ? 'identical' : 'DIFFERENT'} (${fingerprint(split.traces)}), ${split.rewinds} rewinds`);
      if (!same) throw new Error('the swarm answer differs from one machine');
      if (n === 1) {
        await swarm.settle();
        const sold = await getOrCreateAssociatedTokenAccount(conn, admin, token, seller.wallet.publicKey);
        await transfer(conn, admin, sold.address, treasury.address, seller.wallet, seller.hold);
        await swarm.refresh(reader, 1);
        log('Tamsin sold every token');
      }
    }
    await swarm.settle();

    const redeems: { label: string; ok: boolean; paid: string; error?: string; signature?: string; note?: string }[] = [];
    for (const h of hands) {
      const res = await redeemAll({ conn, reader, caller: h.key, modelId: 1, authority: h.wallet.publicKey, ledgers: h.seat.ledgers });
      if (res.length === 0) redeems.push({ label: h.label, ok: false, paid: '0', note: 'no voucher to redeem' });
      for (const r of res) redeems.push({ label: h.label, ok: r.ok, paid: r.ok ? r.cumulative.toString() : '0', error: r.error, signature: r.signature });
    }
    const tamsinFail = redeems.find((r) => r.label === 'Tamsin');
    log(`Tamsin's redeem with no tokens: ${tamsinFail?.ok ? 'paid (unexpected)' : tamsinFail?.error}`);
    const bought = await getOrCreateAssociatedTokenAccount(conn, admin, token, seller.wallet.publicKey);
    await transfer(conn, admin, treasury.address, bought.address, admin, seller.hold);
    reader.forget('bal:');
    const again = await redeemAll({ conn, reader, caller: seller.key, modelId: 1, authority: seller.wallet.publicKey, ledgers: seller.seat.ledgers });
    for (const r of again) redeems.push({ label: 'Tamsin', ok: r.ok, paid: r.ok ? r.cumulative.toString() : '0', error: r.error, signature: r.signature, note: 'after buying back' });

    const tabAcc = decodeTab((await conn.getAccountInfo(tab))!.data);
    const vault = (await conn.getTokenAccountBalance(pda.ata(tab, usdc))).value.amount;
    let slips = 0n;
    const nodes = [];
    for (const h of hands) {
      const slipInfo = await conn.getAccountInfo(pda.slip(tab, h.address, tabAcc.sessionKey));
      const redeemed = slipInfo ? decodeSlip(slipInfo.data).redeemed : 0n;
      slips += redeemed;
      const wallet = (await conn.getTokenAccountBalance(pda.ata(h.wallet.publicKey, usdc)).catch(() => ({ value: { amount: '0' } }))).value.amount;
      const r = replicas.find((x) => x.label === h.label)!;
      nodes.push({
        label: h.label, role: h.role, address: h.address.toBase58(), holdings: h.hold.toString(), holdPct: PCT(h.hold), seats: [...r.seats], front: r.seats.size ? [...r.seats].filter((s) => front.includes(s)).length : 0,
        calls: r.calls.toString(), served: h.seat.served, redeemed: redeemed.toString(), wallet, dropped: r.bad ?? null,
      });
    }
    const conserved = tabAcc.deposit === slips + BigInt(vault) && tabAcc.paid === slips;
    log(`tab: deposit ${tabAcc.deposit}, paid ${tabAcc.paid}, left ${vault}: ${conserved ? 'every unit accounted for' : 'MISMATCH'}`);
    await sendIxs(conn, [ins.requestClose(user.publicKey, tab)], [user]);

    const harbor = hands.find((h) => h.label === 'Harbor')!;
    const best = harbor.seat.ledgers.get(tab.toBase58())!.best!;
    const sampleTally = {
      node: 'Harbor', nodeAddress: harbor.address.toBase58(), tab: tab.toBase58(), sessionKey: session.publicKey.toBase58(),
      cumulative: best.cumulative.toString(), usageHash: best.usageHash.toString('hex'),
      message: voucherMessage(tab, harbor.address, best.cumulative, best.usageHash).toString('hex'), signature: bs58.encode(best.signature),
      redeemSignature: redeems.find((r) => r.label === 'Harbor' && r.ok)?.signature ?? null,
    };
    const out = {
      sampleTally,
      generatedAt: new Date().toISOString(),
      cluster: 'solana-test-validator on 127.0.0.1',
      programId: programId().toBase58(),
      note: 'Toy model with seeded random weights; it talks nonsense by design. Prices scaled up 1,000,000× so amounts are visible. Network delay is injected, not measured.',
      latencyMs: LATENCY_MS,
      model: { name: TOY.name, seats: seatCountOf(TOY), layers: TOY.layers, dense: TOY.dense, experts: TOY.experts, topK: TOY.topK, hidden: TOY.hidden, expertBytes: expertBytesOf(TOY), weightsRoot: weightsRoot.toString('hex') },
      params: Object.fromEntries(Object.entries(PARAMS).map(([k, v]) => [k, String(v)])),
      front,
      heat,
      audit: auditSeats,
      user: { holdings: userHold.toString(), holdPct: PCT(userHold), rateBp },
      nodes,
      runs,
      events,
      redeems,
      tab: { deposit: tabAcc.deposit.toString(), paid: tabAcc.paid.toString(), left: vault, conserved, closingRequested: true },
      rpcCalls: reader.rpcCalls,
    };
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(out, null, 1));
    log(`wrote ${OUT}`);
    const mallow = nodes.find((n) => n.label === 'Mallow')!;
    const ok = runs.every((r) => r.identical) && conserved && mallow.dropped && mallow.redeemed === '0' && redeems.some((r) => r.label === 'Tamsin' && !r.ok && r.error === 'NotEnoughForSeats');
    if (!ok) throw new Error('rehearsal did not prove every claim');
    log('REHEARSAL PASSED');
  } finally {
    await Promise.all(seats.map((s) => s.close()));
    stop();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
