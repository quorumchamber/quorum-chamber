import type { Metadata } from 'next';
import { Cheat } from '@/components/Cheat';
import { preview } from '@/lib/preview';

const ABOUT = 'Two computers work out the same piece of GLM-5.2 and one of them lies: you. A Solana program finds out by doing a single row over. Runs in your browser, nothing to install.';

export const metadata: Metadata = {
  title: 'Try to cheat a Solana program | Quorum',
  description: ABOUT,
  ...preview('Try to cheat a Solana program.', ABOUT, '/og-cheat.jpg', 'Try to cheat a Solana program. Two answers of 6,144 colored squares each, and the ones that were changed marked in red.'),
};

export default function Page() {
  return <Cheat />;
}
