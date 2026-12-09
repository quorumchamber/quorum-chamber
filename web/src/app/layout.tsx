import type { Metadata, Viewport } from 'next';
import { Fragment_Mono, Libre_Caslon_Display, Schibsted_Grotesk } from 'next/font/google';
import { brand } from '@/lib/brand';
import './globals.css';

const display = Libre_Caslon_Display({ subsets: ['latin'], weight: '400', variable: '--font-display', display: 'swap' });
const sans = Schibsted_Grotesk({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = Fragment_Mono({ subsets: ['latin'], weight: '400', variable: '--font-mono', display: 'swap' });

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
    images: [{ url: '/og.jpg', width: 1200, height: 630, alt: 'A row of open laptops on a walnut desk in front of oxblood parliament seats, every screen lit.' }],
  },
  twitter: { card: 'summary_large_image', title: `${brand.name} | It fits on all of ours.`, description, images: ['/og.jpg'] },
};

export const viewport: Viewport = { themeColor: '#14100c', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
