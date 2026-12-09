export function Mark() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="qm-sp" x1="14" y1="5.8" x2="18.2" y2="2" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#9a6bff" />
          <stop offset="0.5" stopColor="#22b5ec" />
          <stop offset="1" stopColor="#3fe0a4" />
        </linearGradient>
      </defs>
      <circle cx="10" cy="10" r="8.6" stroke="currentColor" strokeWidth="1.3" opacity="0.38" />
      <circle cx="10" cy="10" r="5.2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="10" cy="10" r="1.7" fill="currentColor" />
      <circle cx="16.08" cy="3.92" r="1.9" fill="url(#qm-sp)" />
    </svg>
  );
}
