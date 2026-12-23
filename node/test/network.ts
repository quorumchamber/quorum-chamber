import { connect, createServer as listener, type AddressInfo, type Socket } from 'node:net';

/** A network between two machines that can forget every connection it carries: nobody is told, and what is sent later is refused. */
export async function network(to: string) {
  const live = new Set<{ near: Socket; far: Socket }>(), port = Number(new URL(to).port);
  let lines = 0;
  const s = listener((near) => {
    const far = connect(port, '127.0.0.1'), pair = { near, far };
    lines++; live.add(pair);
    for (const [a, b] of [[near, far], [far, near]]) { a.on('error', () => {}); a.on('data', (d) => (live.has(pair) ? b.write(d) : near.resetAndDestroy())); a.on('close', () => { if (live.delete(pair)) b.destroy(); }); }
  });
  const url = await new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
  return { url, lines: () => lines, forget: () => { for (const p of [...live]) { live.delete(p); p.far.destroy(); } }, close: () => { live.forEach((p) => { p.near.destroy(); p.far.destroy(); }); s.close(); } };
}
