import type { Metadata } from 'next';
import { Fast } from '@/components/Fast';
import { preview } from '@/lib/preview';

const ABOUT = 'GLM-5.2 makes 600 calls to its experts for every word it writes. See how long your computer or phone needs for that many. Three seconds, nothing to download.';

export const metadata: Metadata = {
  title: 'Your chip against GLM-5.2 | Quorum',
  description: ABOUT,
  ...preview('Your chip against GLM-5.2.', ABOUT, '/og-fast.jpg', 'Your chip against GLM-5.2. A strip of 600 squares, one for each call the model makes to its experts for a word.'),
};

export default function Page() {
  return <Fast />;
}
