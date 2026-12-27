// The package as a person gets it: packed, put into an empty folder without the network, and asked to do what it does.
// What dist/vendor makes has to be the same, byte for byte, as what the packages it was cut from make.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as web3 from '@solana/web3.js';
import bs58 from 'bs58';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), at = mkdtempSync(join(tmpdir(), 'quorum-pack-'));
try {
  const run = (cmd, args, cwd, env = {}) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  const [{ filename, files, unpackedSize }] = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', at], ROOT, { npm_config_dry_run: 'false' }));
  writeFileSync(join(at, 'package.json'), '{"name":"empty","private":true}');
  // Offline, so a package it still leaned on would stop it here.
  run('npm', ['install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts', join(at, filename)], at, { npm_config_dry_run: 'false', npm_config_global: 'false', npm_config_cache: join(at, 'cache') });
  assert.deepEqual(readdirSync(join(at, 'node_modules')).filter((f) => !f.startsWith('.')), ['quorumchamber'], 'nothing comes along');
  const home = join(at, 'node_modules/quorumchamber'), pkg = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8'));
  for (const { path } of files) {
    if (!path.endsWith('.js')) continue;
    const s = readFileSync(join(home, path), 'utf8');
    for (const [, name] of s.matchAll(/(?:\bfrom|\bimport\(|\brequire\()\s*["']([^"'./][^"']*)["']/g))
      assert.ok(name.startsWith('node:') || ['util', 'https', 'http', 'buffer', 'crypto', 'events', 'net', 'tls', 'stream', 'url', 'zlib', 'os', 'bufferutil', 'utf-8-validate'].includes(name), `${path} still asks for ${name}`);
    if (path !== 'dist/cli.js') await import(pathToFileURL(join(home, path)).href);
  }
  assert.ok(files.some((f) => f.path === 'dist/vendor/LICENSES.txt'), 'the licences go along');

  const mine = await import(pathToFileURL(join(home, 'dist/vendor/solana-web3.js')).href);
  const { default: b58 } = await import(pathToFileURL(join(home, 'dist/vendor/bs58.js')).href);
  const { WebSocket, WebSocketServer } = await import(pathToFileURL(join(home, 'dist/vendor/ws.js')).href);
  for (let i = 0; i < 200; i++) {
    const seed = Uint8Array.from({ length: 32 }, (_, k) => (i * 131 + k * 17 + 7) & 255), a = web3.Keypair.fromSeed(seed), b = mine.Keypair.fromSeed(seed);
    assert.equal(b.publicKey.toBase58(), a.publicKey.toBase58());
    assert.deepEqual([...b.secretKey], [...a.secretKey]);
    assert.equal(b58.encode(a.secretKey), bs58.encode(a.secretKey));
    assert.deepEqual([...b58.decode(bs58.encode(seed))], [...seed]);
    const program = web3.Keypair.fromSeed(seed.map((v) => v ^ 90)).publicKey.toBase58();
    const [pa, ba] = web3.PublicKey.findProgramAddressSync([Buffer.from('tab'), seed], new web3.PublicKey(program)), [pb, bb] = mine.PublicKey.findProgramAddressSync([Buffer.from('tab'), seed], new mine.PublicKey(program));
    assert.deepEqual([pb.toBase58(), bb], [pa.toBase58(), ba]);
    const made = (w, key) => {
      const pay = w.SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: new w.PublicKey(pa.toBase58()), lamports: 1000 + i });
      const signed = w.Ed25519Program.createInstructionWithPrivateKey({ privateKey: key.secretKey, message: seed });
      const own = new w.TransactionInstruction({ programId: new w.PublicKey(program), keys: [{ pubkey: key.publicKey, isSigner: true, isWritable: true }, { pubkey: w.SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false }], data: Buffer.from(seed) });
      const tx = new w.Transaction({ feePayer: key.publicKey, blockhash: bs58.encode(seed), lastValidBlockHeight: 9 }).add(signed, own, pay);
      tx.sign(key);
      return tx.serialize().toString('hex');
    };
    assert.equal(made(mine, b), made(web3, a), 'the same transaction, signature and all');
  }

  const chain = createServer((req, res) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => {
    const { id, method } = JSON.parse(s), context = { slot: 5 };
    const result = method === 'getAccountInfo' ? { context, value: { data: [Buffer.from('a seat').toString('base64'), 'base64'], executable: false, lamports: 7, owner: '11111111111111111111111111111111', rentEpoch: 0, space: 6 } } : { context, value: 42 };
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }); }).listen(0, '127.0.0.1');
  await new Promise((ok) => chain.once('listening', ok));
  const conn = new mine.Connection(`http://127.0.0.1:${chain.address().port}`, 'confirmed'), who = mine.Keypair.generate().publicKey;
  assert.equal(await conn.getBalance(who), 42);
  assert.equal((await conn.getAccountInfo(who)).data.toString(), 'a seat');
  chain.close(); chain.closeAllConnections();

  const hub = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await new Promise((ok) => hub.once('listening', ok));
  hub.on('connection', (c) => c.on('message', (m) => c.send(m, { binary: true })));
  const ws = new WebSocket(`ws://127.0.0.1:${hub.address().port}`); await new Promise((ok) => ws.once('open', ok));
  const big = Buffer.alloc(3_000_000, 173), back = new Promise((ok) => ws.once('message', ok)); ws.send(big);
  assert.ok(big.equals(await back), 'three megabytes there and back');
  ws.close(); hub.close();

  const quorum = (...args) => run(process.execPath, [join(home, pkg.bin.quorum), ...args], at, { HOME: at, NODE_ENV: '' }).trim();
  assert.equal(quorum('--version'), pkg.version);
  assert.match(quorum('--help'), new RegExp(`^Quorum ${pkg.version.replaceAll('.', '\\.')}`));
  console.log(`packed and installed with nothing else: ${files.length} files, ${(unpackedSize / 1e6).toFixed(1)} MB; the same keys, addresses and transactions as the packages it is made of`);
} finally { rmSync(at, { recursive: true, force: true }); }
process.exit(0);
