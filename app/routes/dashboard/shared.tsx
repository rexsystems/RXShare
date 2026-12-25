import { useLoaderData, useOutletContext, useRevalidator } from "react-router";
import { Copy, ExternalLink, Images, Trash2 } from "lucide-react";
import { requirePage } from "~/.server/api";
import { getShares } from "~/.server/library";
import { btnSecondary } from "~/components/form";
import { Empty, PageHeader } from "~/components/photos/PageHeader";
import { shareUrl } from "~/components/photos/ShareDialog";
import { toast } from "~/hooks/use-toast";
import { api, copyText } from "~/lib/library-api";
import { countLabel, dateRange, mediaUrl, type ShareSummary } from "~/lib/photos";
import { cn } from "~/lib/utils";

export async function loader({ request }: { request: Request }) {
  const { user } = await requirePage(request);
  return { shares: await getShares(user.id), now: new Date().toISOString() };
}

export const meta = () => [{ title: "Shared links" }];



export default function SharedPage() {
  const { shares, now } = useLoaderData<typeof loader>();
  const { systemSettings } = useOutletContext<any>();
  const revalidator = useRevalidator();

  const copy = async (s: ShareSummary) => toast((await copyText(shareUrl(s.code, systemSettings?.base_url))) ? { title: "Link copied" } : { title: "The browser did not allow copying" });
  const revoke = async (s: ShareSummary) => {
    if (!window.confirm(`Turn off the link to "${s.title}"? Anyone who has it loses access. The photos stay.`)) return;
    try { await api("DELETE", "/api/shares", { id: s.id }); toast({ title: "Link turned off" }); revalidator.revalidate(); }
    catch (err: any) { toast({ title: "Link still on", description: err.message, variant: "destructive" }); }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title="Shared links" />
      {shares.length === 0 ? <Empty title="Nothing shared">Open an album or select photos, then press Share to create a link.</Empty> : (
        <ul className="divide-y divide-border border-y border-border">
          {shares.map((s) => {
            const expired = !!s.expiresAt && s.expiresAt < now;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                <span className={cn("flex size-16 shrink-0 items-center justify-center overflow-hidden rounded bg-white/[0.05]", expired && "opacity-50")}>
                  {s.coverId ? <img src={mediaUrl(s.coverId, "thumb")} alt="" className="h-full w-full object-cover" /> : <Images className="size-6 text-muted-foreground" aria-hidden />}
                </span>
                <div className="min-w-0 flex-1 basis-56">
                  <p className="truncate font-medium">{s.title}</p>
                  <p className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
                    <span>{countLabel(s.count)}</span><span>{countLabel(s.views, "visit")}</span>
                    {s.hasPassword && <span>Password</span>}
                    {!s.allowDownload && <span>View only</span>}
                    {s.expiresAt && <span className={cn(expired && "text-red-300")}>{expired ? "Expired" : "Expires"} {dateRange(s.expiresAt, s.expiresAt)}</span>}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => copy(s)} className={cn(btnSecondary, "gap-2 px-4")}><Copy className="size-4" aria-hidden />Copy</button>
                  <a href={`/share/${s.code}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${s.title}`} title="Open" className={cn(btnSecondary, "w-11 px-0")}><ExternalLink className="size-4" aria-hidden /></a>
                  <button type="button" onClick={() => revoke(s)} aria-label={`Turn off the link to ${s.title}`} title="Turn off" className={cn(btnSecondary, "w-11 px-0")}><Trash2 className="size-4" aria-hidden /></button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
