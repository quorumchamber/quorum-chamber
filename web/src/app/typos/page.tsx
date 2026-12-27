import type { Metadata } from 'next';
import { TyposPage } from '@/components/TyposPage';
import { preview } from '@/lib/preview';

const ABOUT = 'Write or paste a text and a live open model marks the words that are misspelled. It has no way to change the others: no new sentences, no new tone.';

export const metadata: Metadata = {
  title: 'Fix my typos. Don’t rewrite me. | Quorum',
  description: ABOUT,
  ...preview('Fix my typos. Don’t rewrite me.', ABOUT, '/og-typos.jpg', 'Fix my typos. Don’t rewrite me. A letter with six words struck out in red and the right ones written above.'),
};

export default function Page() {
  return <TyposPage />;
}
