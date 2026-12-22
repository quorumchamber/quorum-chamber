export const GLM = {
  name: 'GLM-5.2',
  params: '744B',
  layers: 78,
  dense: 3,
  sparse: 75,
  experts: 256,
  topK: 8,
  hidden: 6144,
  inter: 2048,
  seats: 75 * 256,
  expertParams: 3 * 6144 * 2048,
  expertMB: 20,
  totalGB: 385,
  /** The shared part with its 4-bit packing done twice, as measured in docs/glm/floor.json. */
  floorGB: 18.5,
  /** What that part takes a token on a MacBook Pro M4 with four cores (docs/COLIBRI.md §6). */
  floorSecs: 0.44,
  vectorKB: 12,
  front: Math.round(75 * 256 * 0.05),
};

/** Seconds a token when each of the 75 layers waits for one round trip to its seats. */
export const secsPerToken = (roundTripMs: number) => (GLM.sparse * roundTripMs) / 1000 + GLM.floorSecs;

export const seatsForRam = (gb: number) => Math.floor((gb * 1000) / GLM.expertMB);
