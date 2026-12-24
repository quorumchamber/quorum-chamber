import { GLM, seatsForRam } from './glm.ts';

/** GLM-5.2 packed to 4 bits: its 19,200 experts at 20,094,976 bytes each, and the part all of them share. */
export const WHOLE_GB = (GLM.seats * 20_094_976) / 1e9 + GLM.floorGB;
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
