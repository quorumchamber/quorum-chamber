// The key of the seats this browser serves, for questions asked on this site: their holder goes first here too, without
// copying anything. The floor answers a key it no longer takes as it answers anybody.
import { DEMO_MODEL } from './chain';
import { friendPass } from './friendPass';
import { makeKey } from './seatKey';
import { keptKey, signWith } from './tabKey';

const HOUR = 3_600_000;
/** What a question here goes out with: the asker's own seats, or a friend's. */
export const askingPass = async () => (await seatPass()) ?? friendPass();

let made: { address: string; at: number; key: string } | null = null;

export async function seatPass(model = DEMO_MODEL): Promise<string | undefined> {
  try {
    const kept = await keptKey();
    if (!kept?.wallet || kept.model !== model) return undefined;
    if (made?.address !== kept.address || Date.now() - made.at > 24 * HOUR) made = { address: kept.address, at: Date.now(), key: await makeKey(kept.raw, signWith(kept)) };
    return made.key;
  } catch {
    return undefined;
  }
}
