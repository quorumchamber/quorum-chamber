import type { Metadata } from 'next';
import { Cent } from '@/components/Cent';
import { preview } from '@/lib/preview';

const ABOUT = 'Ask an open AI and pay a cent of USDC on Solana when the answer is ready. In the same transaction, 90% of it goes to the holders whose computers checked the work.';

export const metadata: Metadata = {
  title: 'Pay a cent, see who earned it | Quorum',
  description: ABOUT,
  ...preview('Pay a cent. See who earned it.', ABOUT, '/og-cent.jpg', 'Pay a cent. See who earned it. An answer, the seats that worked on it, and the wallets its cent went to.'),
};

export default function Page() {
  return <Cent />;
}
