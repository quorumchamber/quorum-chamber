import type { NextConfig } from 'next';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const config: NextConfig = {
  output: 'export',
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  poweredByHeader: false,
  devIndicators: false,
  images: { unoptimized: true },
  trailingSlash: true,
  turbopack: { root: dirname(fileURLToPath(import.meta.url)) },
};

export default config;
