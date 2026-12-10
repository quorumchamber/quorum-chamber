import type { CSSProperties } from 'react';

export type PhotoName = 'dawn' | 'limb' | 'airglow' | 'wafer' | 'dram';

const DIR: Record<PhotoName, 'orbit' | 'silicon'> = { dawn: 'orbit', limb: 'orbit', airglow: 'orbit', wafer: 'silicon', dram: 'silicon' };

export function Photo({ name, className, style }: { name: PhotoName; className?: string; style?: CSSProperties }) {
  const dir = DIR[name];
  return (
    <figure className={`photo ${className ?? ''}`} style={style}>
      <img
        src={`/${dir}/${name}.webp`}
        srcSet={`/${dir}/${name}-960.webp 960w, /${dir}/${name}.webp 1920w`}
        sizes="100vw"
        alt=""
        loading="lazy"
        decoding="async"
      />
    </figure>
  );
}
