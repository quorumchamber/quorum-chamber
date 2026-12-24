import type { Metadata } from 'next';
import { ModelsPage } from '@/components/ModelsPage';
import { MEMORY, percent } from '@/lib/fits';
import { ROOMS, roomFits } from '@/lib/openModels';
import { preview } from '@/lib/preview';

type Props = { params: Promise<{ memory: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => MEMORY.map((gb) => ({ memory: `${gb}gb` }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const gb = parseInt((await params).memory, 10), whole = ROOMS.filter((r) => roomFits(r, gb).alone).map((r) => r.name);
  const f = roomFits(ROOMS.find((r) => r.id === 'zai-org/GLM-5.2')!, gb), glm = f.alone ? 'All of GLM-5.2' : `${percent(f.share)} of GLM-5.2`;
  const fit = whole.length ? `${whole.length > 3 ? `${whole.length} of them fit` : `${whole.join(' and ')} fit${whole.length > 1 ? '' : 's'}`} whole, and a piece of each of the others fits too` : 'None fits whole, but a piece of every one does';
  const description = `Which big open AI models run on a computer with ${gb} GB of memory? ${fit}. ${glm}, for one. All ${ROOMS.length} big open models of 2026 side by side, packed to 4 bits.`;
  return {
    title: `What fits on ${gb} GB? ${ROOMS.length} big open AI models | Quorum`,
    description,
    ...preview(`${gb} GB holds ${glm.replace('All', 'all')}.`, description, `/og-models-${gb}.jpg`, `${ROOMS.length} open models drawn side by side, with the part that fits on ${gb} GB of memory in color.`),
  };
}

export default async function Page({ params }: Props) {
  return <ModelsPage start={parseInt((await params).memory, 10)} />;
}
