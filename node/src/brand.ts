// The names and addresses every other file reads, so a rename touches one place.
export const NAME = 'Quorum';
export const CLI = 'quorum';
export const VERSION = '0.1.2';
export const PROGRAM_ID = process.env.QUORUM_PROGRAM_ID ?? 'GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK';
export const HOME_DIR = process.env.QUORUM_HOME ?? `${process.env.HOME ?? '.'}/.quorum`;
/** Circle's USDC on Solana mainnet. `pnpm mainnet` checks it on chain (exists, SPL, 6 decimals) before using it. */
export const USDC_MAINNET = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
