import type { Metadata } from 'next';
import { Race } from '@/components/Race';
import { preview } from '@/lib/preview';

const ABOUT = 'On December 25 Quorum’s live chamber took 22.5 seconds to read a page and start answering. Press the button and today’s runs next to that recording, on the same page, with the same answer.';

export const metadata: Metadata = {
  title: 'Race the old us | Quorum',
  description: ABOUT,
  ...preview('Race the old us.', ABOUT, '/og-race.jpg', 'Race the old us. Two clocks: 22.5 seconds on December 25, 4.8 seconds on December 26.'),
};

export default function Page() {
  return <Race />;
}
