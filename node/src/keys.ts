// ed25519 with node:crypto only. A Solana secret key is 64 bytes: the 32-byte seed, then the public key.
import { createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Keypair, type PublicKey } from '@solana/web3.js';

const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');

export type Sign = (message: Uint8Array) => Uint8Array;

export function signer(secret: Uint8Array): Sign {
  const key = createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(secret.subarray(0, 32))]), format: 'der', type: 'pkcs8' });
  return (m) => edSign(null, Buffer.from(m), key);
}

export function ed25519Verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  const key = createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(publicKey)]), format: 'der', type: 'spki' });
  return edVerify(null, Buffer.from(message), key, Buffer.from(signature));
}

export function loadKeypair(path: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8')) as number[]));
}

/** The key this machine keeps at `path`, made on first use and readable only by its owner. */
export function ownKeypair(path: string): { key: Keypair; made: boolean } {
  if (existsSync(path)) return { key: loadKeypair(path), made: false };
  const key = Keypair.generate();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify([...key.secretKey]), { mode: 0o600, flag: 'wx' });
  return { key, made: true };
}

/** The first of these key files that holds the key a node registered with. */
export function keypairFor(want: PublicKey, paths: string[]): Keypair | null {
  for (const p of paths) {
    if (!existsSync(p)) continue;
    const key = loadKeypair(p);
    if (key.publicKey.equals(want)) return key;
  }
  return null;
}
