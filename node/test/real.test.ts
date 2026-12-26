import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Arena, matmul, quantBatch, quantMatrix } from '../src/real/arena.ts';
import { expertLeaf, forward, generate, LocalExperts, loadFloor, seatCount, Session, ShardedExperts, shared, topIds, type MoeConfig } from '../src/real/moe.ts';
import { Contexts, FloorServer } from '../src/real/floor-server.ts';
import { ofUs } from '../src/real/ofUs.ts';
import { RealSeat, bandSeats } from '../src/real/seat.ts';
import { Chamber, discoverMachines } from '../src/real/chamber.ts';
import { Tokenizer } from '../src/real/tokenizer.ts';
import type { TensorInfo, TensorSource } from '../src/real/source.ts';
import { decodeCall, encodeCall } from '../src/real/wire.ts';
import { FolderSource } from '../src/real/source.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TINY: MoeConfig = {
  name: 'tiny-moe', repo: 'test/tiny', revision: '0000000', license: 'none',
  hidden: 64, inter: 32, layers: 3, experts: 8, topK: 2, heads: 4, headDim: 16, vocab: 97,
  eps: 1e-5, theta: 10000, normTopK: false, bos: 0, eos: [1], maxCtx: 64, longest: 4096,
};

/** Seeded random bf16 tensors with the OLMoE names, held in memory. */
class RandomSource implements TensorSource {
  readonly label = 'random';
  private shapes = new Map<string, number[]>();
  constructor(c: MoeConfig) {
    const hk = c.heads * c.headDim;
    this.shapes.set('model.embed_tokens.weight', [c.vocab, c.hidden]);
    this.shapes.set('lm_head.weight', [c.vocab, c.hidden]);
    this.shapes.set('model.norm.weight', [c.hidden]);
    for (let l = 0; l < c.layers; l++) {
      const p = `model.layers.${l}`;
      for (const n of ['input_layernorm', 'post_attention_layernorm']) this.shapes.set(`${p}.${n}.weight`, [c.hidden]);
      for (const n of ['q_proj', 'k_proj', 'v_proj']) this.shapes.set(`${p}.self_attn.${n}.weight`, [hk, c.hidden]);
      this.shapes.set(`${p}.self_attn.o_proj.weight`, [c.hidden, hk]);
      this.shapes.set(`${p}.self_attn.q_norm.weight`, [hk]);
      this.shapes.set(`${p}.self_attn.k_norm.weight`, [hk]);
      this.shapes.set(`${p}.mlp.gate.weight`, [c.experts, c.hidden]);
      for (let e = 0; e < c.experts; e++) {
        this.shapes.set(`${p}.mlp.experts.${e}.gate_proj.weight`, [c.inter, c.hidden]);
        this.shapes.set(`${p}.mlp.experts.${e}.up_proj.weight`, [c.inter, c.hidden]);
        this.shapes.set(`${p}.mlp.experts.${e}.down_proj.weight`, [c.hidden, c.inter]);
      }
    }
  }
  async info(name: string): Promise<TensorInfo> {
    const shape = this.shapes.get(name);
    if (!shape) throw new Error(`no tensor ${name}`);
    return { dtype: 'BF16', shape, start: 0, end: shape.reduce((a, b) => a * b) * 2, shard: 'mem' };
  }
  async read(name: string): Promise<Uint8Array> {
    const shape = this.shapes.get(name)!;
    const n = shape.reduce((a, b) => a * b);
    let h = 2166136261;
    for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619) >>> 0;
    const norm = name.endsWith('norm.weight');
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
      h = (h + 0x9e3779b9) >>> 0;
      const r = (h / 4294967296) * 2 - 1;
      f[i] = norm ? 1 + 0.1 * r : r * (1 / Math.sqrt(shape[shape.length - 1]));
    }
    const u = new Uint32Array(f.buffer);
    const out = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) {
      out[2 * i] = (u[i] >>> 16) & 0xff;
      out[2 * i + 1] = u[i] >>> 24;
    }
    return out;
  }
  async readJson<T>(): Promise<T> {
    throw new Error('no files');
  }
  names() {
    return [...this.shapes.keys()];
  }
}

/** Write every tensor of a source into one .safetensors file, the format the Hub serves. */
async function writeSafetensors(src: RandomSource, file: string) {
  const names = src.names().sort();
  const header: Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }> = {};
  const blobs: Uint8Array[] = [];
  let off = 0;
  for (const n of names) {
    const b = await src.read(n);
    header[n] = { dtype: 'BF16', shape: (await src.info(n)).shape, data_offsets: [off, off + b.length] };
    blobs.push(b);
    off += b.length;
  }
  const json = Buffer.from(JSON.stringify(header));
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(json.length));
  writeFileSync(file, Buffer.concat([len, json, ...blobs]));
}

test('the SIMD kernel and plain JavaScript give the same integers', () => {
  const a = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
  const rows = 48, cols = 2048;
  const w = Float32Array.from({ length: rows * cols }, (_, i) => Math.sin(i * 0.731) * (i % 113 === 0 ? 3 : 0.05));
  const m = quantMatrix(a, w, rows, cols);
  const xb = quantBatch([0, 1, 2, 3].map((k) => Float64Array.from({ length: cols }, (_, i) => Math.cos(i * 0.17 + k) * (i % 61 === 0 ? 40 : 1))), cols);
  assert.deepEqual(matmul(a, m, xb), matmul(a, m, xb, true));
});

test('threads split a matmul by rows and give the same integers as one thread', async () => {
  const one = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
  const four = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20, threads: 4, minThreadWork: 0 });
  assert.equal(four.threads, 4);
  for (const rows of [1, 3, 37, 515]) {
    const cols = 256;
    const w = Float32Array.from({ length: rows * cols }, (_, i) => Math.sin(i * 0.391) * (i % 97 === 0 ? 2 : 0.04));
    const xb = quantBatch([0, 1, 2].map((k) => Float64Array.from({ length: cols }, (_, i) => Math.cos(i * 0.23 + k))), cols);
    assert.deepEqual(matmul(four, quantMatrix(four, w, rows, cols), xb), matmul(one, quantMatrix(one, w, rows, cols), xb), `${rows} rows`);
  }
  await four.close();
});

test('a threaded floor answers with the same fingerprint as a single-threaded one', async () => {
  const src = new RandomSource(TINY);
  const run = async (a: Arena) => {
    const floor = await loadFloor(a, src, TINY);
    const ex = new LocalExperts(a, TINY);
    await ex.load(src, [...Array(seatCount(TINY)).keys()]);
    return generate(a, floor, [0, 3, 5, 7], ex.call, { maxNew: 12, temperature: 0.7, topP: 0.9, seed: 'threads' });
  };
  const threaded = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20, threads: 3, minThreadWork: 0 });
  const a = await run(new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 }));
  const b = await run(threaded);
  assert.equal(b.fingerprint, a.fingerprint);
  assert.deepEqual(b.tokens, a.tokens);
  await threaded.close();
});

test('the top-64 pick is the same list as sorting the whole vocabulary', () => {
  let h = 7;
  const rnd = () => ((h = Math.imul(h ^ (h >>> 13), 2654435761) + 1) >>> 0) / 4294967296;
  for (const n of [5, 64, 65, 1000, 50304]) {
    const logits = Float64Array.from({ length: n }, () => Math.round(rnd() * 40) / 4 - 5);
    const sorted = [...logits.keys()].sort((x, y) => logits[y] - logits[x] || x - y).slice(0, 64);
    assert.deepEqual(topIds(logits, 64), sorted, `${n} logits`);
  }
});

test('a call survives the wire byte for byte', () => {
  const xb = quantBatch([Float64Array.from({ length: 64 }, (_, i) => i - 30), Float64Array.from({ length: 64 }, (_, i) => Math.sin(i))], 64);
  const jobs = [{ seat: 3, tok: 0 }, { seat: 9, tok: 1 }, { seat: 4, tok: 1 }];
  const back = decodeCall(encodeCall(2, xb, jobs), 64);
  assert.equal(back.layer, 2);
  assert.deepEqual(back.jobs, jobs);
  assert.deepEqual(back.x.q, xb.q);
  assert.deepEqual(back.x.scale, xb.scale);
});

test('batching tokens never changes an expert answer', async () => {
  const a = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
  const src = new RandomSource(TINY);
  const ex = new LocalExperts(a, TINY);
  await ex.load(src, [5]);
  const xs = [0, 1, 2].map((k) => Float64Array.from({ length: 64 }, (_, i) => Math.cos(i * 0.3 + k)));
  const all = ex.answer(quantBatch(xs, 64), [0, 1, 2].map((tok) => ({ seat: 5, tok })));
  const one = ex.answer(quantBatch([xs[1]], 64), [{ seat: 5, tok: 0 }]);
  assert.deepEqual(all[1], one[0]);
});

test('three seat machines over HTTP give the same bits as one machine holding every expert', async () => {
  const src = new RandomSource(TINY);
  const a = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
  const floor = await loadFloor(a, src, TINY);
  const everything = new LocalExperts(a, TINY);
  await everything.load(src, [...Array(seatCount(TINY)).keys()]);

  const seats = [0, 1, 2].map((i) => new RealSeat({ c: TINY, seats: bandSeats(TINY, i, 3), source: src, label: `m${i}`, pricePerMCalls: 2_000_000_000n, creditMicro: 40_000n }));
  await Promise.all(seats.map((s) => s.load()));
  const urls = await Promise.all(seats.map((s) => s.listen()));
  const machines = await discoverMachines(urls);
  const auditor = new LocalExperts(a, TINY);
  await auditor.load(src, [0, 9, 20]);
  const chamber = new Chamber(TINY, machines, auditor, 2_000_000_000n, 40_000n);

  const prompt = [0, 5, 17, 42, 8, 63, 2];
  const o = { maxNew: 12, temperature: 0.8, topP: 0.95, seed: 'test-seed', chunk: 3 };
  const alone = await generate(a, floor, prompt, everything.call, o);
  const split = await generate(a, floor, prompt, chamber.call, o);
  assert.deepEqual(split.tokens, alone.tokens);
  assert.equal(split.fingerprint, alone.fingerprint);
  assert.ok(chamber.checked > 0, 'the floor checked some answers against its own copy');
  assert.equal(chamber.identical, chamber.checked);
  assert.ok(machines.every((m) => m.calls > 0n), 'every machine answered');
  assert.ok(machines.some((m) => m.paid > 0n), 'vouchers were sent');
  assert.ok(seats.every((s) => [...s.ledgers.values()].every((l) => l.best === null || l.best.cumulative <= (l.calls * 2_000_000_000n) / 1_000_000n)));
  await Promise.all(seats.map((s) => s.close()));
});

test('experts spread over several arenas answer with the same bytes as one arena', async () => {
  const src = new RandomSource(TINY);
  const a = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
  const floor = await loadFloor(a, src, TINY);
  const one = new LocalExperts(a, TINY);
  await one.load(src, [...Array(seatCount(TINY)).keys()]);
  const spread = new ShardedExperts(TINY, 5);
  await spread.load(src, [...Array(seatCount(TINY)).keys()]);
  const o = { maxNew: 8, temperature: 0.8, topP: 0.95, seed: 'arenas', chunk: 4 };
  const x = await generate(a, floor, [0, 7, 3, 11], one.call, o);
  const y = await generate(a, floor, [0, 7, 3, 11], spread.call, o);
  assert.equal(y.fingerprint, x.fingerprint);
  assert.equal(spread.leaf(9).toString('hex'), expertLeaf(a, one.held.get(9)!).toString('hex'));
});

test('an arena refuses to pass 2 GiB instead of wrapping its offsets', () => {
  const a = new Arena({ scratchInBytes: 1 << 10, scratchOutBytes: 1 << 10 });
  assert.throws(() => a.reserve(2 ** 31), /at most/);
});

test('prefill in chunks gives the same logits as one token at a time', async () => {
  const src = new RandomSource(TINY);
  const a = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
  const floor = await loadFloor(a, src, TINY);
  const ex = new LocalExperts(a, TINY);
  await ex.load(src, [...Array(seatCount(TINY)).keys()]);
  const toks = [0, 4, 9, 16, 25];
  const s1 = new Session(TINY), s2 = new Session(TINY);
  const whole = await forward(a, floor, s1, toks, ex.call);
  let last;
  for (const t of toks) last = await forward(a, floor, s2, [t], ex.call);
  assert.deepEqual(whole.logits, last!.logits);
});

test('a seat that lies is caught by the floor copy', async () => {
  const src = new RandomSource(TINY);
  const a = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
  const floor = await loadFloor(a, src, TINY);
  const liar = new RealSeat({ c: TINY, seats: [...Array(seatCount(TINY)).keys()], source: src, label: 'liar', pricePerMCalls: 1n, creditMicro: 1_000_000n, lie: true });
  await liar.load();
  const machines = await discoverMachines([await liar.listen()]);
  const auditor = new LocalExperts(a, TINY);
  await auditor.load(src, [...Array(seatCount(TINY)).keys()].filter((s) => s % 2 === 0));
  const chamber = new Chamber(TINY, machines, auditor, 1n, 1_000_000n);
  await assert.rejects(generate(a, floor, [0, 3, 5], chamber.call, { maxNew: 4, temperature: 0, topP: 1, seed: 's' }), /different bytes/);
  assert.ok(machines[0].bad);
  await liar.close();
});

test('a chamber whose machines read weights from a local folder gives the same bits, with no network to the Hub', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-offline-'));
  try {
    const mem = new RandomSource(TINY);
    await writeSafetensors(mem, join(dir, 'model.safetensors'));
    const disk = new FolderSource(dir);
    const a = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
    const floorMem = await loadFloor(a, mem, TINY);
    const all = new LocalExperts(a, TINY);
    await all.load(mem, [...Array(seatCount(TINY)).keys()]);
    const b = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
    const floorDisk = await loadFloor(b, disk, TINY);
    const seats = [0, 1].map((i) => new RealSeat({ c: TINY, seats: bandSeats(TINY, i, 2), source: disk, label: `lan${i}`, pricePerMCalls: 1_000_000n, creditMicro: 50n }));
    await Promise.all(seats.map((x) => x.load()));
    const machines = await discoverMachines(await Promise.all(seats.map((x) => x.listen())));
    const chamber = new Chamber(TINY, machines, null, 1_000_000n, 50n);
    const o = { maxNew: 10, temperature: 0.7, topP: 0.9, seed: 'offline' };
    const alone = await generate(a, floorMem, [0, 2, 4, 8], all.call, o);
    const lan = await generate(b, floorDisk, [0, 2, 4, 8], chamber.call, o);
    assert.equal(lan.fingerprint, alone.fingerprint);
    assert.ok(machines.every((m) => m.paid > 0n), 'vouchers flowed on the local network');
    await Promise.all(seats.map((x) => x.close()));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('byte-level BPE with added tokens', () => {
  const vocab: Record<string, number> = { a: 0, b: 1, c: 2, 'Ġ': 3, ab: 4, abc: 5, 'Ġab': 6, '<x>': 7 };
  const t = new Tokenizer({ added_tokens: [{ id: 7, content: '<x>', special: true }], normalizer: { type: 'NFC' }, model: { type: 'BPE', vocab, merges: ['a b', 'ab c', 'Ġ ab'] } });
  assert.deepEqual(t.encode('abc ab<x>c'), [5, 6, 7, 2]);
  assert.equal(t.decode([5, 6, 7, 2]), 'abc ab<x>c');
});

test('a session kept from an earlier turn gives the same answer as reading everything again', async () => {
  const src = new RandomSource(TINY);
  const a = new Arena({ scratchInBytes: 1 << 20, scratchOutBytes: 1 << 20 });
  const floor = await loadFloor(a, src, TINY);
  const ex = new LocalExperts(a, TINY);
  await ex.load(src, [...Array(seatCount(TINY)).keys()]);
  const o = { maxNew: 6, temperature: 0.7, topP: 0.9, seed: 'turn' };
  const first = await generate(a, floor, [0, 3, 5, 7, 9, 11], ex.call, o);
  assert.equal(first.reused, 0);
  const kept = first.session.tokens.slice();
  const cases: [string, number[], number][] = [
    ['the next turn', [...kept, 2, 4, 6], kept.length],
    ['a turn that changes an earlier word', [...kept.slice(0, 4), 8, 8, 2], 4],
    ['the same prompt again', kept, kept.length - 1],
  ];
  for (const [name, prompt, reused] of cases) {
    const fresh = await generate(a, floor, prompt, ex.call, o);
    const again = await generate(a, floor, prompt, ex.call, o, undefined, first.session.copy());
    assert.equal(again.reused, reused, name);
    assert.equal(again.fingerprint, fresh.fingerprint, name);
    assert.deepEqual(again.tokens, fresh.tokens, name);
    assert.deepEqual(again.session.tokens, fresh.session.tokens, name);
  }
});

test('kept conversations: the best match is taken out, old and extra ones are dropped', () => {
  const s = (tokens: number[]) => Object.assign(new Session(TINY), { tokens, pos: tokens.length });
  const kept = new Contexts(2, 60_000);
  const x = s([0, 1, 2, 3]), y = s([0, 1, 9]), z = s([0, 5]);
  kept.put(x);
  kept.put(y);
  kept.put(z);
  assert.equal(kept.size, 2);
  assert.equal(kept.take([0, 1, 2, 3, 4], 2), null, 'x was dropped as the oldest');
  assert.equal(kept.take([0, 1, 9, 4], 3), null, 'not better than the floor');
  assert.equal(kept.take([0, 1, 9, 4], 2), y);
  assert.equal(kept.size, 1);
  assert.equal(kept.take([0, 1, 9, 4], 0), z);
  const old = new Contexts(4, 0);
  old.put(x);
  assert.equal(old.take([0, 1, 2], 0), null, 'expired');
});

test('a chat starts with a line for the model and drops its oldest turns to fit, a proof starts with nothing', () => {
  const floor = new FloorServer({ c: TINY, source: new RandomSource(TINY), seatUrls: [], pricePerMCalls: 1n, creditMicro: 1n, host: '127.0.0.1', port: 0 });
  floor.tok = { encode: (s: string) => [...Buffer.from(s)], decode: () => '' } as unknown as Tokenizer;
  const text = (n: number, ch: string) => ch.repeat(n);
  const job = (messages: { role: 'user' | 'assistant'; content: string }[], proof: string | null = null) =>
    ({ messages, maxNew: 1, temperature: 0, topP: 1, seed: 's', proof, res: null, gone: false, window: 800 }) as unknown as Parameters<FloorServer['promptFor']>[0];
  const [intro, us] = floor.introIds();
  const short = floor.promptFor(job([{ role: 'user', content: 'hi' }]));
  assert.equal(shared(intro, short), intro.length, 'an ordinary question starts with the short line');
  const about = floor.promptFor(job([{ role: 'user', content: 'What is Quorum?' }]));
  assert.equal(shared(us, about), us.length, 'a question about us starts with who we are');
  const later = floor.promptFor(job([{ role: 'user', content: 'What is Quorum?' }, { role: 'assistant', content: 'A swarm.' }, { role: 'user', content: 'Why do cats purr?' }]));
  assert.equal(shared(us, later), us.length, 'and so does the rest of that talk');
  const long = job([
    { role: 'user', content: text(240, 'a') }, { role: 'assistant', content: text(240, 'b') },
    { role: 'user', content: text(240, 'c') }, { role: 'assistant', content: text(240, 'd') },
    { role: 'user', content: 'last' },
  ]);
  const ids = floor.promptFor(long);
  const body = Buffer.from(ids).toString();
  assert.ok(ids.length <= 800);
  assert.ok(body.startsWith(Buffer.from(intro).toString()));
  assert.ok(body.includes('last'), 'the newest question stays');
  assert.ok(!body.includes('aaa'), 'the oldest turn goes first');
  const proof = floor.promptFor(job([{ role: 'user', content: 'hi' }], 'quorum-proof-1'));
  assert.ok(!Buffer.from(proof).toString().includes('<|system|>'));
});

test('old turns are dropped two exchanges at a time, so the window start stays put while a chat grows', () => {
  const floor = new FloorServer({ c: TINY, source: new RandomSource(TINY), seatUrls: [], pricePerMCalls: 1n, creditMicro: 1n, host: '127.0.0.1', port: 0 });
  const id = (w: string) => [...w].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  floor.tok = { encode: (s: string) => s.split(/\s+|(?=<\|)/).filter(Boolean).map(id), decode: () => '' } as unknown as Tokenizer;
  const messages: { role: 'user' | 'assistant'; content: string }[] = [];
  let prev: number[] | null = null;
  let stable = 0, slid = 0;
  for (let n = 0; n < 16; n++) {
    messages.push({ role: 'user', content: `q${n} ${'w '.repeat(60)}` });
    const ids = floor.promptFor({ messages: messages.slice(), maxNew: 1, temperature: 0, topP: 1, seed: 's', proof: null, res: null, gone: false, window: 800 } as unknown as Parameters<FloorServer['promptFor']>[0]);
    assert.ok(ids.length <= 800);
    assert.ok(ids.includes(id(`q${n}`)), 'the newest question is always there');
    if (prev) {
      if (shared(prev, ids) === prev.length) stable++;
      else slid++;
    }
    prev = ids;
    messages.push({ role: 'assistant', content: `a${n} ${'v '.repeat(60)}` });
  }
  assert.ok(slid > 0, 'the chat outgrew the window');
  assert.ok(stable >= slid, `the window moved on ${slid} of ${stable + slid} turns`);
});

test('what is a question about us, and what is not', () => {
  for (const q of ['What is Quorum?', 'who are you', 'Who made you?', 'Are you ChatGPT?', 'What model is this?', 'How do holders get paid?', 'What is a seat?', 'how do I claim seats', 'what can I do on this site', '\ub108\ub294 \ub204\uad6c\uc57c?', '\ucffc\ub7fc\uc774 \ubb50\uc57c', '¿Quién eres?', 'Tell me about yourself', 'Can I run GLM-5.2 at home?', 'what does $QRM do'])
    assert.ok(ofUs(q), q);
  for (const q of ['Why is the sky blue?', 'Can you write a poem?', 'What do you think about cats?', 'A theater has 20 rows of 15 seats. How many seats are there?', 'What is a black hole?', 'Why do we dream?', 'How do I center a div in CSS?', 'Who made the first car?', 'Where are the best beaches?', 'What is the capital of Australia?', 'Which country is the largest?', 'Name my cat. She steals socks.', 'What is Solana, in two sentences?', 'Is it safe to eat raw eggs?'])
    assert.ok(!ofUs(q), q);
});
