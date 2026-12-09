import type { Metadata, Viewport } from 'next';
import { Hubot_Sans, JetBrains_Mono, Mona_Sans } from 'next/font/google';
import { Motion } from '@/components/Motion';
import { brand } from '@/lib/brand';
import './globals.css';

const display = Hubot_Sans({ subsets: ['latin'], axes: ['wdth'], variable: '--font-display', display: 'swap' });
const sans = Mona_Sans({ subsets: ['latin'], axes: ['wdth'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

const FX = "(function(){var d=document.documentElement;if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;d.classList.add('fx');setTimeout(function(){if(!d.classList.contains('fx-on'))d.classList.remove('fx')},3500)})()";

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
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: FX }} />
      </head>
      <body>
        {children}
        <Motion />
      </body>
    </html>
  );
}
