import type { Metadata } from 'next';
import { GrabPage } from '@/components/GrabPage';
import { preview } from '@/lib/preview';

const ABOUT = 'Drag one button to your bookmarks bar. Press it on any web page, and an open model held by six machines reads the page and answers your questions about it. Nothing to install.';

export const metadata: Metadata = {
  title: 'Ask the page you’re on | Quorum',
  description: ABOUT,
  ...preview('Ask the page you’re on.', ABOUT, '/og-page.jpg', 'Ask the page you’re on. A bookmarks bar with a button called Ask this page.'),
};

export default function Page() {
  return <GrabPage />;
}
