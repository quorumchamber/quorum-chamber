// `quorum sit`: from nothing to working inside the live demo in about ten seconds. No wallet, no tokens, nothing signed.
import type { ModelAccount } from '../chain/program.ts';
import { OLMOE } from '../real/moe.ts';
import { moeSeatBytes } from '../real/holder.ts';
import { HubSource } from '../real/source.ts';
import { sitIn, type Tally } from './guest.ts';
import { GuestScreen, seatsNamed, time } from './guest-screen.ts';
import { getReady, openSeats, type OpenOptions, type Ready } from './open.ts';

export type DemoModel = OpenOptions['model'];
/** The demo's model as it stands on Solana, for a machine whose RPC doesn't answer. A seat is checked against the same root either way. */
export const CARRIED: DemoModel = {
  name: OLMOE.name, layers: OLMOE.layers, denseLayers: 0, experts: OLMOE.experts, expertBytes: moeSeatBytes(OLMOE),
  weightsRoot: Buffer.from('15d884bc77f7db4b227319a0b7019b80dfd88d328b95ebb771d4532dc8bb0842', 'hex'),
};

export type SitOptions = {
  seats?: number[];
  count?: number;
  floor?: string;
  /** The model's account, read from Solana. */
  account: () => Promise<ModelAccount | DemoModel>;
  open: Pick<OpenOptions, 'dir' | 'memory'> & Partial<OpenOptions>;
  out: { write(s: string): unknown; isTTY?: boolean; columns?: number; rows?: number };
  signal: AbortSignal;
  everyMs?: number;
  /** What was asked for before Enter. */
  ahead?: Ahead;
  /** When Enter was pressed. */
  from?: number;
};

type Root = { model: DemoModel; read: boolean };
export type Ahead = { root: Promise<Root>; open: SitOptions['open']; ready: Ready };
/** Everything a seat waits for that doesn't depend on which one it is: the root on Solana, the list of prints, and where the model's files are kept. No weights yet. */
export function lookAhead(o: Pick<SitOptions, 'account' | 'open'>): Ahead {
  let open = o.open;
  if (!open.demo) { const source = new HubSource(OLMOE.repo, OLMOE.revision); for (const k of [1, 2, 3]) source.warm(`model-0000${k}-of-00003.safetensors`); open = { ...open, demo: { c: OLMOE, source } }; }
  return { root: rootOf(o.account), open, ready: getReady(open) };
}

/** The root on chain when Solana answers within a few seconds, else the one this version carries. */
async function rootOf(account: SitOptions['account']): Promise<Root> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    const model = await Promise.race([account(), new Promise<never>((_, no) => { t = setTimeout(() => no(new Error('slow')), 6_000); })]);
    return { model, read: true };
  } catch { return { model: CARRIED, read: false }; } finally { clearTimeout(t); }
}

export async function sit(o: SitOptions): Promise<Tally> {
  const c = OLMOE, live = !!o.out.isTTY, screen = live ? new GuestScreen(o.out, c) : null, say = (line: string) => { if (screen) screen.says(line); else o.out.write(`${line}\n`); };
  const { root, open, ready } = o.ahead ?? lookAhead(o), from = o.from ?? performance.timeOrigin;
  let mine: number[] = [], since = 0, told = 0, first = 0;
  screen?.start();
  try {
    const t = await sitIn({
      floor: o.floor, seats: o.seats, count: o.count, signal: o.signal,
      onSeat: (d) => { if (mine.length) return; mine = d.seats; screen?.sat(mine, d.title); say(screen ? 'Reading its weights from the model’s own files.' : `${seatsNamed(mine)}: reading the weights, while a live AI reads ${d.title}`); },
      open: async (seats) => {
        getReady(open, ready, seats[0]);
        const { model, read } = await root, one = moeSeatBytes(c);
        let done = 0;
        const runtime = await openSeats({ ...open, ready, model, seats, log: () => { if (++done < seats.length) say(`${done} of ${seats.length} seats here, ${((one * done) / 1e6).toFixed(0)} MB in memory.`); } });
        say(read ? 'Checked against the root on Solana. The next words that call you are yours.' : 'Checked against the root this version carries, the same as on Solana. The next words that call you are yours.');
        return runtime;
      },
      onReady: () => { since = Date.now(); },
      onWords: (w, tally) => {
        if (!first && tally.same) { first = Date.now() - from; if (screen) screen.first = first; else say(`First right answer ${(first / 1000).toFixed(1)} s after Enter.`); }
        screen?.words(w, tally);
        if (screen || Date.now() - told < (o.everyMs ?? 60_000) || !tally.answered) return;
        told = Date.now();
        say(`${tally.answered.toLocaleString('en-US')} calls answered, ${tally.same.toLocaleString('en-US')} the same to the byte`);
      },
      onWait: () => say('Somebody asked it a question. The book waits for them.'),
      onAway: (why, ms) => say(`${why[0].toUpperCase()}${why.slice(1)}. Trying again in ${time(ms)}.`),
    });
    if (t.answered) o.out.write(goodbye(mine, t, Date.now() - since));
    return t;
  } finally { screen?.stop(); }
}

export function goodbye(seats: number[], t: Tally, ms: number): string {
  const n = (v: number) => v.toLocaleString('en-US');
  return `
  You sat for ${time(ms)}: ${n(t.answered)} ${t.answered === 1 ? 'call' : 'calls'}, ${t.same === t.answered ? 'every one' : n(t.same)} the same to the byte.

  Keep ${seats.length === 1 ? 'the seat' : 'the seats'}. Hold 1,000 $QRM for each and its calls count: a cent in USDC for every 5,000.
  For now we pay for them ourselves, at most $1 a day for everybody together.
    npx quorumchamber join

  Show somebody where you sat:
    https://quorumchamber.com/sit/${seats[0]}/

`;
}
