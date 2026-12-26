import type { Metadata } from 'next';
import { TablePage } from '@/components/TablePage';
import { preview } from '@/lib/preview';

const ABOUT = 'Paste a note, a message or a list in no order. Name the columns you want, and a live open model fills them in. Copy the table into a spreadsheet.';

export const metadata: Metadata = {
  title: 'Paste a mess. Get a table. | Quorum',
  description: ABOUT,
  ...preview('Paste a mess. Get a table.', ABOUT, '/og-table.jpg', 'Paste a mess. Get a table. A note about three invoices, marked in four colors, next to the table made of it.'),
};

export default function Page() {
  return <TablePage />;
}
