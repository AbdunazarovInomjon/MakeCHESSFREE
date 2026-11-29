import { CLASS_INFO, type Classification } from "../lib/review";

const BANNERS = new Set<Classification>(["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "blunder", "miss"]);

/** Move-classification symbol: a banner image where one exists, else a small coloured disc. */
export default function Badge({ c, className = "" }: { c: Classification; className?: string }) {
  const info = CLASS_INFO[c];
  if (BANNERS.has(c)) {
    return <img className={`banner ${className}`} src={`${import.meta.env.BASE_URL}badges/${c}.png`} alt={info.label} title={info.label} draggable={false} />;
  }
  return (
    <span className={`disc ${className}`} style={{ background: info.color }} title={info.label}>
      {info.symbol}
    </span>
  );
}
