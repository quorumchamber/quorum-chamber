import type { Metadata } from 'next';
import { WordTrace } from '@/components/WordTrace';
import { preview } from '@/lib/preview';

const ABOUT = 'Press any word a live open AI said, see the 128 seats called for it, and watch their fingerprints fold down to the one number written on Solana.';

export const metadata: Metadata = {
  title: 'Follow a word down to Solana | Quorum',
  description: ABOUT,
  ...preview('Follow a word down to Solana.', ABOUT, '/og-word.jpg', 'Follow a word down to Solana. 1,024 seats of an open AI folding into one number.'),
};

export default function Page() {
  return <WordTrace />;
}
