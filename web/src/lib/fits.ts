import { CALLS_A_WORD, GLM } from './glm.ts';

/** The two models with a page that asks whether your computer can run them. Every part of GLM-5.4 has GLM-5.2's size, so the sums below hold for both. */
export const RUN = {
  '5.2': { name: 'GLM-5.2', calls: CALLS_A_WORD[0].calls, path: '/run-glm-5-2/', picture: '/og-run.jpg', came: 'run' },
  '5.4': { name: 'GLM-5.4', calls: CALLS_A_WORD[1].calls, path: '/run-glm-5-4/', picture: '/og-runnew.jpg', came: 'runnew' },
} as const;
export type RunModel = (typeof RUN)[keyof typeof RUN];

/** One expert packed to 4 bits. */
export const EXPERT_BYTES = 20_094_976;
/** One call on the wire: a scale and 6,144 numbers of two bytes to the expert, and as much back (node/src/glm/runtime.ts). */
export const ASKED_BYTES = 2 * (4 + GLM.hidden * 2);
/** GLM-5.2 packed to 4 bits: its 19,200 experts, and the part all of them share. */
export const WHOLE_GB = (GLM.seats * EXPERT_BYTES) / 1e9 + GLM.floorGB;
/** Its experts alone. */
export const EXPERTS_GB = (GLM.seats * EXPERT_BYTES) / 1e9;
/** The same model the way its authors published it. */
export const PUBLISHED_TB = 1.5;
/** What the experts of one word take: 600 of them. */
export const WORD_GB = (GLM.sparse * GLM.topK * GLM.expertMB) / 1000;

/** Memory is sold in gigabytes of 2^30 bytes, and a model's size is told in those of 10^9: 16 GB of memory is room for 17.2 GB of a model. */
export const roomIn = (gb: number) => (gb * 2 ** 30) / 1e9;

export const MEMORY = [8, 16, 24, 32, 48, 64, 96, 128, 256, 512] as const;

/** A model that a group of computers can be added up for: `rows` layers with `per` experts each, packed to 4 bits. */
export type Big = { name: string; rows: number; per: number; topK: number; seats: number; expertBytes: number; floorGB: number; wholeGB: number; path: string };
export const GLM_52: Big = { name: GLM.name, rows: GLM.sparse, per: GLM.experts, topK: GLM.topK, seats: GLM.seats, expertBytes: EXPERT_BYTES, floorGB: GLM.floorGB, wholeGB: WHOLE_GB, path: '/together/' };

/** Ling-3.3-flash, from the config its makers published on 2026-12-24 (inclusionAI/Ling-3.3-flash, dc830a5): 72 layers, all but the
 *  first 4 with 512 experts of 1,280 by 4,096. We haven't packed the whole of it, only single experts in a tab (lib/ling.ts). An expert's size is what pack4.ts makes of those
 *  shapes, and the shared part is given as many bytes a parameter as GLM-5.2's took. */
export const LING_EXPERT_BYTES = 8_382_464, LING_PARAMS = 564_465_283_888;
const LING_SEATS = 68 * 512, LING_FLOOR_GB = 11;
export const LING: Big = { name: 'Ling-3.3-flash', rows: 68, per: 512, topK: 8, seats: LING_SEATS, expertBytes: LING_EXPERT_BYTES, floorGB: LING_FLOOR_GB, wholeGB: (LING_SEATS * LING_EXPERT_BYTES) / 1e9 + LING_FLOOR_GB, path: '/run-ling-3-3-flash/' };

/** What a computer with this much memory could keep of a model if all of it were free, and how many like it would hold everything. */
export function fits(gb: number, m: Big = GLM_52) {
  const room = roomIn(gb), alone = room >= m.wholeGB, seats = alone ? m.seats : Math.min(m.seats, Math.floor((room * 1e9) / m.expertBytes));
  return { alone, seats, share: seats / m.seats, computers: Math.ceil(m.wholeGB / room) };
}

export const percent = (x: number) => (x < 0.1 ? `${(x * 100).toFixed(1)}%` : `${Math.round(x * 100)}%`);

/** The page that answers for one amount of memory, or the one that asks. */
export const modelsPath = (gb: number | null) => (gb ? `/models/${gb}gb/` : '/models/');
