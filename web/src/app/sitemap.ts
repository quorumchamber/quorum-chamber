import type { MetadataRoute } from 'next';
import { brand } from '@/lib/brand';
import { MEMORY, modelsPath } from '@/lib/fits';

export const dynamic = 'force-static';

/** Every page a visitor can open. A new page goes here too: node/test/web-pages.test.ts looks. */
const PAGES = ['', 'fast/', 'race/', 'system-prompt/', 'table/', 'sort/', 'typos/', '600/', 'run-glm-5-4/', 'run-glm-5-2/', 'run-ling-3-3-flash/', 'live/', 'page/', 'seat/', 'sit/', 'room/', 'which/', 'predictable/', 'together/', 'agents/', 'word/', 'again/', 'models/', 'atlas/', 'docs/', 'poem/', 'shipped/', 'record/'];

export default function sitemap(): MetadataRoute.Sitemap {
  return [...PAGES.map((p) => `/${p}`), ...MEMORY.map(modelsPath)].map((p) => ({ url: `${brand.site}${p}` }));
}
