import type { Metadata } from 'next';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Record } from '@/components/Record';

export const metadata: Metadata = {
  title: 'The rehearsal | Quorum',
  description: 'Six wallets, four seats, one liar and every payment of the rehearsal, with a signature you can check in this browser.',
};

export default function Page() {
  return (
    <>
      <Nav solid />
      <main><Record /></main>
      <Footer />
    </>
  );
}
