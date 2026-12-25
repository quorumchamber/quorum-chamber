import type { Metadata } from 'next';
import { Which } from '@/components/Which';
import { preview } from '@/lib/preview';

const ABOUT = 'Write one line about yourself. An open AI made of 1,024 small experts reads it live, and shows you the one your line calls.';

export const metadata: Metadata = {
  title: 'Which seat are you? | Quorum',
  description: ABOUT,
  ...preview('Which seat are you?', ABOUT, '/og-which.jpg', 'Which seat are you? A ring of 1,024 dots, one for each expert of an open AI, with a line to the one that was called.'),
};

export default function Page() {
  return <Which />;
}
