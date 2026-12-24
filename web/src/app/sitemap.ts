import type { MetadataRoute } from 'next';
import { brand } from '@/lib/brand';

export const dynamic = 'force-static';

/** Every page a visitor can open. A new page goes here too: node/test/web-pages.test.ts looks. */
const PAGES = ['', 'run-glm-5-4/', 'run-glm-5-2/', 'live/', 'seat/', 'models/', 'atlas/', 'docs/', 'poem/', 'shipped/'];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((p) => ({ url: `${brand.site}/${p}` }));
}
