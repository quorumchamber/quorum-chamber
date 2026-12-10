import type { CSSProperties } from 'react';

export type PhotoName = 'dawn' | 'limb' | 'airglow' | 'wafer' | 'dram';

export const PHOTOS: Record<PhotoName, { dir: 'orbit' | 'silicon'; caption: string }> = {
  dawn: { dir: 'orbit', caption: 'Orbital sunrise over the central United States, from the ISS. NASA, January 2020' },
  limb: { dir: 'orbit', caption: 'First light on the limb over the Atlantic, from the ISS. NASA, January 2020' },
  airglow: { dir: 'orbit', caption: 'Moscow, the Moon and a thin line of aurora, from the ISS. NASA, April 2014' },
  wafer: { dir: 'silicon', caption: 'Identical dies repeated across a silicon wafer. Photo: Rob Bulmahn, CC BY 2.0' },
  dram: { dir: 'silicon', caption: 'A 64 Mbit DDR memory die: four banks of memory cells under the microscope. Photo: Fritzchens Fritz, CC0' },
};

export function Photo({ name, className, style, caption = true }: { name: PhotoName; className?: string; style?: CSSProperties; caption?: boolean }) {
  const { dir, caption: text } = PHOTOS[name];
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
      {caption && <figcaption>{text}</figcaption>}
    </figure>
  );
}
