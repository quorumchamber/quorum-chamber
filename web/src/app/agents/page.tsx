import type { Metadata } from 'next';
import { Agents } from '@/components/Agents';
import { preview } from '@/lib/preview';

const ABOUT = 'One address puts Quorum’s live open model in Claude, Codex or any agent that speaks MCP. No account, no key.';

export const metadata: Metadata = {
  title: 'Ask your AI which seat you are | Quorum',
  description: ABOUT,
  ...preview('Ask your AI which seat you are.', ABOUT, '/og-agents.jpg', 'Ask your AI which seat you are. A ring of 1,024 dots, one for each expert of an open AI, with a line to seat 843.'),
};

export default function Page() {
  return <Agents />;
}
