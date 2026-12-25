import type { Metadata } from 'next';
import { Sit } from '@/components/Sit';
import { preview } from '@/lib/preview';

const ABOUT = 'An open AI is reading A Christmas Carol out loud. Take one of its 1,024 seats and your browser works on every word that calls it. No wallet, nothing to install.';

export const metadata: Metadata = {
  title: 'Sit inside an AI | Quorum',
  description: ABOUT,
  ...preview('Sit inside an AI', ABOUT, '/og-sit.jpg', 'Sit inside an AI. Lines of A Christmas Carol, with the words one browser worked on in color.'),
};

export default function Page() {
  return <Sit />;
}
