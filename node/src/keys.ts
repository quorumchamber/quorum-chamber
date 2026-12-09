// ed25519 with node:crypto only. A Solana secret key is 64 bytes: the 32-byte seed, then the public key.
import { createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Keypair } from '@solana/web3.js';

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
