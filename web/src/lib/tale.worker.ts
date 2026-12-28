// The storyteller of /tale/: a small mixture-of-experts model inside one program file built for Solana's virtual machine,
// run here word by word on the site's copy of that machine (sbpf.ts). Every step is what one transaction would ask of it.
import { layOut, load, run, type Program } from './sbpf.ts';

/** The account the tale lives in, as tale/src/chain.rs lays it out. */
const SIZE = 4096 + 2 * 3 * 64 * 28 * 8, STATE = 0, LENGTH = 88, WOKE = 96, TEXT = 104;
export type Kind = 'open' | 'read' | 'said';
export type Ask = { do: 'load' } | { do: 'tell'; run: number; start: number[]; seed: Uint8Array; words: number };
export type Step = { at: 'step'; run: number; kind: Kind; units: number; woke: number[]; text: string; over: boolean };
export type Tell = { at: 'ready' } | Step | { at: 'end'; run: number } | { at: 'broke'; run: number; code: number };

const page = self as unknown as { postMessage(m: Tell): void; onmessage: ((e: MessageEvent<Ask>) => void) | null };
const me = new Uint8Array(32).fill(7), author = new Uint8Array(32).fill(9), tale = new Uint8Array(32).fill(1);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let program: Program, now = 0;

page.onmessage = async ({ data }) => {
  if (data.do === 'load') {
    const file = await fetch('/tale.so?v1');
    if (!file.ok) throw new Error(`the program file didn't come: ${file.status}`);
    program = load(new Uint8Array(await file.arrayBuffer()));
    page.postMessage({ at: 'ready' });
    return;
  }
  now = data.run;
  let account = new Uint8Array(SIZE);
  const go = (kind: Kind, ask: number[]) => {
    const { input, at } = layOut([{ key: tale, owner: me, data: account, writable: true }, { key: author, owner: new Uint8Array(32), data: new Uint8Array(0), signer: true, writable: true }], Uint8Array.from(ask), me);
    const r = run(program, input);
    if (r.code) { page.postMessage({ at: 'broke', run: data.run, code: r.code }); return false; }
    account = input.slice(at[0], at[0] + SIZE);
    const n = new DataView(account.buffer, account.byteOffset).getUint32(LENGTH, true);
    page.postMessage({ at: 'step', run: data.run, kind, units: r.units, woke: kind === 'open' ? [] : Array.from(account.slice(WOKE, WOKE + 6)), text: new TextDecoder().decode(account.slice(TEXT, TEXT + n)), over: account[STATE] !== 1 });
    return true;
  };
  if (!go('open', [0, ...data.seed])) return;
  for (const t of data.start) { await wait(45); if (now !== data.run || !go('read', [1, t & 255, t >> 8])) return; }
  for (let i = 0; i < data.words && account[STATE] === 1; i++) { await wait(95); if (now !== data.run || !go('said', [2])) return; }
  page.postMessage({ at: 'end', run: data.run });
};
