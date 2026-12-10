import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Mona_Sans, Newsreader, Zalando_Sans_Expanded } from 'next/font/google';
import { Motion } from '@/components/Motion';
import { brand } from '@/lib/brand';
import './globals.css';

const display = Newsreader({ subsets: ['latin'], axes: ['opsz'], variable: '--font-display', display: 'swap' });
const sans = Mona_Sans({ subsets: ['latin'], axes: ['wdth'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });
const wordmark = Zalando_Sans_Expanded({ subsets: ['latin'], weight: '600', variable: '--font-brand', display: 'swap' });

const FX = "(function(){var d=document.documentElement;if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;d.classList.add('fx');setTimeout(function(){if(!d.classList.contains('fx-on'))d.classList.remove('fx')},3500)})()";

const title = `${brand.name} | Big AI, run by its holders`;
const description = 'Quorum splits GLM-5.2, a 744B open AI model, across the computers of its token holders. Ask from any laptop; every time a holder’s machine helps answer, that holder is paid in USDC on Solana.';

export const metadata: Metadata = {
  metadataBase: new URL(brand.site),
  title,
  description,
  openGraph: {
    type: 'website',
    siteName: brand.name,
    title: `${brand.name} | Big AI doesn't fit on your laptop. It fits on all of ours.`,
    description,
    images: [{ url: '/og.jpg', width: 2400, height: 1260, alt: 'Big AI doesn’t fit on your laptop. It fits on all of ours. Earth from orbit at first light, with trains of packets running between the lit cities where holders run its seats.' }],
  },
  twitter: { card: 'summary_large_image', title: `${brand.name} | It fits on all of ours.`, description, images: ['/og.jpg'] },
};

export const viewport: Viewport = { themeColor: '#05080e', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable} ${wordmark.variable}`} suppressHydrationWarning>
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
