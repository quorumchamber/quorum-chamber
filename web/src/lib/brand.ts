import launch from './launch.json';

export const brand = {
  name: 'Quorum',
  model: 'GLM-5.2',
  programId: 'GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK',
  site: process.env.NEXT_PUBLIC_SITE ?? 'https://quorumchamber.com',
  npm: 'quorumchamber',
  npmLive: true,
  /** True once the published package has `quorum join`. Until then the claim panel shows only to a link that names a machine. */
  joinLive: false,
  npmUrl: 'https://www.npmjs.com/package/quorumchamber',
  x: 'https://x.com/quorumchamber' as string | null,
  explorer: 'https://explorer.solana.com/address/GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK',
  mint: launch.mint as string | null,
  ticker: launch.ticker as string | null,
};

export const launched = brand.mint !== null;
export const tradeUrl = (mint: string) => `https://jup.ag/swap/SOL-${mint}`;
export const tokenUrl = (mint: string) => `https://explorer.solana.com/address/${mint}`;
