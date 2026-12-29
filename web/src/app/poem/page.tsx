import type { Metadata } from 'next';
import { ABOUT, PoemPage } from '@/components/PoemPage';
import { preview } from '@/lib/preview';

export const metadata: Metadata = {
  title: 'GLM-5.2 reads a poem | Quorum',
  description: `GLM-5.2 read two lines of an 1823 poem and guessed each next word. ${ABOUT}`,
  ...preview('GLM-5.2 reads a poem.', ABOUT, '/og-poem.jpg', 'Two lines of the poem, each word colored if GLM-5.2 saw it coming.'),
};

export default function Page() {
  return <PoemPage />;
}
