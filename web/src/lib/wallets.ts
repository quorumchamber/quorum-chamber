// Finds the wallets in this browser through the Wallet Standard, the handshake Phantom, Solflare, Backpack and the rest
// all speak: they announce themselves, and one is asked to connect and to send a transaction given as bytes.

const MAINNET = 'solana:mainnet';

type Account = { address: string; publicKey: Uint8Array };
type Sign = { signTransaction: (i: { account: Account; transaction: Uint8Array; chain: string }) => Promise<{ signedTransaction: Uint8Array }[]> };
type Send = { signAndSendTransaction: (i: { account: Account; transaction: Uint8Array; chain: string; options?: { preflightCommitment?: string } }) => Promise<{ signature: Uint8Array }[]> };
export type Wallet = {
  name: string;
  icon: string;
  chains: readonly string[];
  features: Record<string, unknown> & { 'standard:connect': { connect: () => Promise<{ accounts: readonly Account[] }> }; 'solana:signAndSendTransaction': Send };
};
export type Connected = { wallet: Wallet; account: Account };

const usable = (w: Wallet) => w?.chains?.includes(MAINNET) && !!w.features?.['standard:connect'] && !!w.features?.['solana:signAndSendTransaction'];

/** Calls back with every usable wallet now and each time another one announces itself. */
export function watchWallets(seen: (wallets: Wallet[]) => void): () => void {
  const found = new Map<string, Wallet>();
  const api = {
    register: (...ws: Wallet[]) => {
      for (const w of ws) if (usable(w)) found.set(w.name, w);
      seen([...found.values()]);
      return () => {};
    },
  };
  const hello = (e: Event) => (e as CustomEvent<(a: typeof api) => void>).detail(api);
  window.addEventListener('wallet-standard:register-wallet', hello);
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }));
  return () => window.removeEventListener('wallet-standard:register-wallet', hello);
}

export async function connect(wallet: Wallet): Promise<Connected> {
  const { accounts } = await wallet.features['standard:connect'].connect();
  if (!accounts[0]) throw new Error('the wallet shared no account');
  return { wallet, account: accounts[0] };
}

export async function signAndSend({ wallet, account }: Connected, transaction: Uint8Array): Promise<Uint8Array> {
  const [out] = await wallet.features['solana:signAndSendTransaction'].signAndSendTransaction({ account, transaction, chain: MAINNET, options: { preflightCommitment: 'confirmed' } });
  return out.signature;
}

export const canSign = (w: Wallet) => !!w.features['solana:signTransaction'];

/** Signed and handed back instead of sent, for a transaction somebody else sends. */
export async function signOnly({ wallet, account }: Connected, transaction: Uint8Array): Promise<Uint8Array> {
  const [out] = await (wallet.features['solana:signTransaction'] as Sign).signTransaction({ account, transaction, chain: MAINNET });
  return out.signedTransaction;
}
