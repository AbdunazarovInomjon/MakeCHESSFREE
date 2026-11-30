// One small stroke icon set for every icon-only control (24x24, currentColor).
const PATHS = {
  first: "M6 5v14M18 6l-8 6 8 6z",
  prev: "M16 6l-8 6 8 6z",
  next: "M8 6l8 6-8 6z",
  last: "M18 5v14M6 6l8 6-8 6z",
  play: "M8 5.5v13l10.5-6.5z",
  pause: "M8 5.5v13M16 5.5v13",
  auto: "M3.5 5.5v13l10-6.5zM15.5 6h2.6v12h-2.6zM20 6h2.6v12H20z",
  flip: "M7 4v14M7 18l-3-3M7 18l3-3M17 20V6M17 6l-3 3M17 6l3 3",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2h5c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z",
  line: "M4 17l5-5 4 3 7-8M15 7h5v5",
  back: "M10 7l-5 5 5 5M5 12h10a4 4 0 0 1 0 8h-2",
  chevronLeft: "M15 6l-6 6 6 6",
  sound: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11",
  mute: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5",
  gear: "M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM19.4 13.5l1.6 1.2-1.9 3.3-1.9-.7a7.4 7.4 0 0 1-1.7 1l-.3 2h-3.8l-.3-2a7.4 7.4 0 0 1-1.7-1l-1.9.7L3 14.7l1.6-1.2a7.6 7.6 0 0 1 0-3L3 9.3 4.9 6l1.9.7a7.4 7.4 0 0 1 1.7-1l.3-2h3.8l.3 2a7.4 7.4 0 0 1 1.7 1l1.9-.7L21 9.3l-1.6 1.2a7.6 7.6 0 0 1 0 3z",
  explain: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2h5c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z",
  arrowRight: "M4 12h15M13 6l6 6-6 6",
  replay: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v3.8h-3.8",
  sparkle: "M12 3.5l1.9 5.2 5.1 1.8-5.1 1.9L12 17.6l-1.9-5.2L5 10.5l5.1-1.8zM18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z",
} as const;

export type IconName = keyof typeof PATHS;

const FILLED = new Set<IconName>(["prev", "next", "play", "first", "last", "auto"]);

export default function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const filled = FILLED.has(name);
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path
        d={PATHS[name]}
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={filled ? 1.2 : 1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
