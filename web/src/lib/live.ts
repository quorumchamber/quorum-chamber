// The models that answer on a floor of ours: where each one is, and what its seats ask of a browser.
import { DEMO_MODEL, FLASH_MODEL, GLM_MODEL } from './chain.ts';
import { API, FLOOR } from './floor.ts';
import { TOKENS_A_DAY } from './seatKey.ts';

export type Live = {
  id: number;
  /** What the claim screen calls it. */
  label: string;
  seats: number;
  perRing: number;
  floor: string;
  /** Where an app finds it, in OpenAI's format. */
  api: string;
  /** The page of this site where people ask it. */
  page?: string;
  /** Read once for each seat, in megabytes. About `kept` of it stays in the browser. */
  readMB: number;
  kept: string;
  /** The most seats a tab holds, on a computer and on a phone. */
  tab: number;
  phone: number;
  /** Tokens dealt out over all the seats in a day, for holders' own apps. */
  aDay: number;
  /** The most we pay in a day, all holders together. */
  daily: string;
  /** It reads a book between questions, so there are calls even when nobody asks. */
  reads: boolean;
  /** The first npm version whose node serves it. */
  since: string;
};

/** Set when GLM-4.7-Flash is listed on Solana and its machine is up. Without it nothing on the site mentions the model. */
const flashFloor = (process.env.NEXT_PUBLIC_FLASH_FLOOR_URL ?? '').replace(/\/$/, '');

const demo: Live = {
  id: DEMO_MODEL, label: flashFloor ? 'OLMoE 7B' : 'Live chamber model', seats: 1024, perRing: 64, floor: FLOOR, api: API, page: '/live/',
  readMB: 12.6, kept: 'half', tab: 64, phone: 32, aDay: TOKENS_A_DAY, daily: '$1', reads: true, since: '0.1.6',
};

const flash: Live = {
  id: FLASH_MODEL, label: 'GLM-4.7-Flash', seats: 2944, perRing: 64, floor: flashFloor, api: process.env.NEXT_PUBLIC_FLASH_API_URL ?? `${flashFloor}/v1`,
  readMB: 18.9, kept: 'a quarter', tab: 64, phone: 16, aDay: Number(process.env.NEXT_PUBLIC_FLASH_TOKENS_A_DAY ?? 0), daily: '50 cents', reads: false, since: '0.1.7',
};

export const LIVE: readonly Live[] = flashFloor ? [flash, demo] : [demo];
export const liveOf = (model: number): Live | undefined => LIVE.find((m) => m.id === model);

/** Open to claim on Solana with no floor calling them yet. A machine of the holder's own keeps them, started with `quorum join --model <id>`. */
export type Ahead = { id: number; label: string; seats: number; perRing: number; readMB: number; keptMB: number; maker: string };
export const AHEAD: readonly Ahead[] = [
  { id: GLM_MODEL, label: 'GLM-5.2', seats: 19200, perRing: 256, readMB: 75, keptMB: 20, maker: 'Z.ai' },
  ...(flashFloor ? [] : [{ id: FLASH_MODEL, label: 'GLM-4.7-Flash', seats: 2944, perRing: 64, readMB: 18.9, keptMB: 5, maker: 'Z.ai' }]),
];
export const aheadOf = (model: number): Ahead | undefined => AHEAD.find((m) => m.id === model);
