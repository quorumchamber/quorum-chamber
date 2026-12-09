import type { NextConfig } from 'next';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const config: NextConfig = {
  output: 'export',
  // The film stage (src/app/press/page.press.tsx) is a route only on a local QUORUM_PRESS=1 dev server, never in a build.
  pageExtensions: process.env.QUORUM_PRESS === '1' ? ['press.tsx', 'tsx', 'ts'] : ['tsx', 'ts'],
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  poweredByHeader: false,
  devIndicators: false,
  agentRules: false,
  images: { unoptimized: true },
  trailingSlash: true,
  turbopack: { root: dirname(fileURLToPath(import.meta.url)) },
};

export default config;
