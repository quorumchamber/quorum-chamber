import type { Metadata } from 'next';
import { Together } from '@/components/Together';
import { preview } from '@/lib/preview';

const ABOUT = 'GLM-5.2 takes 404 GB of memory. Add your friends’ computers and see how much of it your group chat could hold.';

export const metadata: Metadata = {
  title: 'How much AI is in your group chat? | Quorum',
  description: ABOUT,
  ...preview('How much AI is in your group chat?', ABOUT, '/og-together.jpg', 'How much AI is in your group chat? A wheel of 19,200 dots, one for each expert of GLM-5.2, with a colored slice for every computer in the group.'),
};

export default function Page() {
  return <Together />;
}
