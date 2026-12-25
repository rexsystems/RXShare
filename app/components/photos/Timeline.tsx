import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { cn } from "~/lib/utils";
import { dayLabel, monthLabel, type Asset } from "~/lib/photos";
import { estimateMonth, layoutMonth, metricsFor, DAY_HEADER, MONTH_HEADER, type MonthLayout } from "./layout";
import { Scrubber } from "./Scrubber";
import { Tile } from "./Tile";
import type { TimelineData } from "./useTimeline";

interface TimelineProps {
  data: TimelineData;
  selected: Set<string>;
  selectable?: boolean;
  share?: string;
  onOpen: (asset: Asset) => void;
  onToggle: (asset: Asset, range: boolean) => void;
  onToggleMany: (assets: Asset[], select: boolean) => void;
}

const OVERSCAN = 900; // px rendered above and below the screen
const STEP = 200; // re-render only after scrolling this far

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The whole library as one page. Only the photos near the screen are in the document, so it scrolls the same
 * with fifty photos or fifty thousand. Months further away are placeholders of about the right height.
 */
export function Timeline({ data, selected, selectable = true, share, onOpen, onToggle, onToggleMany }: TimelineProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState({ top: 0, height: 900 });
  const { buckets, months, load } = data;

  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      if (!ref.current) return;
      const top = Math.round(-ref.current.getBoundingClientRect().top / STEP) * STEP;
      const height = Math.ceil(window.innerHeight / STEP) * STEP;
      setView((v) => (v.top === top && v.height === height ? v : { top, height }));
    };
    const onScroll = () => { frame ||= requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); };
  }, []);

  const metrics = useMemo(() => metricsFor(width), [width]);
  const cache = useRef(new WeakMap<Asset[], { width: number; layout: MonthLayout }>());
  const { rows, total } = useMemo(() => {
    let top = 0;
    const rows = buckets.map((bucket) => {
      const assets = months.get(bucket.month);
      let layout: MonthLayout | null = null;
      if (assets && width) {
        const hit = cache.current.get(assets);
        layout = hit?.width === width ? hit.layout : layoutMonth(assets, metrics);
        cache.current.set(assets, { width, layout });
      }
      const row = { bucket, assets, layout, top, height: layout?.height ?? (width ? estimateMonth(bucket, metrics) : 400) };
      top += row.height;
      return row;
    });
    return { rows, total: top };
  }, [buckets, months, metrics, width]);

  // When a month above the screen turns out taller or shorter than estimated, move the page by the difference
  // so the photos being looked at stay put.
  const before = useRef(rows);
  useIsoLayoutEffect(() => {
    const old = before.current;
    before.current = rows;
    if (!ref.current || old === rows || old[0]?.bucket.month !== rows[0]?.bucket.month) return;
    const line = -ref.current.getBoundingClientRect().top;
    if (line <= 0) return;
    const anchor = old.find((r) => r.top + r.height > line + 1);
    const now = anchor && rows.find((r) => r.bucket.month === anchor.bucket.month);
    if (now && Math.abs(now.top - anchor.top) >= 1) window.scrollBy({ top: now.top - anchor.top, behavior: "instant" });
  }, [rows]);

  const from = view.top - OVERSCAN;
  const to = view.top + view.height + OVERSCAN;
  const visible = width ? rows.filter((r) => r.top < to && r.top + r.height > from) : [];

  const missing = visible.filter((r) => !r.assets).map((r) => r.bucket.month).join(",");
  useEffect(() => {
    if (!missing) return;
    // Wait a moment, so flying past years with the scrubber does not request every month on the way
    const timer = setTimeout(() => { for (const m of missing.split(",")) load(m).catch(() => {}); }, 60);
    return () => clearTimeout(timer);
  }, [missing, load]);

  const scrollTo = useCallback((offset: number) => {
    if (!ref.current) return;
    window.scrollTo({ top: window.scrollY + ref.current.getBoundingClientRect().top + offset - 72, behavior: "instant" });
  }, []);

  const selecting = selected.size > 0;

  return (
    <div className="flex lg:gap-2">
      <div ref={ref} className="relative min-w-0 flex-1 [overflow-anchor:none]" style={{ height: total }}>
        {visible.map(({ bucket, assets, layout, top, height }) => (
          <section key={bucket.month} aria-label={monthLabel(bucket.month)} className="absolute inset-x-0" style={{ top, height }}>
            <h2 className="flex items-end pb-1 text-xl font-semibold tracking-tight" style={{ height: MONTH_HEADER }}>{monthLabel(bucket.month)}</h2>
            {!assets && <div aria-hidden className="absolute inset-x-0 bottom-4 rounded-[2px] bg-white/[0.03]" style={{ top: MONTH_HEADER + DAY_HEADER }} />}
            {assets && layout?.groups.map((g) => {
              if (top + g.y > to || top + g.y + g.h < from) return null;
              const dayAssets = assets.slice(g.from, g.to);
              const all = selecting && dayAssets.every((a) => selected.has(a.id));
              return (
                <div key={g.day} className="group/day absolute" style={{ left: g.x, top: g.y, width: g.w, height: g.h }}>
                  <div className="flex items-center gap-2 text-sm" style={{ height: DAY_HEADER }}>
                    {selectable && (
                      <button
                        type="button" aria-pressed={all} aria-label={`${all ? "Deselect" : "Select"} all from ${dayLabel(g.day)}`}
                        onClick={() => onToggleMany(dayAssets, !all)}
                        className={cn("-ml-1 flex size-7 shrink-0 items-center justify-center rounded-full", selecting ? "" : "hidden focus-visible:flex group-hover/day:flex")}
                      >
                        <span className={cn("flex size-[18px] items-center justify-center rounded-full border-2", all ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground")}>
                          {all && <Check className="size-3" strokeWidth={3.5} aria-hidden />}
                        </span>
                      </button>
                    )}
                    <h3 className="min-w-0 truncate"><span className="font-medium">{dayLabel(g.day)}</span>{g.place && <span className="ml-2 text-muted-foreground">{g.place}</span>}</h3>
                  </div>
                  {g.boxes.map((b) => {
                    const y = top + g.y + DAY_HEADER + b.y;
                    if (y > to || y + b.h < from) return null;
                    const asset = assets[b.index];
                    return (
                      <Tile
                        key={asset.id} asset={asset} x={b.x} y={DAY_HEADER + b.y} w={b.w} h={b.h}
                        selected={selected.has(asset.id)} selecting={selecting} selectable={selectable} share={share}
                        onOpen={onOpen} onToggle={onToggle}
                      />
                    );
                  })}
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <Scrubber rows={rows} total={total} offset={view.top} screen={view.height} onSeek={scrollTo} />
    </div>
  );
}
