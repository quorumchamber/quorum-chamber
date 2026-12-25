import type { Metadata } from 'next';
import { Predictable } from '@/components/Predictable';
import { preview } from '@/lib/preview';

const ABOUT = 'Write a sentence. An open AI reads it one word at a time and says what it expects next, before it looks.';

export const metadata: Metadata = {
  title: 'How predictable are you? | Quorum',
  description: ABOUT,
  ...preview('How predictable are you?', ABOUT, '/og-predictable.jpg', 'A sentence about a dog and an accordion. Words an open AI saw coming are in color, and over the others is what it expected instead.'),
};

export default function Page() {
  return <Predictable />;
}
