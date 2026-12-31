// The names and addresses every other file reads, so a rename touches one place.
import { homedir } from 'node:os';
import { join } from 'node:path';

export const NAME = 'Quorum';
export const CLI = 'quorum';
/** What to type to run it again: npx leaves no command of ours behind. */
export const TYPED = process.env.npm_command === 'exec' ? 'npx quorumchamber' : CLI;
export const VERSION = '0.1.10';
export const PROGRAM_ID = process.env.QUORUM_PROGRAM_ID ?? 'GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK';
/** The person's own folder, asked of the system: Windows sets no HOME, and a key kept wherever the command was typed is lost. */
export const HOME_DIR = process.env.QUORUM_HOME ?? join(homedir(), '.quorum');
/** Circle's USDC on Solana mainnet. `pnpm mainnet` checks it on chain (exists, SPL, 6 decimals) before using it. */
export const USDC_MAINNET = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
