// GLM-5.2's shape as Quorum seats it: 78 layers, the first 3 dense, 256 routed experts in each of the other 75, 8 called
// per token. Seat `s` is expert `s % 256` of layer `3 + floor(s / 256)`.
export const GLM_5_2 = {
  name: 'GLM-5.2',
  layers: 78,
  dense: 3,
  experts: 256,
  topK: 8,
  hidden: 6144,
  seats: 75 * 256,
} as const;

/** What `devtools/weights-root.ts` writes and `pnpm mainnet list-model` reads. */
export type WeightsFile = {
  model: string;
  layers: number;
  dense: number;
  experts: number;
  topK: number;
  hidden: number;
  expertBytes: number;
  leaves: number;
  root: string;
  layout: { name: string; dtype: string; shape: number[]; bytes: number }[];
  files: number;
  createdAt: string;
};
