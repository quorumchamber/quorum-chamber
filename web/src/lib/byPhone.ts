// A wallet on a phone can give its seats to a tab on a computer. The computer shows its own key as a code, the phone signs
// for that key, and this finds the wallet that did: the model's floor lists who holds its seats, and the chain
// says which key each of them named.
import { b58decode, b58encode } from './b58';
import { DEMO_MODEL, accounts } from './chain';
import { getHolders } from './floor';
import type { Live } from './live';

/** `seat`: one that was asked for on this page, so the phone starts from it too. */
export const phoneLink = (key: string, model: number, seat: number | null = null, subject = '') => `${window.location.origin}/seat/?node=${key}&tab=1${model === DEMO_MODEL ? '' : `&model=${model}`}${seat === null ? '' : `&seat=${seat}`}${subject && `&subject=${subject}`}#claim`;

/** Pages opened inside a wallet's own browser, where the wallet is. */
export const inWallet = (url: string, site: string) => {
  const rest = `${encodeURIComponent(url)}?ref=${encodeURIComponent(site)}`;
  return { phantom: `https://phantom.com/ul/browse/${rest}`, solflare: `https://solflare.com/ul/v1/browse/${rest}` };
};

const AT_ONCE = 100;

/** The wallets that gave this key their seats. A key is never in the list of wallets, so asking for it makes the floor look at the chain sooner. */
export async function signedFor(key: string, live: Live, signal?: AbortSignal): Promise<string[]> {
  const holders = (await getHolders(key, signal, live.floor))?.holders ?? [], out: string[] = [];
  for (let i = 0; i < holders.length; i += AT_ONCE) {
    const some = holders.slice(i, i + AT_ONCE), nodes = await accounts(some.map((h) => b58decode(h.node)), signal);
    some.forEach((h, j) => { const d = nodes[j]?.data; if (d && b58encode(d.slice(40, 72)) === key) out.push(h.wallet); });
  }
  return out;
}
