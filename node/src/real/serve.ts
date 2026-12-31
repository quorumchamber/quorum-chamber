// Entry point for a real chamber.
//
//   tsx src/real/serve.ts seat        QUORUM_SEATS=band:0/6  QUORUM_LABEL=seat-1  PORT=10000
//   tsx src/real/serve.ts floor       QUORUM_SEAT_URLS=http://seat-1:10000,...   PORT=10000   [QUORUM_THREADS=4]
//   tsx src/real/serve.ts reference   [out.json]   one machine holding every expert, for the proof
//
// QUORUM_HOUSE_TAB, QUORUM_HOUSE_SESSION (base58) and QUORUM_RPC on a floor: holders of the same model on chain look at a
// share of its answers again (QUORUM_HOUSE_SHARE, 0.25) and are paid from that tab, up to QUORUM_HOUSE_DAILY dollars a day (1).
// Between questions such a floor reads a book (book.json), so that a holder who is there has something to check (reader.ts).
// QUORUM_BOOK=none leaves it closed. QUORUM_HOUSE_PRICE, dollars per million calls, is what the house pays when that is more than the program's price.
//
// QUORUM_TILL_KEY (base58) and QUORUM_TILL_TO open the till: an answer costs QUORUM_TILL_PRICE dollars (0.01) over x402 at
// /pay/ (till.ts). The key pays the network's fees and needs a little SOL; the money goes to the wallet QUORUM_TILL_TO names.
//
// QUORUM_TG_TOKEN is the key of a Telegram bot, and the floor then answers inside Telegram at /telegram (telegram.ts). Telegram has
// to be told the address once: devtools/telegram.ts.
//
// A seat and a floor compile the kernel of src/native.c for the chip they start on. QUORUM_NATIVE=none keeps them to WebAssembly.
//
// A floor guesses the next words from usual.bin (src/ahead.ts) and asks for several at once. QUORUM_USUAL=none leaves it out, QUORUM_AHEAD=0 stops all guessing.
//
// QUORUM_WEIGHTS_DIR=/path reads a local copy of the model instead of the Hugging Face mirror: the whole chamber
// then runs on a network with no internet.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { Usual } from '../ahead.ts';
import { ChainReader } from '../chain/reader.ts';
import { merkleRoot } from '../model/merkle.ts';
import { buildNative, loadNative } from '../native.ts';
import { Arena } from './arena.ts';
import { FloorServer, PROOF_PROMPTS, type ProofRun } from './floor-server.ts';
import { readHistory } from './history.ts';
import { chatIds, floorBytes, generate, loadFloor, MODELS, seatCount, ShardedExperts } from './moe.ts';
import { RealSeat, parseSeats } from './seat.ts';
import { pastOn } from './past.ts';
import { openSecond } from './second.ts';
import { FolderSource, HubSource, type TensorSource } from './source.ts';
import { OUR_WALLETS, Till, type TillCount } from './till.ts';
import { Tokenizer } from './tokenizer.ts';

/** Circle's, on Solana. */
const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');

const here = dirname(fileURLToPath(import.meta.url));
/** What the floor reads out loud: book.json says which, and its text lies next to that. */
const openBook = () => { const { id, title } = JSON.parse(readFileSync(join(here, 'book.json'), 'utf8')) as { id: string; title: string }; return { title, text: readFileSync(join(here, `${id}.txt`), 'utf8') }; };
/** What GLM-5.2 asked 600 of its experts for one word (devtools/glm-600.ts). */
const WORD = join(here, '../../proof/word-600.json');
const env = process.env;
const c = MODELS[env.QUORUM_MODEL ?? 'olmoe'];
if (!c) throw new Error(`QUORUM_MODEL must be one of ${Object.keys(MODELS).join(', ')}`);
const source: TensorSource = env.QUORUM_WEIGHTS_DIR ? new FolderSource(env.QUORUM_WEIGHTS_DIR) : new HubSource(c.repo, c.revision);
const host = env.HOST ?? '0.0.0.0';
const port = Number(env.PORT ?? 10000);
const pricePerMCalls = BigInt(env.QUORUM_PRICE_PER_M ?? '1000000');
const creditMicro = BigInt(env.QUORUM_CREDIT_MICRO ?? '600');
const mode = process.argv[2];
const kernel = env.QUORUM_NATIVE === 'none' || mode === 'reference' ? null : buildNative(join(tmpdir(), 'quorum-kernel'), console.log), native = kernel ? loadNative(kernel) : null;
pastOn(native);

if (mode === 'seat') {
  const seats = parseSeats(c, env.QUORUM_SEATS ?? 'band:0/1');
  const s = new RealSeat({ c, seats, source, label: env.QUORUM_LABEL ?? 'seat', pricePerMCalls, creditMicro, host, port, lie: env.QUORUM_LIE === '1', native });
  // The host keeps the seat before this one until the port opens, so it opens when there is something to answer with.
  console.log(`${s.o.label}: loading ${seats.length} experts from ${source.label}`);
  await s.load();
  await s.listen();
  console.log(`${s.o.label}: listening on ${host}:${port}`);
} else if (mode === 'floor') {
  const urls = (env.QUORUM_SEAT_URLS ?? '').split(',').map((u) => u.trim().replace(/\/$/, '')).filter(Boolean);
  if (!urls.length) throw new Error('set QUORUM_SEAT_URLS');
  const threads = Number(env.QUORUM_THREADS ?? 1);
  const history = env.QUORUM_HISTORY ?? join(here, '../../proof/history.json');
  const second = env.QUORUM_HOUSE_TAB ? () => openSecond({
    before: readHistory(history, c)?.second,
    c, source, reader: new ChainReader(new Connection(env.QUORUM_RPC!, 'confirmed'), undefined, undefined, { budgetPerMin: 30 }), model: Number(env.QUORUM_HOUSE_MODEL ?? 3),
    tab: new PublicKey(env.QUORUM_HOUSE_TAB!), session: bs58.decode(env.QUORUM_HOUSE_SESSION!), share: Number(env.QUORUM_HOUSE_SHARE ?? 0.25), pricePerMCalls: BigInt(Math.round(Number(env.QUORUM_HOUSE_PRICE ?? 0) * 1e6)), dailyMicro: BigInt(Math.round(Number(env.QUORUM_HOUSE_DAILY ?? 1) * 1e6)),
    midday: true, onTrouble: (line) => console.log(`second look: ${line}`),
  }) : undefined;
  const book = second && env.QUORUM_BOOK !== 'none' ? openBook() : undefined;
  // Reads are few: a blockhash for each sealed answer at most, whether a holder has a USDC account, and the payment itself.
  const till = env.QUORUM_TILL_KEY ? (before?: TillCount) => new Till({
    before, conn: new Connection(env.QUORUM_RPC!, 'confirmed'), key: Keypair.fromSecretKey(bs58.decode(env.QUORUM_TILL_KEY!)), payTo: new PublicKey(env.QUORUM_TILL_TO!), usdc: USDC,
    priceMicro: BigInt(Math.round(Number(env.QUORUM_TILL_PRICE ?? 0.01) * 1e6)), model: Number(env.QUORUM_HOUSE_MODEL ?? 3), url: 'https://quorumchamber.com/pay/v1/chat/completions',
    ours: env.QUORUM_OURS ? env.QUORUM_OURS.split(',').map((w) => w.trim()).filter(Boolean) : OUR_WALLETS,
  }) : undefined;
  // Which token usually follows which, for this model's tokenizer (devtools/ngram/build.py).
  const often = join(here, 'usual.bin'), usual = c === MODELS.olmoe && env.QUORUM_USUAL !== 'none' && existsSync(often) ? new Usual(readFileSync(often)) : undefined;
  const f = new FloorServer({ till, telegram: env.QUORUM_TG_TOKEN ? { token: env.QUORUM_TG_TOKEN } : undefined, book, c, source, seatUrls: urls, pricePerMCalls, creditMicro, host, port, threads, native, second, atOnce: env.QUORUM_AT_ONCE ? Number(env.QUORUM_AT_ONCE) : undefined, rounds: env.QUORUM_ROUNDS ? Number(env.QUORUM_ROUNDS) : undefined, ahead: env.QUORUM_AHEAD ? Number(env.QUORUM_AHEAD) : undefined, reference: env.QUORUM_REFERENCE ?? join(here, '../../proof/reference.json'), history, crowd: existsSync(WORD) ? WORD : undefined, usual });
  await f.listen();
  console.log(`floor: listening on ${host}:${port}, ${urls.length} seat machines, ${f.a.threads} threads, weights from ${source.label}`);
  await f.boot();
} else if (mode === 'reference') {
  const t0 = Date.now();
  const a = new Arena();
  a.reserve(floorBytes(c) + (1 << 24));
  const tok = new Tokenizer(await source.readJson('tokenizer.json'));
  const floor = await loadFloor(a, source, c, (s) => console.log(`floor: ${s}`));
  const all = new ShardedExperts(c);
  await all.load(source, [...Array(seatCount(c)).keys()], 8, (d) => d % 64 === 0 && console.log(`experts: ${d}/${seatCount(c)}`));
  const leaves = [...Array(seatCount(c)).keys()].map((s) => all.leaf(s));
  const runs: ProofRun[] = [];
  for (const p of PROOF_PROMPTS) {
    const ids = chatIds(tok, c, [{ role: 'user', content: p.prompt }]);
    const t1 = Date.now();
    const r = await generate(a, floor, ids, all.call, p);
    const text = tok.decode(r.tokens.filter((t) => !c.eos.includes(t)));
    runs.push({ ...p, tokens: r.tokens, text, fingerprint: r.fingerprint, ms: Date.now() - t1 });
    console.log(`${p.seed}: ${r.fingerprint}\n${text}\n`);
  }
  const out = { model: c.name, revision: c.revision, machine: env.QUORUM_REFERENCE_MACHINE ?? `one machine holding all ${seatCount(c).toLocaleString('en-US')} experts`, weightsRoot: merkleRoot(leaves).toString('hex'), runs, secs: Math.round((Date.now() - t0) / 1000) };
  const json = JSON.stringify(out, null, 1);
  if (process.argv[3]) writeFileSync(process.argv[3], json);
  console.log(`QUORUM_REFERENCE_JSON ${JSON.stringify(out)}`);
} else {
  console.error('usage: serve.ts seat | floor | reference [out.json]');
  process.exit(2);
}
