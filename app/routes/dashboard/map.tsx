import { useCallback, useState } from "react";
import { Link, useLoaderData } from "react-router";
import { requirePage } from "~/.server/api";
import { query } from "~/.server/db";
import { MapView } from "~/components/photos/MapView";
import { Empty, PageHeader } from "~/components/photos/PageHeader";
import { Viewer } from "~/components/photos/Viewer";
import { useBackToClose } from "~/hooks/use-back-to-close";
import { toast } from "~/hooks/use-toast";
import { api } from "~/lib/library-api";
import { countLabel, mediaUrl, type Asset } from "~/lib/photos";
import { cn } from "~/lib/utils";

export async function loader({ request }: { request: Request }) {
  await requirePage(request);
  const { user } = await requirePage(request, "photo_map");
  const rows = await query<any>(
    `SELECT u.id, u.latitude, u.longitude, u.city, u.country FROM uploads u
     WHERE u.user_id = ? AND u.latitude IS NOT NULL AND u.media_kind IS NOT NULL AND u.deleted_at IS NULL AND u.is_archived = 0 ORDER BY u.taken_at DESC`,
    [user.id]
  );
  const places = new Map<string, { city: string; country: string; count: number; cover: string; lat: number; lon: number }>();
  for (const r of rows) {
    if (!r.city) continue;
    const key = `${r.city}|${r.country}`;
    const p = places.get(key);
    if (p) p.count++;
    else places.set(key, { city: r.city, country: r.country, count: 1, cover: r.id, lat: r.latitude, lon: r.longitude });
  }
  return {
    // Five decimals is about a metre, and keeps the page small for libraries with tens of thousands of photos
    points: rows.map((r) => ({ id: r.id as string, lat: Math.round(r.latitude * 1e5) / 1e5, lon: Math.round(r.longitude * 1e5) / 1e5 })),
    places: [...places.values()].sort((a, b) => b.count - a.count),
  };
}

export const meta = () => [{ title: "Map" }];

export default function MapPage() {
  const { points, places } = useLoaderData<typeof loader>();
  const [open, setOpen] = useState<{ assets: Asset[]; at: Asset } | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lon: number; zoom: number; at: number } | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const close = useBackToClose(!!open, useCallback(() => setOpen(null), []));

  const openIds = useCallback((ids: string[]) => {
    api<Asset[]>("POST", "/api/library/assets", { ids: ids.slice(0, 1000) })
      .then((assets) => { if (assets.length) setOpen({ assets, at: assets[0] }); })
      .catch((err) => toast({ title: "Photos not loaded", description: err.message, variant: "destructive" }));
  }, []);
  const neighbor = useCallback(async (id: string, step: 1 | -1) => open?.assets[open.assets.findIndex((a) => a.id === id) + step] ?? null, [open]);

  if (points.length === 0) {
    return <div className="p-5 lg:p-6"><PageHeader title="Map" /><Empty title="No photos with a location">Photos appear here when the camera saved where they were taken. On a phone, turn on location for the camera app.</Empty></div>;
  }

  return (
    <div className="flex h-[calc(100dvh-7rem)] flex-col lg:h-[calc(100dvh-var(--shell-top,0px))] lg:flex-row-reverse">
      <h1 className="sr-only">Map</h1>
      <MapView points={points} focus={focus} onOpen={openIds} className="min-h-0 flex-1" />
      <section aria-label="Places" className="shrink-0 overflow-auto border-border max-lg:border-t lg:w-72 lg:border-r">
        <p className="px-5 pb-2 pt-5 text-sm text-muted-foreground max-lg:hidden">{countLabel(points.length, "photo")} in {countLabel(places.length, "place")}</p>
        <ul className="flex gap-2 p-3 lg:block lg:space-y-0.5 lg:pt-0">
          {places.map((p) => {
            const key = `${p.city}|${p.country}`;
            return (
              <li key={key} className="flex shrink-0 items-center">
                <button type="button" aria-pressed={place === key} onClick={() => { setPlace(key); setFocus({ lat: p.lat, lon: p.lon, zoom: 12, at: Date.now() }); }}
                  className={cn("flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 text-left hover:bg-white/5", place === key && "bg-white/10")}>
                  <img src={mediaUrl(p.cover, "thumb")} alt="" loading="lazy" className="size-11 shrink-0 rounded object-cover" />
                  <span className="min-w-0 max-lg:max-w-32"><span className="block truncate text-sm font-medium">{p.city}</span><span className="block truncate text-xs text-muted-foreground">{p.country}</span></span>
                </button>
                <Link to={`/dashboard/photos?q=${encodeURIComponent(p.city)}`} aria-label={`Show ${countLabel(p.count, "photo")} from ${p.city} in Photos`} className="flex min-h-10 min-w-10 items-center justify-center rounded-md px-2 text-sm tabular-nums text-muted-foreground hover:bg-white/5 hover:text-foreground max-lg:hidden">{p.count}</Link>
              </li>
            );
          })}
        </ul>
      </section>
      {open && <Viewer asset={open.at} neighbor={neighbor} view="search" showMap={false} onNavigate={(at) => setOpen({ ...open, at })} onClose={close} />}
    </div>
  );
}
