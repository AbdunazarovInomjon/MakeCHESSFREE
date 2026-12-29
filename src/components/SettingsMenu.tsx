import { useEffect, useId, useRef, useState } from "react";
import Icon from "./Icons";

interface Props {
  theme: string;
  setTheme: (t: string) => void;
  pieceSet: string;
  setPieceSet: (p: string) => void;
  animations: boolean;
  setAnimations: (v: boolean) => void;
  muted: boolean;
  setMuted: (m: boolean) => void;
  bestTiming: "after" | "before";
  setBestTiming: (t: "after" | "before") => void;
}

/** Board, piece and sound settings behind one gear button. */
export default function SettingsMenu({ theme, setTheme, pieceSet, setPieceSet, animations, setAnimations, muted, setMuted, bestTiming, setBestTiming }: Props) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        btn.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    pop.current?.querySelector<HTMLElement>("select")?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div className="settings">
      <button ref={btn} className="icon-btn" aria-label="Board settings" aria-expanded={open} aria-controls={id} title="Board, pieces, animations and sound" onClick={() => setOpen(!open)}>
        <Icon name="gear" size={20} />
      </button>
      {open && (
        <div ref={pop} id={id} className="settings-pop" role="dialog" aria-label="Board settings">
          <label>
            Board
            <select value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option value="vintage">Vintage</option>
              <option value="walnut">Walnut</option>
              <option value="slate">Slate</option>
              <option value="rose">Rosewood</option>
              <option value="ice">Glacier</option>
            </select>
          </label>
          <label>
            Pieces
            <select value={pieceSet} onChange={(e) => setPieceSet(e.target.value)}>
              <option value="carved">Carved</option>
              <option value="cburnett">Classic</option>
            </select>
          </label>
          <label>
            Best move
            <select value={bestTiming} onChange={(e) => setBestTiming(e.target.value as "after" | "before")}>
              <option value="after">After I move</option>
              <option value="before">Before I move</option>
            </select>
          </label>
          <button className="sound-toggle" aria-pressed={animations} onClick={() => setAnimations(!animations)}>
            <Icon name="sparkle" /> Move animations {animations ? "on" : "off"}
          </button>
          <button className="sound-toggle" aria-pressed={!muted} onClick={() => setMuted(!muted)}>
            <Icon name={muted ? "mute" : "sound"} /> Sound {muted ? "off" : "on"}
          </button>
        </div>
      )}
    </div>
  );
}
