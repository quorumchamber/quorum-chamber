import type { Metadata } from 'next';
import { PoemPage } from '@/components/PoemPage';
import run from '@/data/poem.json';
import { held } from '@/lib/crew';
import { preview } from '@/lib/preview';
import { part, warm, WARM_SIZES } from '@/lib/warm';

type Props = { params: Promise<{ memory: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => WARM_SIZES.map((gb) => ({ memory: `${gb}gb` }));

/** What GLM-5.2 would already have in memory for the next word, on a computer with this much. */
function readyAt(gb: number) {
  const picks = Uint8Array.from(Buffer.from(run.picks, 'base64')), second = run.words.findIndex((w) => w.word === '\n') + 1, { seats, share } = held([{ gb, name: '' }]);
  return { held: Math.round(share * 100), ready: part(warm(picks, seats), second) };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const gb = parseInt((await params).memory, 10), { held: h, ready } = readyAt(gb);
  const description = `A computer with ${gb} GB holds ${h}% of GLM-5.2, the open giant, and still has ${ready}% of what each word needs already in memory. Counted on the calls GLM-5.2 made reading two lines of an 1823 poem.`;
  return {
    title: `${gb} GB holds ${h}% of GLM-5.2 and ${ready}% of the next word | Quorum`,
    description,
    ...preview(`${gb} GB has ${ready}% of the next word ready.`, description, `/og-poem-${gb}.jpg`, `Each word of the poem with a bar for how many of its experts a ${gb} GB computer would already hold.`),
  };
}

export default async function Page({ params }: Props) {
  return <PoemPage start={parseInt((await params).memory, 10)} />;
}
