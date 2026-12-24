'use client';
import { useEffect } from 'react';
import { step } from '@/lib/step';

/** Counts that somebody opened this page, on a phone or not. Draws nothing. */
export function Came({ to }: { to: 'home' | 'live' | 'seat' }) {
  useEffect(() => step(window.matchMedia('(pointer: coarse)').matches ? `${to}-phone` : to), [to]);
  return null;
}
