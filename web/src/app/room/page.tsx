import type { Metadata } from 'next';
import { SharedRoom } from '@/components/SharedRoom';
import { preview } from '@/lib/preview';

const ABOUT = 'Open a room, send the link, and ask an open AI anything together. Each friend holds one of its 1,024 seats, and the words their browser worked on get their color. No wallet, nothing to install.';

export const metadata: Metadata = {
  title: 'Put your group chat inside an AI | Quorum',
  description: ABOUT,
  ...preview('Put your group chat inside an AI', ABOUT, '/og-room.jpg', 'Put your group chat inside an AI. An answer about who should drive, its words in the colors of Ana, Ben and Cy.'),
};

export default function Page() {
  return <SharedRoom />;
}
