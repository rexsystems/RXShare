import { useState } from "react";
import { useLoaderData, useRevalidator } from "react-router";
import { requirePage } from "~/.server/api";
import { getDuplicates, type DuplicateGroup } from "~/.server/library";
import { btnPrimary, btnSecondary } from "~/components/form";
import { Empty, PageHeader } from "~/components/photos/PageHeader";
import { toast } from "~/hooks/use-toast";
import { api, batch } from "~/lib/library-api";
import { countLabel, longDate, mediaUrl } from "~/lib/photos";
import { formatFileSize } from "~/lib/utils-format";
import { cn } from "~/lib/utils";

const PAGE = 30;

export async function loader({ request }: { request: Request }) {
  const { user } = await requirePage(request);
  const groups = await getDuplicates(user.id);
  const wasted = groups.reduce((n, g) => n + g.items.slice(1).reduce((m, i) => m + i.size, 0), 0);
  return { groups: groups.slice(0, PAGE), total: groups.length, wasted };
}

export const meta = () => [{ title: "Duplicates" }];

export default function DuplicatesPage() {
  const { groups, total, wasted } = useLoaderData<typeof loader>();
  return (
    <div className="space-y-6">
      <PageHeader title="Duplicates" hint={total > 0 ? `${countLabel(total, "group")} of photos that look the same, ${formatFileSize(wasted)} in extra copies. The best version is marked to keep. Nothing is deleted until you say so.` : undefined} />
      {total === 0 ? <Empty title="No duplicates">No two photos in your library look the same.</Empty> : (
        <>
          <ul className="space-y-8">{groups.map((g) => <li key={g.key}><Group group={g} /></li>)}</ul>
          {total > groups.length && <p className="text-sm text-muted-foreground">{countLabel(total - groups.length, "more group")} will appear as you go through these.</p>}
        </>
      )}
    </div>
  );
}

function Group({ group }: { group: DuplicateGroup }) {
  const [keep, setKeep] = useState(new Set([group.items[0].id]));
  const [busy, setBusy] = useState(false);
  const revalidator = useRevalidator();
  const extra = group.items.filter((i) => !keep.has(i.id));

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try { toast({ title: await work() }); revalidator.revalidate(); }
    catch (err: any) { toast({ title: "That did not work", description: err.message, variant: "destructive" }); setBusy(false); }
  };

  return (
    <article className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{longDate(group.items[0].takenAt)}</h2>
        <div className="flex gap-2">
          <button type="button" disabled={busy} className={cn(btnSecondary, "min-h-10 px-4")} onClick={() => run(async () => { await api("POST", "/api/duplicates", { ids: group.items.map((i) => i.id) }); return "Kept them all"; })}>Keep all</button>
          <button type="button" disabled={busy || extra.length === 0 || keep.size === 0} className={cn(btnPrimary, "min-h-10 px-4")}
            onClick={() => run(async () => { await batch("trash", extra.map((i) => i.id)); return `Moved ${countLabel(extra.length)} to trash`; })}>
            {extra.length ? `Move ${extra.length} to trash` : "Nothing to delete"}
          </button>
        </div>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {group.items.map((i) => {
          const kept = keep.has(i.id);
          return (
            <button key={i.id} type="button" aria-pressed={kept} onClick={() => setKeep((k) => { const n = new Set(k); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); return n; })}
              className="w-60 shrink-0 text-left">
              <span className={cn("relative flex h-44 items-center justify-center overflow-hidden rounded-lg border-2 bg-white/[0.04]", kept ? "border-primary" : "border-transparent")}>
                <img src={mediaUrl(i.id, "thumb")} alt={i.name} loading="lazy" className={cn("max-h-full max-w-full object-contain", !kept && "opacity-45")} />
                <span className={cn("absolute left-2 top-2 rounded px-2 py-0.5 text-xs font-semibold", kept ? "bg-primary text-primary-foreground" : "bg-black/70 text-white")}>{kept ? "Keep" : "Delete"}</span>
              </span>
              <span className="mt-1.5 block truncate text-sm">{i.name}</span>
              <span className="flex gap-3 text-xs tabular-nums text-muted-foreground"><span>{i.width} × {i.height}</span><span>{formatFileSize(i.size)}</span></span>
            </button>
          );
        })}
      </div>
    </article>
  );
}
