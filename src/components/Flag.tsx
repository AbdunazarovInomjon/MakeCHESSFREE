// Standing classification flags shown beside the piece for Brilliant and Great moves.
// Original artwork: a gold pole with a teal swallow-tail flag, and a hanging sapphire banner.

/** The pole stands at x = 9 (or 55 when mirrored) of the 64-wide art, foot at y = 130. */
export const BRILLIANT_POLE = { x: 9 / 64, foot: 130 / 132, aspect: 132 / 64 };

export function BrilliantFlag({ mirror = false }: { mirror?: boolean }) {
  const flip = mirror ? "translate(64 0) scale(-1 1)" : undefined;
  return (
    <svg viewBox="0 0 64 132" className="flag-art" aria-hidden="true">
      <defs>
        <linearGradient id="fl-gold" x1="0" x2="1">
          <stop offset="0" stopColor="#8a6424" />
          <stop offset="0.45" stopColor="#f3d488" />
          <stop offset="1" stopColor="#9a7230" />
        </linearGradient>
        <linearGradient id="fl-teal" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1d8a82" />
          <stop offset="0.55" stopColor="#14706b" />
          <stop offset="1" stopColor="#0d5551" />
        </linearGradient>
      </defs>
      <g transform={flip}>
        {/* pole with a spiked foot planted in the square, finial and crossbar */}
        <rect x="7" y="12" width="4" height="114" rx="2" fill="url(#fl-gold)" />
        <path d="M7 125 H11 L9 131 Z" fill="url(#fl-gold)" stroke="#6b4d1b" strokeWidth="0.6" />
        <path d="M9 1 L13 9 L9 14 L5 9 Z" fill="url(#fl-gold)" stroke="#6b4d1b" strokeWidth="0.8" />
        <rect x="7" y="14" width="52" height="3.5" rx="1.7" fill="url(#fl-gold)" />
        <circle cx="60" cy="15.7" r="3" fill="url(#fl-gold)" stroke="#6b4d1b" strokeWidth="0.6" />
      </g>
      <g className="flag-unfurl">
        <g transform={flip}>
          {/* cloth: waving swallow tail */}
          <path className="flag-cloth" d="M12 18 H57 C58 40 55 60 58 84 L46 76 L35 96 L24 78 L12 88 C14 64 10 40 12 18 Z" fill="url(#fl-teal)" stroke="#e2bd62" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M15 22 H54" stroke="#e2bd62" strokeWidth="1" opacity="0.7" />
          <g fill="none" stroke="#e2bd62" strokeWidth="1.6" strokeLinecap="round">
            <path d="M24 60 C26 68 31 71 35 71 C39 71 44 68 46 60" />
            <path d="M26 63 l-3 -1 M28.5 66 l-3 1 M42 66 l3 1 M44.5 63 l3 -1" />
          </g>
          <circle cx="35" cy="72" r="1.8" fill="#e2bd62" />
        </g>
        <text x={mirror ? 29 : 35} y="52" textAnchor="middle" fontFamily="Fraunces, Georgia, serif" fontWeight="800" fontSize="25" fill="#f4fffd" stroke="#0a3d3a" strokeWidth="1.2" paintOrder="stroke">
          !!
        </text>
      </g>
    </svg>
  );
}

export function GreatFlag() {
  return (
    <svg viewBox="0 0 64 104" className="flag-art" aria-hidden="true">
      <defs>
        <linearGradient id="fg-gold" x1="0" x2="1">
          <stop offset="0" stopColor="#8a6424" />
          <stop offset="0.5" stopColor="#f3d488" />
          <stop offset="1" stopColor="#9a7230" />
        </linearGradient>
        <linearGradient id="fg-blue" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1f3f93" />
          <stop offset="1" stopColor="#13285f" />
        </linearGradient>
      </defs>
      {/* top bar with a crown-like ornament */}
      <path d="M32 2 L36 9 L32 13 L28 9 Z" fill="url(#fg-gold)" stroke="#6b4d1b" strokeWidth="0.7" />
      <path d="M22 12 Q32 6 42 12" fill="none" stroke="url(#fg-gold)" strokeWidth="3" strokeLinecap="round" />
      <rect x="6" y="13" width="52" height="5" rx="2.5" fill="url(#fg-gold)" stroke="#6b4d1b" strokeWidth="0.6" />
      <circle cx="6" cy="15.5" r="3" fill="url(#fg-gold)" />
      <circle cx="58" cy="15.5" r="3" fill="url(#fg-gold)" />
      {/* cloth with a pointed foot */}
      <path className="flag-cloth" d="M10 18 H54 V80 L32 100 L10 80 Z" fill="url(#fg-blue)" stroke="#e2bd62" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M14 23 H50 V78 L32 94 L14 78 Z" fill="none" stroke="#e2bd62" strokeWidth="0.9" opacity="0.6" />
      <text x="32" y="64" textAnchor="middle" fontFamily="Fraunces, Georgia, serif" fontWeight="800" fontSize="34" fill="#ffffff" stroke="#0b1a45" strokeWidth="1.2" paintOrder="stroke">
        !
      </text>
    </svg>
  );
}
