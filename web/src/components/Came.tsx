'use client';
import { useEffect } from 'react';
import { step, type Page } from '@/lib/step';

/** Counts that somebody opened this page, on a phone or not. Draws nothing. */
export function Came({ to }: { to: Page }) {
  useEffect(() => step(window.matchMedia('(pointer: coarse)').matches ? `${to}-phone` : to), [to]);
  return null;
}
