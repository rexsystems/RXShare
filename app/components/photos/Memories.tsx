import { useCallback, useEffect, useState } from "react";
import { useBackToClose } from "~/hooks/use-back-to-close";
import { api } from "~/lib/library-api";
import { localDay, mediaUrl, type Asset } from "~/lib/photos";
import { Viewer } from "./Viewer";

/** Photos taken on this day in earlier years, one card per year. Opens as a slideshow. */
export function Memories() {
  const [years, setYears] = useState<{ year: number; assets: Asset[] }[]>([]);
  const [open, setOpen] = useState<{ year: number; assets: Asset[]; at: Asset } | null>(null);

  useEffect(() => { api("GET", `/api/library/memories?day=${localDay()}`).then(setYears).catch(() => {}); }, []);

  const close = useBackToClose(!!open, useCallback(() => setOpen(null), []));

  const neighbor = useCallback(async (id: string, step: 1 | -1) => {
    if (!open) return null;
    return open.assets[open.assets.findIndex((a) => a.id === id) + step] ?? null;
  }, [open]);

  if (years.length === 0) return null;
  const now = Number(localDay().slice(0, 4));
  const label = (year: number) => (now - year === 1 ? "1 year ago" : `${now - year} years ago`);

  return (
    <section aria-label="On this day" className="-mx-5 overflow-x-auto px-5 pb-1 [scrollbar-width:none] lg:mx-0 lg:px-0">
      <ul className="flex gap-3">
        {years.map(({ year, assets }) => {
          const cover = assets.reduce((best, a) => (Math.abs(a.ratio - 0.8) < Math.abs(best.ratio - 0.8) ? a : best));
          return (
            <li key={year} className="shrink-0">
              <button type="button" onClick={() => setOpen({ year, assets, at: assets[0] })} className="group relative block h-52 w-40 overflow-hidden rounded-lg bg-white/[0.06] text-left sm:h-60 sm:w-48">
                <img src={mediaUrl(cover.id, "display")} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 motion-reduce:transform-none" />
                <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                <span className="absolute inset-x-3 bottom-3 text-base font-semibold leading-tight text-white">{label(year)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && (
        <Viewer
          asset={open.at} neighbor={neighbor} view="memory" autoPlay title={label(open.year)}
          onNavigate={(at) => setOpen({ ...open, at })} onClose={close}
        />
      )}
    </section>
  );
}
