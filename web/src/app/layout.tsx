import type { Metadata, Viewport } from 'next';
import { Archivo, IBM_Plex_Mono } from 'next/font/google';
import { brand } from '@/lib/brand';
import './globals.css';

const sans = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-sans', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono', display: 'swap' });

const title = `${brand.name} | ${brand.model}, seated across its holders`;
const description = 'A 744B model split into 19,200 seats and held by the machines of its token holders. Ask from any laptop; holders keep the experts warm and are paid in USDC on Solana every time one is called.';

export const metadata: Metadata = {
  metadataBase: new URL(brand.site),
  title,
  description,
  openGraph: {
    type: 'website',
    siteName: brand.name,
    title: `${brand.name} | GLM-5.2 doesn't fit on your laptop. It fits on all of ours.`,
    description,
    images: [{ url: '/og.jpg', width: 2400, height: 1260, alt: 'GLM-5.2 doesn’t fit on your laptop. It fits on all of ours. Earth from orbit at first light, with trains of packets running between the lit cities where holders run its seats.' }],
  },
  twitter: { card: 'summary_large_image', title: `${brand.name} | It fits on all of ours.`, description, images: ['/og.jpg'] },
};

export const viewport: Viewport = { themeColor: '#05080e', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
