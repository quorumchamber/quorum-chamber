import type { Metadata, Viewport } from 'next';
import { Geist_Mono, Instrument_Sans } from 'next/font/google';
import { Motion } from '@/components/Motion';
import { MySeats } from '@/components/MySeats';
import { brand } from '@/lib/brand';
import { HOME_CARD, preview } from '@/lib/preview';
import './globals.css';

const sans = Instrument_Sans({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

const FX = "(function(){var d=document.documentElement;if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;d.classList.add('fx');setTimeout(function(){if(!d.classList.contains('fx-on'))d.classList.remove('fx')},3500)})()";

const title = `${brand.name} | AI inference on Solana, run by its holders`;
const description = 'AI inference settled on Solana. Quorum cuts GLM-5.2, a 744B open AI model, into 19,200 seats small enough for ordinary computers. Hold the token, take seats, and get paid in USDC when your machine helps answer.';

export const metadata: Metadata = {
  metadataBase: new URL(brand.site),
  title,
  description,
  // One address for each page, whatever host or query it was opened with.
  alternates: { canonical: './' },
  ...preview(`${brand.name} | Big AI doesn't fit on your laptop. It fits on all of ours.`, description, ...HOME_CARD),
};

export const viewport: Viewport = { themeColor: '#05080e', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: FX }} />
      </head>
      <body>
        {children}
        <Motion />
        <MySeats />
      </body>
    </html>
  );
}
