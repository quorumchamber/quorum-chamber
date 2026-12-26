import type { Metadata } from 'next';
import { SystemPrompt } from '@/components/SystemPrompt';
import { preview } from '@/lib/preview';

const ABOUT = 'Paste your system prompt. A live open model answers 40 questions with it and you see which ones it cost you, next to the same questions with one plain line.';

export const metadata: Metadata = {
  title: 'Does your system prompt make the AI dumber? | Quorum',
  description: ABOUT,
  ...preview('Does your system prompt make the AI dumber?', ABOUT, '/og-prompt.jpg', 'Does your system prompt make the AI dumber? A board of 40 questions, answered with a prompt and without.'),
};

export default function Page() {
  return <SystemPrompt />;
}
