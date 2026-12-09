export function Mark() {
  const seats = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const a = Math.PI - (Math.PI * i) / 6;
    return [13 + 11 * Math.cos(a), 13 - 11 * Math.sin(a)];
  });
  return (
    <svg viewBox="0 0 26 14" aria-hidden="true">
      {seats.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={1.7} fill={i === 3 ? '#b8443a' : 'currentColor'} />
      ))}
      <rect x="9.5" y="10.5" width="7" height="2.6" rx="0.8" fill="currentColor" />
    </svg>
  );
}
