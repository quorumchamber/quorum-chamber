import launch from './launch.json';

export const brand = {
  name: 'Quorum',
  model: 'GLM-5.2',
  programId: 'GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK',
  site: process.env.NEXT_PUBLIC_SITE ?? 'https://quorumchamber.com',
  npm: 'quorumchamber',
  npmLive: true,
  /** The published package has `quorum join` (0.1.5). When false, the claim panel shows only to a link that names a machine. */
  joinLive: true,
  /** The published package serves the live demo's model (0.1.6). When false, a machine is offered it only by a link that says its node can. */
  nodeDemo: true,
  /** The published package opens on a seat when it is run bare, and has `quorum key` (0.1.7). When false, nothing on the site says `npx`. */
  npxLive: true as boolean,
  /** The published package has `quorum onchain` (0.1.13). When false, /onchain/ does not offer the terminal line. */
  onchainLive: false as boolean,
  npmUrl: 'https://www.npmjs.com/package/quorumchamber',
  x: 'https://x.com/quorumchamber' as string | null,
  github: 'https://github.com/quorumchamber/quorum-chamber' as string | null,
  explorer: 'https://explorer.solana.com/address/GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK',
  mint: launch.mint as string | null,
  ticker: launch.ticker as string | null,
};

export const launched = brand.mint !== null;
export const tradeUrl = (mint: string) => `https://jup.ag/swap/SOL-${mint}`;
export const tokenUrl = (mint: string) => `https://explorer.solana.com/address/${mint}`;
