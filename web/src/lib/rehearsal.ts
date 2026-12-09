import data from '@/data/rehearsal.json';

export type RehearsalNode = {
  label: string; role: string; address: string; holdings: string; holdPct: number; seats: number[]; front: number;
  calls: string; served: number; redeemed: string; wallet: string; dropped: string | null;
};

export const R = data as unknown as {
  generatedAt: string; cluster: string; programId: string; note: string; latencyMs: number;
  model: { name: string; seats: number; layers: number; dense: number; experts: number; topK: number; hidden: number; expertBytes: number; weightsRoot: string };
  params: Record<string, string>;
  front: number[]; heat: number[]; audit: number[];
  user: { holdings: string; holdPct: number; rateBp: number };
  nodes: RehearsalNode[];
  runs: { prompt: string; local: string; swarm: string; fingerprintLocal: string; fingerprintSwarm: string; identical: boolean; rewinds: number; steps: { ms: number; routes: number[][] }[] }[];
  events: { kind: string; replica?: string; layer?: number; seats?: number[]; ms?: number; seat?: number; how?: string; from?: number; to?: number; holdings?: string; cumulative?: string; at: number; run: number }[];
  redeems: { label: string; ok: boolean; paid: string; error?: string; signature?: string; note?: string }[];
  tab: { deposit: string; paid: string; left: string; conserved: boolean };
  sampleTally: { node: string; nodeAddress: string; tab: string; sessionKey: string; cumulative: string; usageHash: string; message: string; signature: string; redeemSignature: string | null };
  rpcCalls: number;
};

export const usdc = (micro: string | number | bigint, digits = 6) => (Number(micro) / 1e6).toFixed(digits);
export const short = (s: string, n = 6) => `${s.slice(0, n)}…${s.slice(-4)}`;
