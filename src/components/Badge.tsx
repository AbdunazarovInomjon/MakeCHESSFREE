import { CLASS_INFO, type Classification } from "../lib/review";

const BANNERS = new Set<Classification>(["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "blunder", "miss"]);

/** Dark glyphs on light fills and white on dark ones, so every icon keeps at least 3:1. */
function inkFor(hex: string) {
  const v = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  return lum > 0.2 ? "#14110b" : "#fff";
}

/** Glyph drawn inside the round review icon (24x24 coordinate space). */
function Glyph({ c, ink }: { c: Classification; ink: string }) {
  const text = (t: string, size = 12) => (
    <text x="12" y="12.5" textAnchor="middle" dominantBaseline="central" fontSize={size} fontWeight="900" fill={ink} fontFamily="Inter, system-ui, sans-serif" letterSpacing="-0.5">
      {t}
    </text>
  );
  switch (c) {
    case "brilliant":
      return text("!!", 11);
    case "great":
      return text("!", 13);
    case "best":
      return <path d="M12 5.2l2.05 4.3 4.7.6-3.45 3.25.88 4.65L12 15.75 7.82 18l.88-4.65L5.25 10.1l4.7-.6z" fill={ink} />;
    case "excellent":
      return <path d="M7 12.3l3.2 3.2L17.2 8.6" stroke={ink} strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case "good":
      return <path d="M8 12.4l2.7 2.7L16 9.6" stroke={ink} strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case "book":
      return (
        <g fill="none" stroke={ink} strokeWidth="1.8" strokeLinejoin="round">
          <path d="M6.5 7.5c2-.8 3.8-.6 5.5.6v9c-1.7-1.2-3.5-1.4-5.5-.6z" />
          <path d="M17.5 7.5c-2-.8-3.8-.6-5.5.6v9c1.7-1.2 3.5-1.4 5.5-.6z" />
        </g>
      );
    case "inaccuracy":
      return text("?!", 10.5);
    case "mistake":
      return text("?", 13);
    case "blunder":
      return text("??", 10.5);
    case "miss":
      return <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />;
    case "forced":
      return <path d="M8 12h8M13 8.5l3.5 3.5-3.5 3.5" stroke={ink} strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  }
}

/** Small round classification icon used in the review panel, move list and graph. */
export function ClassIcon({ c, className = "" }: { c: Classification; className?: string }) {
  const info = CLASS_INFO[c];
  return (
    <svg className={`class-icon ${className}`} viewBox="0 0 24 24" role="img" aria-label={info.label}>
      <circle cx="12" cy="12" r="11" fill={info.color} />
      <circle cx="12" cy="12" r="11" fill="none" stroke="rgba(0,0,0,0.18)" strokeWidth="1" />
      <Glyph c={c} ink={inkFor(info.color)} />
    </svg>
  );
}

/** Board symbol: a banner image where one exists, else the round icon. */
export default function Badge({ c, className = "" }: { c: Classification; className?: string }) {
  const info = CLASS_INFO[c];
  if (BANNERS.has(c)) {
    return <img className={`banner ${className}`} src={`${import.meta.env.BASE_URL}badges/${c}.png`} alt={info.label} title={info.label} draggable={false} />;
  }
  return <ClassIcon c={c} className={className} />;
}
