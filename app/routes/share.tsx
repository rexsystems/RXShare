import { useCallback, useMemo, useState } from "react";
import { data as respond, useLoaderData } from "react-router";
import { Download, Play } from "lucide-react";
import { getBaseUrl } from "~/.server/base-url";
import { execute, queryOne } from "~/.server/db";
import { getSession } from "~/.server/session";
import { resolveShare, shareInfo, sharedAssets } from "~/.server/shares";
import { btnPrimary, linkClass, PasswordField } from "~/components/form";
import { Timeline } from "~/components/photos/Timeline";
import { hashToImage } from "~/components/photos/thumbhash";
import { useTimeline } from "~/components/photos/useTimeline";
import { Viewer } from "~/components/photos/Viewer";
import { useBackToClose } from "~/hooks/use-back-to-close";
import { countLabel, dateRange, mediaUrl, type Asset } from "~/lib/photos";
import { cn } from "~/lib/utils";

export async function loader({ params, request }: { params: { code: string }; request: Request }) {
  const link = await resolveShare(params.code, request);
  if (link.state === "missing") throw new Response("Not Found", { status: 404 });
  if (link.state === "expired") throw new Response("This link has expired", { status: 410, statusText: "This link has expired. Ask the person who sent it for a new one." });
  const sys = await queryOne<any>("SELECT show_powered_by FROM system_settings LIMIT 1");
  const powered = sys?.show_powered_by !== 0;
  if (link.state === "locked") return respond({ locked: true as const, code: params.code, powered });

  const { share } = link;
  // Reloads and next pages within the hour are the same visit, and the owner checking the link is not one
  const seen = `seen_${share.id}`;
  const session = await getSession(request);
  const count = !(request.headers.get("Cookie") || "").includes(seen) && session?.user.id !== share.user_id;
  if (count) await execute("UPDATE share_links SET views = views + 1 WHERE id = ?", [share.id]);

  const assets = await sharedAssets(share);
  const info = await shareInfo(share, assets);
  const gallery = {
    locked: false as const, code: params.code, powered, assets, ...info, canDownload: !!share.allow_download,
    from: assets.at(-1)?.takenAt ?? null, to: assets[0]?.takenAt ?? null,
    social: info.cover && !share.password_hash ? `${await getBaseUrl(request)}/api/media/${info.cover.id}/social?share=${share.code}` : null,
  };
  return respond(gallery, { headers: count ? { "Set-Cookie": `${seen}=1; Path=/share/${params.code}; Max-Age=3600; HttpOnly; SameSite=Lax` } : undefined });
}

export function meta({ loaderData: d }: { loaderData?: any }) {
  if (!d) return [{ title: "Not Found" }];
  const robots = { name: "robots", content: "noindex" };
  if (d.locked) return [{ title: "Shared photos" }, robots];
  const description = `${countLabel(d.assets.length)}${d.owner ? ` shared by ${d.owner}` : ""}`;
  return [
    { title: d.title }, robots,
    { name: "description", content: description },
    { property: "og:title", content: d.title }, { property: "og:description", content: description }, { property: "og:type", content: "website" },
    ...(d.social ? [{ property: "og:image", content: d.social }, { name: "twitter:card", content: "summary_large_image" }] : []),
  ];
}

const NONE = new Set<string>();
const nothing = () => {};

export default function SharePage() {
  const data = useLoaderData<typeof loader>();
  return data.locked ? <Gate code={data.code} /> : <Gallery {...data} />;
}

type GalleryProps = Extract<ReturnType<typeof useLoaderData<typeof loader>>, { locked: false }>;

function Gallery({ code, assets, title, description, owner, cover, from, to, canDownload, powered }: GalleryProps) {
  const source = useMemo(() => ({ type: "static" as const, assets }), [assets]);
  const timeline = useTimeline(source);
  const [open, setOpen] = useState<Asset | null>(null);
  const [autoPlay, setAutoPlay] = useState(false);
  const close = useBackToClose(!!open, useCallback(() => { setOpen(null); setAutoPlay(false); }, []));

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="relative flex min-h-[46vh] items-end overflow-hidden bg-card bg-cover bg-center sm:min-h-[56vh]" style={{ backgroundImage: cover?.hash ? `url(${hashToImage(cover.hash)})` : undefined }}>
        {cover && <img src={mediaUrl(cover.id, cover.kind === "video" ? "thumb" : "display", { share: code })} alt="" className="absolute inset-0 h-full w-full object-cover" />}
        <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/10" />
        <div className="relative flex w-full flex-wrap items-end justify-between gap-6 px-5 pb-7 text-white sm:px-8 sm:pb-9">
          <div className="min-w-0 max-w-3xl">
            <h1 className="break-words text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">{title}</h1>
            <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-white/80 sm:text-base">
              {from && <span>{dateRange(from, to)}</span>}<span>{countLabel(assets.length)}</span>{owner && <span>Shared by {owner}</span>}
            </p>
            {description && <p className="mt-3 max-w-prose whitespace-pre-line text-sm text-white/90 sm:text-base">{description}</p>}
          </div>
          {assets.length > 0 && (
            <div className="flex gap-2">
              {canDownload && <a href={`/api/share/${code}?download`} className={cn(btnPrimary, "gap-2")}><Download className="size-4" aria-hidden />Download all</a>}
              {assets.length > 1 && <button type="button" onClick={() => { setAutoPlay(true); setOpen(timeline.loaded[0]); }} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-white/50 bg-black/30 px-5 text-sm font-medium hover:bg-black/50"><Play className="size-4" aria-hidden />Slideshow</button>}
            </div>
          )}
        </div>
      </header>
      <main className="px-5 pb-10 pt-3 sm:px-8">
        {assets.length === 0
          ? <p className="py-20 text-center text-sm text-muted-foreground">There are no photos here yet. Check back later.</p>
          : <Timeline data={timeline} selected={NONE} selectable={false} share={code} onOpen={setOpen} onToggle={nothing} onToggleMany={nothing} />}
      </main>
      {powered && (
        <footer className="px-5 pb-8 text-center text-xs text-muted-foreground">
          Shared with <a href="https://github.com/rexsystems/RXShare" target="_blank" rel="noopener noreferrer" className={linkClass}>RXShare</a>
        </footer>
      )}
      {open && <Viewer asset={open} neighbor={timeline.neighbor} onNavigate={setOpen} onClose={close} view="share" share={code} canDownload={canDownload} autoPlay={autoPlay} />}
    </div>
  );
}

function Gate({ code }: { code: string }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) { setError("Enter the password."); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/share/${code}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      if (res.ok) { window.location.reload(); return; }
      setError(res.status === 429 ? "Too many attempts. Wait a few minutes and try again." : (await res.json().catch(() => null))?.error || "That password is not right.");
    } catch { setError("Could not check the password. Try again."); }
    setBusy(false);
  };
  return (
    <main className="flex min-h-screen items-start justify-center bg-background px-5 pt-24 text-foreground sm:items-center sm:pt-0">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold tracking-tight">These photos are protected</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">Ask the person who sent the link for the password.</p>
        <form onSubmit={submit} noValidate className="mt-8 space-y-5">
          <PasswordField fieldId="share-gate" label="Password" value={password} onChange={setPassword} error={error} autoFocus autoComplete="off" />
          <button type="submit" disabled={busy} aria-busy={busy} className={`${btnPrimary} w-full`}>{busy ? "Checking…" : "Open photos"}</button>
        </form>
      </div>
    </main>
  );
}
