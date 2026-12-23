// What a floor asks a seat, in one piece, so it can travel on an open line (src/line.ts) as well as in a request:
//
//   u16 length of the seats' list | the list: 5,9;5,12;7 | the vectors, end to end
//
// Without a list the rest is JSON: {seats, x}.
export type Ask = { seats?: string; body: Uint8Array };

export function packAsk({ seats = '', body }: Ask): Buffer {
  const n = Buffer.byteLength(seats), b = Buffer.allocUnsafe(2 + n + body.length);
  b.writeUInt16LE(n, 0);
  b.write(seats, 2, 'utf8');
  b.set(body, 2 + n);
  return b;
}

export function unpackAsk(b: Buffer): { seats?: string; body: Buffer } {
  const n = b.length < 2 ? 0 : b.readUInt16LE(0);
  if (b.length < 2 + n) throw new Error('the call did not arrive whole');
  return { seats: n ? b.toString('utf8', 2, 2 + n) : undefined, body: b.subarray(2 + n) };
}

/** The same ask as the headers of a request, its body beside them. */
export const askHeaders = (tab: string, voucher: string | undefined, seats: string | undefined): Record<string, string> => ({
  ...(seats === undefined ? { 'content-type': 'application/json' } : { 'content-type': 'application/octet-stream', 'x-quorum-seats': seats }),
  'x-quorum-tab': tab,
  ...(voucher ? { 'x-quorum-voucher': voucher } : {}),
});
