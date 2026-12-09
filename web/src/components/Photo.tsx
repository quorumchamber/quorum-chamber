import type { CSSProperties } from 'react';

export type OrbitPhoto = 'lights' | 'dawn' | 'limb' | 'grid' | 'airglow';

export const ORBIT: Record<OrbitPhoto, string> = {
  lights: 'North America at night under airglow, from the ISS above North Dakota. NASA, January 2024',
  dawn: 'Orbital sunrise over the central United States, from the ISS. NASA, January 2020',
  limb: 'First light on the limb over the Atlantic, from the ISS. NASA, January 2020',
  grid: 'Seoul at night, from the ISS. NASA, March 2020',
  airglow: 'Moscow, the Moon and a thin line of aurora, from the ISS. NASA, April 2014',
};

export function Photo({ name, className, style, caption = true }: { name: OrbitPhoto; className?: string; style?: CSSProperties; caption?: boolean }) {
  return (
    <figure className={`photo ${className ?? ''}`} style={style}>
      <img
        src={`/orbit/${name}.webp`}
        srcSet={`/orbit/${name}-960.webp 960w, /orbit/${name}.webp 1920w`}
        sizes="100vw"
        alt=""
        loading="lazy"
        decoding="async"
      />
      {caption && <figcaption>{ORBIT[name]}</figcaption>}
    </figure>
  );
}
