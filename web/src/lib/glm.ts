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
  floorGB: 10,
  vectorKB: 12,
  front: Math.round(75 * 256 * 0.05),
};

export const seatsForRam = (gb: number) => Math.floor((gb * 1000) / GLM.expertMB);
