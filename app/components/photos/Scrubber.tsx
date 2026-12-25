import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { shortMonthLabel, type Bucket } from "~/lib/photos";

interface ScrubberProps {
  rows: { bucket: Bucket; top: number; height: number }[];
  total: number;
  /** how far the timeline is scrolled */
  offset: number;
  screen: number;
  onSeek: (offset: number) => void;
}

/** Years along the right edge, spaced by how many photos they hold. Drag it to fly through the library. */
export function Scrubber({ rows, total, offset, screen, onSeek }: ScrubberProps) {
  const track = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [pointer, setPointer] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    if (!track.current) return;
    const observer = new ResizeObserver(([e]) => setHeight(e.contentRect.height));
    observer.observe(track.current);
    return () => observer.disconnect();
  }, []);

  // On phones it only shows while scrolling
  useEffect(() => {
    if (offset <= 0) return;
    setMoving(true);
    const timer = setTimeout(() => setMoving(false), 1200);
    return () => clearTimeout(timer);
  }, [offset]);

  const range = Math.max(1, total - screen);
  const long = total > screen * 2;

  const marks = useMemo(() => {
    let lastY = -100;
    let lastYear = "";
    return rows.flatMap((r) => {
      const year = r.bucket.month.slice(0, 4);
      const y = Math.min(r.top / range, 1) * height;
      const isYear = year !== lastYear;
      lastYear = year;
      if (isYear && y - lastY > 18 && y < height - 8) { lastY = y; return [{ y, label: year }]; }
      return y - lastY > 10 && y < height - 4 ? [{ y, label: null as string | null }] : [];
    });
  }, [rows, range, height]);

  const monthAt = (o: number) => (rows.find((r) => r.top + r.height > o + 1) ?? rows[rows.length - 1])?.bucket.month;
  const thumb = Math.min(Math.max(offset / range, 0), 1) * height;
  const at = pointer ?? thumb;
  const month = monthAt(pointer === null ? offset + 80 : (pointer / Math.max(height, 1)) * range);
  const visible = dragging || moving;

  const yOf = (e: React.PointerEvent) => {
    const box = track.current!.getBoundingClientRect();
    return Math.min(Math.max(e.clientY - box.top, 0), box.height);
  };
  const seek = (y: number) => onSeek((y / Math.max(height, 1)) * range + 72);

  return (
    <div className={cn("pointer-events-none sticky top-20 z-20 h-[calc(100dvh-11rem)] w-0 shrink-0 self-start lg:top-20 lg:h-[calc(100dvh-7rem)] lg:w-12", !long && "invisible")}>
      <div
        ref={track}
        role="slider" aria-orientation="vertical" aria-label="Jump to date"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((thumb / Math.max(height, 1)) * 100)} aria-valuetext={month ? shortMonthLabel(month) : undefined}
        tabIndex={long ? 0 : -1}
        onKeyDown={(e) => {
          const i = rows.findIndex((r) => r.bucket.month === monthAt(offset + 80));
          const next = e.key === "ArrowDown" || e.key === "PageDown" ? rows[i + 1] : e.key === "ArrowUp" || e.key === "PageUp" ? rows[Math.max(i - 1, 0)] : null;
          if (next) { e.preventDefault(); e.stopPropagation(); onSeek(next.top); }
        }}
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); setPointer(yOf(e)); seek(yOf(e)); }}
        onPointerMove={(e) => { if (e.pointerType === "mouse" || dragging) setPointer(yOf(e)); if (dragging) seek(yOf(e)); }}
        onPointerUp={() => { setDragging(false); setPointer(null); }}
        onPointerCancel={() => { setDragging(false); setPointer(null); }}
        onPointerLeave={() => { if (!dragging) setPointer(null); }}
        className={cn(
          "absolute inset-y-0 right-0 w-8 cursor-row-resize touch-none select-none transition-opacity max-lg:-right-5 lg:pointer-events-auto lg:w-12 lg:opacity-100",
          visible ? "pointer-events-auto opacity-100" : "opacity-0"
        )}
      >
        {marks.filter((m) => Math.abs(m.y - thumb) > 9).map((m) => m.label
          ? <span key={m.y} aria-hidden className="absolute right-0 hidden -translate-y-1/2 text-xs tabular-nums text-muted-foreground lg:block" style={{ top: m.y }}>{m.label}</span>
          : <span key={m.y} aria-hidden className="absolute right-1 hidden size-[3px] -translate-y-1/2 rounded-full bg-white/25 lg:block" style={{ top: m.y }} />)}
        <span aria-hidden className="absolute right-0 h-0.5 w-9 -translate-y-1/2 bg-primary max-lg:h-10 max-lg:w-1.5 max-lg:rounded-full lg:w-10" style={{ top: thumb }} />
        {month && (pointer !== null || dragging) && (
          <span className="absolute right-full mr-1 -translate-y-1/2 whitespace-nowrap rounded-md bg-primary px-2.5 py-1 text-sm font-semibold text-primary-foreground shadow-lg max-lg:mr-6" style={{ top: at }}>
            {shortMonthLabel(month)}
          </span>
        )}
      </div>
    </div>
  );
}
