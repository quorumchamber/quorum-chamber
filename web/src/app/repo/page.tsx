import type { Metadata } from 'next';
import { RepoPage } from '@/components/RepoPage';
import { preview } from '@/lib/preview';

const ABOUT = 'GLM-5.2 can keep 1,048,576 tokens in front of it at once. Name a project on GitHub or pick a folder, and see how much of that your code takes.';

export const metadata: Metadata = {
  title: 'Can GLM-5.2 read your whole repo? | Quorum',
  description: ABOUT,
  ...preview('Can GLM-5.2 read your whole repo?', ABOUT, '/og-repo.jpg', 'Can GLM-5.2 read your whole repo? A square of everything it can read at once, with the source code of DOOM filling less than half of it.'),
};

export default function Page() {
  return <RepoPage />;
}
