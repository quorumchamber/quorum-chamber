// Builds one unsigned Solana transaction as bytes, which is all a wallet needs to show it, sign it and send it.
import { b58decode } from './b58';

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

/** One transaction with an empty place for the payer's signature. The payer is the only signer it allows. */
export function unsigned(payer: Uint8Array, ixs: Ix[], blockhash: string): Uint8Array {
  const keys: Required<Meta>[] = [{ key: payer, signer: true, writable: true }];
  const add = (m: Meta) => {
    const old = keys.find((k) => same(k.key, m.key));
    if (m.signer && !(old && old.signer)) throw new Error('only the wallet signs');
    if (old) old.writable ||= !!m.writable;
    else keys.push({ key: m.key, signer: false, writable: !!m.writable });
  };
  for (const ix of ixs) { ix.metas.forEach(add); add({ key: ix.program }); }
  const order = [keys[0], ...keys.slice(1).filter((k) => k.writable), ...keys.slice(1).filter((k) => !k.writable)];
  const at = (key: Uint8Array) => order.findIndex((k) => same(k.key, key));
  const readonly = order.filter((k) => !k.writable).length;
  const message = joinBytes(
    Uint8Array.of(1, 0, readonly), short(order.length), ...order.map((k) => k.key), b58decode(blockhash), short(ixs.length),
    ...ixs.map((ix) => joinBytes(Uint8Array.of(at(ix.program)), short(ix.metas.length), Uint8Array.from(ix.metas, (m) => at(m.key)), short(ix.data.length), ix.data)),
  );
  return joinBytes(short(1), new Uint8Array(64), message);
}
