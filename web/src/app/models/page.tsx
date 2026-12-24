import type { Metadata } from 'next';
import { ModelsPage } from '@/components/ModelsPage';
import { ROOMS } from '@/lib/openModels';
import { preview } from '@/lib/preview';

export const metadata: Metadata = {
  title: 'Open models | Quorum',
  description: `${ROOMS.length} big open models came out this year, and all ${ROOMS.length} are made of experts. Every one of them drawn to the same scale, a dot for each expert.`,
  ...preview(`${ROOMS.length} big open models this year. All made of experts.`, 'Kimi K3, DeepSeek V4, Qwen3.8, GLM-5.2: every one drawn to the same scale, a dot for each expert.', '/og-models.jpg?v=2', `${ROOMS.length} open models drawn side by side, a dot for each expert, with GLM-5.2 in color.`),
};

export default function Page() {
  return <ModelsPage />;
}
