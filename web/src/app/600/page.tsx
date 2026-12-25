import type { Metadata } from 'next';
import { SixHundred } from '@/components/SixHundred';
import { preview } from '@/lib/preview';

const ABOUT = 'GLM-5.2 asked 600 of its 19,200 experts for one word. Visitors’ browsers are answering all 600 again, one each. Take the next one: no wallet, nothing to install.';

export const metadata: Metadata = {
  title: 'One word, 600 experts | Quorum',
  description: ABOUT,
  ...preview('One word. 600 experts.', ABOUT, '/og-600.jpg', 'One word. 600 experts. A quorum is the minimum number of members, over a board of the 600 experts GLM-5.2 asked for it.'),
};

export default function Page() {
  return <SixHundred />;
}
