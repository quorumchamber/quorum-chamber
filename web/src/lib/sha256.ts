// SHA-256 that answers at once. The browser's own only answers later, and a Solana program asks for one in the middle of a step.
const K = new Int32Array(64), START = new Int32Array(8), W = new Int32Array(64);
{
  // The first 32 bits of the fractions of the cube and square roots of the first 64 primes.
  const root = (n: number, by: number) => { const r = Math.pow(n, 1 / by); return ((r - Math.floor(r)) * 2 ** 32) | 0; };
  for (let n = 2, i = 0; i < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (i < 8) START[i] = root(n, 2);
    K[i++] = root(n, 3);
  }
}

function block(h: Int32Array, d: Uint8Array, p: number) {
  for (let i = 0; i < 16; i++, p += 4) W[i] = (d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3];
  for (let i = 16; i < 64; i++) {
    const a = W[i - 15], b = W[i - 2];
    W[i] = (W[i - 16] + ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ (a >>> 3)) + W[i - 7] + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ (b >>> 10))) | 0;
  }
  let a = h[0], b = h[1], c = h[2], e4 = h[3], e = h[4], f = h[5], g = h[6], z = h[7];
  for (let i = 0; i < 64; i++) {
    const t = (z + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
    const u = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    z = g; g = f; f = e; e = (e4 + t) | 0; e4 = c; c = b; b = a; a = (t + u) | 0;
  }
  h[0] += a; h[1] += b; h[2] += c; h[3] += e4; h[4] += e; h[5] += f; h[6] += g; h[7] += z;
}

/** Of the parts, one after the other. */
export function sha256(...parts: Uint8Array[]): Uint8Array {
  const h = START.slice(), rest = new Uint8Array(128);
  let held = 0, all = 0;
  for (const part of parts) {
    all += part.length;
    let at = 0;
    if (held) {
      at = Math.min(64 - held, part.length);
      rest.set(part.subarray(0, at), held);
      held += at;
      if (held < 64) continue;
      block(h, rest, 0);
      held = 0;
    }
    for (; at + 64 <= part.length; at += 64) block(h, part, at);
    rest.set(part.subarray(at));
    held = part.length - at;
  }
  rest[held] = 0x80;
  rest.fill(0, held + 1);
  const end = held < 56 ? 64 : 128, v = new DataView(rest.buffer);
  v.setUint32(end - 8, Math.floor(all / 2 ** 29));
  v.setUint32(end - 4, (all << 3) >>> 0);
  block(h, rest, 0);
  if (end === 128) block(h, rest, 64);
  const out = new Uint8Array(32), o = new DataView(out.buffer);
  h.forEach((n, i) => o.setInt32(i * 4, n));
  return out;
}
