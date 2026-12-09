import { Close } from '@/components/Close';
import { Footer } from '@/components/Footer';
import { Hero } from '@/components/Hero';
import { Holders } from '@/components/Holders';
import { LiveChamber } from '@/components/LiveChamber';
import { Nav } from '@/components/Nav';
import { Numbers } from '@/components/Numbers';
import { Record } from '@/components/Record';
import { Roadmap } from '@/components/Roadmap';
import { Split } from '@/components/Split';
import { TakeASeat } from '@/components/TakeASeat';

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Split />
        <Holders />
        <LiveChamber />
        <Record />
        <Numbers />
        <Roadmap />
        <TakeASeat />
        <Close />
      </main>
      <Footer />
    </>
  );
}
