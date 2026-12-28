import type { Metadata } from 'next';
import { Sit } from '@/components/Sit';
import { READS } from '@/lib/book';
import { preview } from '@/lib/preview';

const ABOUT = `An open AI is reading ${READS.title} out loud. Take one of its 1,024 seats and your browser works on every word that calls it. No wallet, nothing to install.`;

export const metadata: Metadata = {
  title: 'Sit inside an AI | Quorum',
  description: ABOUT,
  ...preview('Sit inside an AI', ABOUT, '/og-sit.jpg', `Sit inside an AI. Lines of ${READS.title}, with the words that called one seat in color.`),
};

export default function Page() {
  return <Sit />;
}
