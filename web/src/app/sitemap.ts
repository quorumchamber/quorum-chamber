import type { MetadataRoute } from 'next';
import { brand } from '@/lib/brand';
import { MEMORY, modelsPath } from '@/lib/fits';
import { PAGES } from '@/lib/pages';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return [...PAGES.map((p) => `/${p}`), ...MEMORY.map(modelsPath)].map((p) => ({ url: `${brand.site}${p}` }));
}
