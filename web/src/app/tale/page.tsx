import type { Metadata } from 'next';
import { Tale } from '@/components/Tale';
import { preview } from '@/lib/preview';

const ABOUT = 'A tiny AI built like GLM-5.2, small enough to fit inside one Solana program file: 8 experts in each of 3 layers, two called on per word, every number whole. Your browser runs the file and it writes a fairy tale, one transaction a word.';

export const metadata: Metadata = {
  title: 'A storyteller in one Solana program | Quorum',
  description: ABOUT,
  ...preview('A storyteller in one Solana program.', ABOUT, '/og-tale.jpg', 'A fairy tale being written one word at a time, with the compute units of each transaction and the two experts each layer called on.'),
};

export default function Page() {
  return <Tale />;
}
