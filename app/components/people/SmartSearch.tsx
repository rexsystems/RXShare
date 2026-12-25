import { useCallback, useEffect, useRef, useState } from "react";
import { linkClass } from "~/components/form";
import { api } from "~/lib/library-api";
import { countLabel, type Person, type SmartSearchStatus } from "~/lib/photos";
import { formatFileSize } from "~/lib/utils-format";
import { Switch } from "~/components/ui/switch";
import { toast } from "~/hooks/use-toast";

/** Status and people, asked for again while the server is still downloading or reading photos */
export function useSmartSearch(initial: { status: SmartSearchStatus; people: Person[] }) {
  const [data, setData] = useState(initial);
  useEffect(() => setData(initial), [initial]);
  const refresh = useCallback(async () => setData(await api<typeof initial>("GET", "/api/people")), []);
  const { status } = data;
  const working = status.on && status.models.phase !== "failed" && (status.models.phase !== "ready" || status.remaining.vectors + status.remaining.faces > 0);
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") latest.current().catch(() => {}); }, 3000);
    return () => clearInterval(timer);
  }, [working]);
  return { ...data, working, refresh };
}

export const NOT_INSTALLED = "The Docker image includes the models this needs. For other installations, the README says how to add them.";

/** What the server is busy with, for as long as it is */
export function SmartSearchProgress({ status, total, onRetry }: { status: SmartSearchStatus; total: number; onRetry?: () => void }) {
  if (!status.on) return null;
  const { models, remaining } = status;
  if (models.phase === "failed") {
    return (
      <div role="status" className="max-w-prose space-y-2 text-sm">
        <p className="text-red-300">The models for this cannot be used: {models.error}.</p>
        {onRetry && <button type="button" onClick={onRetry} className={linkClass}>Try again</button>}
      </div>
    );
  }
  const loading = models.phase !== "ready";
  const left = Math.max(remaining.vectors, remaining.faces);
  if (!loading && left === 0) return null;
  const share = loading ? models.done / Math.max(models.total, 1) : 1 - left / Math.max(total, left);
  return (
    <div className="max-w-md space-y-2">
      <p role="status" className="text-sm text-muted-foreground">
        {loading ? models.total ? `Getting the models ready: ${formatFileSize(models.done)} of ${formatFileSize(models.total)}` : "Getting the models ready" : `Reading your photos: ${countLabel(left, "photo")} to go. You can close this page.`}
      </p>
      <div role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} className="h-1 overflow-hidden rounded-sm bg-white/10">
        <div className="h-full bg-primary transition-[width]" style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

/** Admin switch for the whole server */
export function SmartSearchSwitch() {
  const [status, setStatus] = useState<SmartSearchStatus | null>(null);
  const load = useCallback(() => api<{ status: SmartSearchStatus }>("GET", "/api/people").then((d) => setStatus(d.status)).catch(() => {}), []);
  const downloading = status?.on && status.models.phase === "downloading";
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [downloading, load]);
  if (!status) return null;

  const set = async (on: boolean) => {
    try { await api("POST", "/api/people", { action: on ? "enable" : "disable" }); await load(); }
    catch (err: any) { toast({ title: "Not changed", description: err.message, variant: "destructive" }); }
  };
  return (
    <div className="space-y-3 rounded-md border border-border bg-card p-5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">Smart search and People</p>
          <p className="mt-0.5 max-w-[70ch] text-xs text-muted-foreground">
            {!status.supported ? "The models do not run on this system. They need 64-bit Linux (as in the Docker image), Windows or an Apple silicon Mac."
              : !status.available ? NOT_INSTALLED
                : "Search by what a photo shows, and group photos by who is in them. Runs on this server only, and needs about 500 MB of memory while it reads photos. Each user decides whether faces are looked for in theirs."}
          </p>
        </div>
        <Switch aria-label="Smart search and People enabled" checked={status.on} disabled={!status.supported || (!status.available && !status.on)} onCheckedChange={set} />
      </div>
      {status.on && status.models.phase !== "ready" && <SmartSearchProgress status={status} total={0} onRetry={() => set(true)} />}
    </div>
  );
}
