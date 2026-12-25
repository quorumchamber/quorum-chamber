import { CALLS_A_WORD, GLM, seatsForRam } from './glm.ts';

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
/** Its experts alone, at the rounded size that seats are counted with. */
export const EXPERTS_GB = (GLM.seats * GLM.expertMB) / 1000;
/** The same model the way its authors published it. */
export const PUBLISHED_TB = 1.5;
/** What the experts of one word take: 600 of them. */
export const WORD_GB = (GLM.sparse * GLM.topK * GLM.expertMB) / 1000;

export const MEMORY = [8, 16, 24, 32, 48, 64, 96, 128, 256, 512] as const;

/** What a computer with this much memory could keep of GLM-5.2 if all of it were free, and how many like it would hold everything. */
export function fits(gb: number) {
  const alone = gb >= WHOLE_GB, seats = alone ? GLM.seats : Math.min(GLM.seats, seatsForRam(gb));
  return { alone, seats, share: seats / GLM.seats, computers: Math.ceil(WHOLE_GB / gb) };
}

export const percent = (x: number) => (x < 0.1 ? `${(x * 100).toFixed(1)}%` : `${Math.round(x * 100)}%`);

/** The page that answers for one amount of memory, or the one that asks. */
export const modelsPath = (gb: number | null) => (gb ? `/models/${gb}gb/` : '/models/');
