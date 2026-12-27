import type { Metadata } from 'next';
import { SortPage } from '@/components/SortPage';
import { preview } from '@/lib/preview';

const ABOUT = 'Paste a list, name the kinds, and a live open model puts every line where it belongs. Copy the result into a spreadsheet, or use it there as a formula.';

export const metadata: Metadata = {
  title: 'Paste a list. It sorts itself. | Quorum',
  description: ABOUT,
  ...preview('Paste a list. It sorts itself.', ABOUT, '/og-sort.jpg', 'Paste a list. It sorts itself. Twenty-four replies to a post, sorted into questions, praise, complaints and spam.'),
};

export default function Page() {
  return <SortPage />;
}
