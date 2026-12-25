import { useEffect, useMemo, useRef, useState } from "react";
import { useLoaderData, useNavigate, useOutletContext, useSearchParams } from "react-router";
import { Play, Search, X } from "lucide-react";
import { requirePage } from "~/.server/api";
import { queryOne } from "~/.server/db";
import { smartSearchOn } from "~/.server/ai/indexer";
import { foundByPicture, getBuckets } from "~/.server/library";
import { btnSecondary, controlClass } from "~/components/form";
import { Memories } from "~/components/photos/Memories";
import { Empty } from "~/components/photos/PageHeader";
import { PhotoBrowser } from "~/components/photos/PhotoBrowser";
import { UploadButton } from "~/components/upload/UploadButton";
import { useUploads, useUploadTarget, type UploadTarget } from "~/components/upload/UploadProvider";
import { takeSharedFiles } from "~/lib/shared-files";
import { countLabel } from "~/lib/photos";
import { cn } from "~/lib/utils";

export async function loader({ request }: { request: Request }) {
  const { user } = await requirePage(request);
  const params = new URL(request.url).searchParams;
  const query = new URLSearchParams();
  const q = params.get("q")?.trim();
  if (q) { query.set("q", q); query.set("view", "search"); }
  const type = params.get("type");
  if (type === "image" || type === "video") query.set("type", type);
  const addTo = params.get("addTo");
  const album = addTo ? await queryOne<{ id: string; name: string }>("SELECT id, name FROM albums WHERE id = ? AND user_id = ?", [addTo, user.id]) ?? null : null;
  return { query: query.toString(), buckets: await getBuckets(user.id, query), album, smart: await smartSearchOn(), byPicture: !!q && await foundByPicture(user.id, query) };
}

export const meta = () => [{ title: "Photos" }];

const TARGET: UploadTarget = { label: "Photos", media: true };
const TYPES = [{ value: "", label: "All" }, { value: "image", label: "Photos" }, { value: "video", label: "Videos" }];

export default function PhotosPage() {
  const { query, buckets, album, smart, byPicture } = useLoaderData<typeof loader>();
  const { systemSettings, features } = useOutletContext<any>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { add } = useUploads();
  const [text, setText] = useState(params.get("q") ?? "");
  const [slideshow, setSlideshow] = useState({ requested: 0 });
  useUploadTarget(TARGET);

  const q = params.get("q") ?? "";
  const type = params.get("type") ?? "";
  const set = (key: string, value: string) =>
    setParams((p) => { const next = new URLSearchParams(p); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });

  // Follow the address when a link elsewhere starts a search
  const typed = useRef(text);
  typed.current = text;
  useEffect(() => { if (q !== typed.current.trim()) setText(q); }, [q]);
  useEffect(() => {
    if (text.trim() === q) return;
    const timer = setTimeout(() => set("q", text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  // Photos sent here from the phone's share sheet
  useEffect(() => { void takeSharedFiles().then((files) => { if (files.length) add(files, TARGET); }); }, [add]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || document.querySelector("[role=dialog]")) return;
      if (e.key === "/" || (e.key === "k" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); document.getElementById("photo-search")?.focus(); }
      if (e.key === "u" && !e.ctrlKey && !e.metaKey) { e.preventDefault(); document.querySelector<HTMLInputElement>("[data-upload-input]")?.click(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const source = useMemo(() => ({ type: "api" as const, query, buckets }), [query, buckets]);
  const total = buckets.reduce((n, b) => n + b.count, 0);
  const filtered = !!(q || type);

  return (
    <div className="space-y-5">
      <h1 className="sr-only">Photos</h1>
      {album && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/60 bg-primary/10 px-4 py-2.5 text-sm">
          <p>Select the photos to add to <strong className="font-semibold">{album.name}</strong>.</p>
          <button type="button" onClick={() => navigate(`/dashboard/albums/${album.id}`)} className="min-h-9 font-medium hover:text-primary">Back to album</button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-64 sm:max-w-lg">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <label htmlFor="photo-search" className="sr-only">Search photos</label>
          <input id="photo-search" type="search" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" placeholder={smart ? "Search what is in the photo, a person, place or date" : "Search a place, date, camera or name"} className={cn(controlClass, "pl-9 pr-10 [&::-webkit-search-cancel-button]:hidden")} />
          {text && <button type="button" onClick={() => setText("")} aria-label="Clear search" className="absolute right-0 top-0 flex size-11 items-center justify-center text-muted-foreground hover:text-foreground"><X className="size-4" aria-hidden /></button>}
        </div>
        <div role="group" aria-label="Type" className="flex overflow-hidden rounded-md border border-[var(--control-border)]">
          {TYPES.map((t) => (
            <button key={t.value} type="button" aria-pressed={type === t.value} onClick={() => set("type", t.value)}
              className={cn("min-h-[42px] border-l border-[var(--control-border)] px-3.5 text-sm first:border-l-0", type === t.value ? "bg-white/10 font-medium" : "text-muted-foreground hover:text-foreground")}>{t.label}</button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {total > 1 && !album && <button type="button" onClick={() => setSlideshow({ requested: slideshow.requested + 1 })} aria-label="Play slideshow" title="Play slideshow" className={cn(btnSecondary, "w-11 px-0 max-sm:hidden")}><Play className="size-4" aria-hidden /></button>}
          <UploadButton target={TARGET} />
        </div>
      </div>
      {q && total > 0 && <p role="status" className="text-sm text-muted-foreground">{countLabel(total, "result")} for "{q}"{byPicture && ", closest matches by what the photos show"}</p>}

      {!filtered && !album && total > 0 && <Memories />}

      <PhotoBrowser
        source={source} view={q ? "search" : "timeline"} baseUrl={systemSettings?.base_url} showMap={features.photo_map} slideshow={slideshow}
        pickFor={album ?? undefined} onPicked={() => navigate(`/dashboard/albums/${album!.id}`)}
        empty={filtered ? (
          <Empty title="Nothing found" action={<button type="button" className={btnSecondary} onClick={() => { setText(""); setParams(album ? { addTo: album.id } : {}, { replace: true }); }}>Clear search and filters</button>}>
            {q ? `No photo matches "${q}". Try a city, a month, a year or a camera${smart ? ", or describe the photo in English" : ""}.` : "No photos of this type yet."}
          </Empty>
        ) : (
          <Empty title="Your photos go here" action={<UploadButton target={TARGET} label="Upload photos" />}>
            Drop photos, videos or whole folders anywhere on this page. They stay private until you share them.
          </Empty>
        )}
      />
    </div>
  );
}
