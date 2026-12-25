// Builds one unsigned Solana transaction as bytes, which is all a wallet needs to show it, sign it and send it.
import { b58decode } from './b58.ts';

export type Meta = { key: Uint8Array; signer?: boolean; writable?: boolean };
export type Ix = { program: Uint8Array; metas: Meta[]; data: Uint8Array };

export const joinBytes = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** Solana's short length prefix: seven bits a byte, the top bit says another byte follows. */
function short(n: number): Uint8Array {
  const out: number[] = [];
  for (; n > 0x7f; n >>= 7) out.push((n & 0x7f) | 0x80);
  return Uint8Array.from([...out, n]);
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * One transaction with an empty place for the wallet's signature, the only one it asks for. With `sponsor` somebody else pays
 * the network's fee: they sign first and stand in nothing else, and the wallet is asked for its consent alone.
 */
export function unsigned(payer: Uint8Array, ixs: Ix[], blockhash: string, sponsor?: Uint8Array): Uint8Array {
  const keys: Required<Meta>[] = [...(sponsor ? [{ key: sponsor, signer: true, writable: true }] : []), { key: payer, signer: true, writable: !sponsor }], signers = keys.length;
  const add = (m: Meta) => {
    const old = keys.find((k) => same(k.key, m.key));
    if (sponsor && same(m.key, sponsor)) throw new Error('whoever pays the fee takes no other part');
    if (m.signer && !(old && old.signer)) throw new Error('only the wallet signs');
    if (old) old.writable ||= !!m.writable;
    else keys.push({ key: m.key, signer: false, writable: !!m.writable });
  };
  for (const ix of ixs) { ix.metas.forEach(add); add({ key: ix.program }); }
  const order = [...keys.slice(0, signers), ...keys.slice(signers).filter((k) => k.writable), ...keys.slice(signers).filter((k) => !k.writable)];
  const at = (key: Uint8Array) => order.findIndex((k) => same(k.key, key));
  const readonly = order.slice(signers).filter((k) => !k.writable).length;
  const message = joinBytes(
    ...(sponsor ? [Uint8Array.of(0x80)] : []), Uint8Array.of(signers, order.slice(0, signers).filter((k) => !k.writable).length, readonly), short(order.length), ...order.map((k) => k.key), b58decode(blockhash), short(ixs.length),
    ...ixs.map((ix) => joinBytes(Uint8Array.of(at(ix.program)), short(ix.metas.length), Uint8Array.from(ix.metas, (m) => at(m.key)), short(ix.data.length), ix.data)),
    ...(sponsor ? [Uint8Array.of(0)] : []),
  );
  return joinBytes(short(signers), new Uint8Array(64 * signers), message);
}
