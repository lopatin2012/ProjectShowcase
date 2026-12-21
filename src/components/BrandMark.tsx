import { useId } from 'react';

export function BrandMark() {
  const uniqueId = useId().replace(/:/g, '');
  const frameId = `brand-frame-${uniqueId}`;
  const brightId = `brand-bright-${uniqueId}`;
  return (
    <svg
      className="brand__mark"
      viewBox="0 0 42 42"
      role="img"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={frameId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#334ea3" />
          <stop offset="1" stopColor="#132354" />
        </linearGradient>
        <linearGradient id={brightId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9ec63" />
          <stop offset="1" stopColor="#b5cb2e" />
        </linearGradient>
      </defs>
      <rect width="42" height="42" rx="13" fill={`url(#${frameId})`} />
      <rect
        x="0.75"
        y="0.75"
        width="40.5"
        height="40.5"
        rx="12.25"
        fill="none"
        stroke="rgba(188, 212, 255, 0.3)"
        strokeWidth="1.1"
      />
      <rect x="7.5" y="7.5" width="13.5" height="18.5" rx="3.4" fill={`url(#${brightId})`} />
      <rect x="23.5" y="7.5" width="11" height="11" rx="3.2" fill="#f9bb20" />
      <rect x="23.5" y="21" width="11" height="13.5" rx="3.2" fill="#4a68c6" />
      <rect x="7.5" y="28.4" width="13.5" height="6" rx="2.8" fill="#7d98e6" opacity="0.85" />
    </svg>
  );
}
