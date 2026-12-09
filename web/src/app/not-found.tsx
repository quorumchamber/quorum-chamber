import Link from 'next/link';
import { Nav } from '@/components/Nav';

export default function NotFound() {
  return (
    <>
      <Nav solid />
      <main className="wrap" style={{ padding: '160px 0 200px' }}>
        <h1 className="display" style={{ fontSize: 'clamp(44px, 6vw, 84px)' }}>No seat here</h1>
        <p className="lede" style={{ marginTop: 24 }}>This page is not in the chamber. <Link className="link" href="/">Back to the floor</Link>.</p>
      </main>
    </>
  );
}
