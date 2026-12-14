export const brand = {
  name: 'Quorum',
  model: 'GLM-5.2',
  programId: 'FGwCo432WnRWuxaGVf5bWRb7MzkUcAhVpPyXEMeLB87K',
  site: process.env.NEXT_PUBLIC_SITE ?? 'https://quorumchamber.com',
  npm: 'quorumchamber',
  npmLive: true,
  npmUrl: 'https://www.npmjs.com/package/quorumchamber',
  x: 'https://x.com/quorumchamber' as string | null,
  explorer: 'https://explorer.solana.com/address/FGwCo432WnRWuxaGVf5bWRb7MzkUcAhVpPyXEMeLB87K',
  mint: null as string | null,
  ticker: null as string | null,
};

export const launched = brand.mint !== null;
export const tradeUrl = (mint: string) => `https://jup.ag/swap/SOL-${mint}`;
export const tokenUrl = (mint: string) => `https://explorer.solana.com/address/${mint}`;
