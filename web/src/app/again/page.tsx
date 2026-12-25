import type { Metadata } from 'next';
import { Again } from '@/components/Again';
import { preview } from '@/lib/preview';

const ABOUT = 'Every answer our live open model gives can be a link. Open it, and the model writes the same answer again, word for word.';

export const metadata: Metadata = {
  title: 'Run an AI answer a second time | Quorum',
  description: ABOUT,
  ...preview('Run an AI answer a second time.', ABOUT, '/og-again.jpg', 'Run an AI answer a second time. An answer half written over grey bars, each word green as it comes out the same.'),
};

export default function Page() {
  return <Again />;
}
