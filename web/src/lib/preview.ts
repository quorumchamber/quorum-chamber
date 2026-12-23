import type { Metadata } from 'next';
import { brand } from './brand';

/** What a link to a page looks like when somebody pastes it into a chat or a post. Pictures come from devtools/og.mjs. */
export function preview(title: string, description: string, image: string, alt: string): Pick<Metadata, 'openGraph' | 'twitter'> {
  return {
    openGraph: { type: 'website', siteName: brand.name, title, description, images: [{ url: image, width: 2400, height: 1260, alt }] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}

export const HOME_CARD = ['/og.jpg?v=2', 'Big AI doesn’t fit on your laptop. It fits on all of ours. Earth from orbit at first light, with trains of packets running between the lit cities where holders run its seats.'] as const;
