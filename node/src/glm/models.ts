// The published models a machine here can hold, by the name GLM takes: where the files are, their shape, and what their seats must add up to.
import { listOf } from '../seat/open.ts';
import { FLASH, GLM52, GLM54, LING, type Speech } from './chat.ts';
import { FLASH_REPO, GLM54_REPO, GLM_REPO, LING_REPO } from './checkpoint.ts';
import { FLASH_FLOOR, GLM54_FLOOR, LING_FLOOR, type FloorShape } from './floor.ts';
import { FLASH_ROOT, GLM_ROOT } from './machine.ts';

export type Published = {
  repo: string;
  /** Left out, GLM-5.2's. */
  shape?: FloorShape;
  /** Its layers have an index, so its conversations can be longer than what a word looks at. */
  far?: true;
  /** Its list of fingerprints, once somebody packed all of it, and the root they make. */
  list?: string; root?: string;
  speech: Speech;
};
// Made when it is asked for: machine.ts and share.ts read each other, so nothing of theirs may be needed while they load.
const models = (): Record<string, Published> => ({
  '5.2': { repo: GLM_REPO, list: listOf('glm-5.2'), root: GLM_ROOT, speech: GLM52, far: true },
  '5.4': { repo: GLM54_REPO, shape: GLM54_FLOOR, speech: GLM54, far: true },
  '4.7-Flash': { repo: FLASH_REPO, shape: FLASH_FLOOR, list: listOf('glm-4.7-flash'), root: FLASH_ROOT, speech: FLASH },
  'Ling-3.0-tiny': { repo: LING_REPO, shape: LING_FLOOR, speech: LING },
});

export function published(which: string): Published {
  const all = models(), model = Object.hasOwn(all, which) ? all[which] : undefined;
  if (!model) throw new Error(`GLM is ${Object.keys(all).join(' or ')}, not ${which}`);
  return model;
}
