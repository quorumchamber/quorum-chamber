import { GLM } from '@/lib/glm';

const HUES = ['#9a6bff', '#5b7cff', '#22b5ec', '#3fe0a4'];

/** A square a call, 8 under each other for every trip through the model, in the order the calls are made. */
export function Calls({ trips, done, strips, id, className, dark }: { trips: number; done: number; strips: number; id: string; className: string; dark: string }) {
  const across = Math.ceil(trips / strips), tall = GLM.topK + 1.2;
  return (
    <svg className={className} viewBox={`0 0 ${across} ${strips * tall - 1.2 - 0.16}`} aria-hidden="true">
      <defs>
        <pattern id={`${id}-one`} width="1" height="1" patternUnits="userSpaceOnUse"><rect width="0.84" height="0.84" rx="0.12" fill="#fff" /></pattern>
        <linearGradient id={`${id}-hue`} gradientUnits="userSpaceOnUse" x1="0" x2={across}>{HUES.map((c, i) => <stop key={c} offset={i / 3} stopColor={c} />)}</linearGradient>
        <mask id={`${id}-squares`}><rect width={across} height={GLM.topK} fill={`url(#${id}-one)`} /></mask>
      </defs>
      {Array.from({ length: strips }, (_, i) => {
        const here = Math.min(across, trips - i * across), lit = Math.max(0, Math.min(here, done - i * across));
        return <g key={i} transform={`translate(0 ${(i * tall).toFixed(2)})`} mask={`url(#${id}-squares)`}><rect width={here} height={GLM.topK} className={dark} /><rect width={lit} height={GLM.topK} fill={`url(#${id}-hue)`} /></g>;
      })}
    </svg>
  );
}
