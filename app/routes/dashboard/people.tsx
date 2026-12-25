import { useState } from "react";
import { Link, useLoaderData, useOutletContext, useRevalidator } from "react-router";
import { EllipsisVertical, Eye, Merge, ScanFace, Trash2, X } from "lucide-react";
import { smartStatus } from "~/.server/ai/indexer";
import { getPeople } from "~/.server/ai/people";
import { requirePage } from "~/.server/api";
import { isAdmin } from "~/.server/auth";
import { queryOne } from "~/.server/db";
import { btnPrimary, btnSecondary } from "~/components/form";
import { NamePerson } from "~/components/people/NamePerson";
import { NOT_INSTALLED, SmartSearchProgress, useSmartSearch } from "~/components/people/SmartSearch";
import { Empty, PageHeader } from "~/components/photos/PageHeader";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { useUploadTarget } from "~/components/upload/UploadProvider";
import { toast } from "~/hooks/use-toast";
import { api } from "~/lib/library-api";
import { countLabel, faceUrl, type Person } from "~/lib/photos";
import { cn } from "~/lib/utils";

export async function loader({ request }: { request: Request }) {
  const { user } = await requirePage(request);
  const hidden = new URL(request.url).searchParams.get("hidden") === "1";
  const status = await smartStatus(user.id);
  const ready = status.on && status.findPeople;
  const total = Number((await queryOne<any>("SELECT COUNT(*) AS n FROM uploads WHERE user_id = ? AND media_kind IS NOT NULL AND thumbnail_path IS NOT NULL AND deleted_at IS NULL", [user.id]))?.n ?? 0);
  return { hidden, total, admin: await isAdmin(user.id), hiddenCount: ready ? (await getPeople(user.id, true)).length : 0, data: { status, people: ready ? await getPeople(user.id, hidden) : [] } };
}

export const meta = () => [{ title: "People" }];

export default function PeoplePage() {
  const { data, total, admin, hidden, hiddenCount } = useLoaderData<typeof loader>();
  const { revalidate } = useRevalidator();
  const { status, people, refresh } = useSmartSearch(data);
  const { systemSettings } = useOutletContext<any>();
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [naming, setNaming] = useState<Person | null>(null);
  useUploadTarget({ label: "Photos", media: true });

  const run = async (body: object, failed: string) => {
    setBusy(true);
    try { await api("POST", "/api/people", body); await refresh(); void revalidate(); return true; }
    catch (err: any) { toast({ title: failed, description: err.message, variant: "destructive" }); return false; }
    finally { setBusy(false); }
  };
  const start = async () => {
    if (!status.on && !await run({ action: "enable" }, "Could not turn it on")) return;
    await run({ action: "find", on: true }, "Could not turn it on");
  };
  const stop = async () => {
    if (window.confirm("Stop finding people? All face data and the names you gave are deleted. Your photos stay.")) await run({ action: "find", on: false }, "Could not turn it off");
  };
  const merge = async () => {
    const chosen = people.filter((p) => picked!.includes(p.id));
    const into = chosen.find((p) => p.name) ?? chosen[0];
    if (await run({ action: "merge", into: into.id, ids: chosen.map((p) => p.id) }, "Not merged")) setPicked(null);
  };

  if (!status.supported) {
    return <><PageHeader title="People" /><Empty title="Not available on this server">Finding people needs 64-bit Linux (as in the Docker image), Windows or an Apple silicon Mac.</Empty></>;
  }
  if (!status.on && !admin) {
    return <><PageHeader title="People" /><Empty title="People is off">Whoever runs {systemSettings?.site_name || "this server"} can turn it on. It then sorts your photos by who is in them.</Empty></>;
  }
  if (!status.on && !status.available) {
    return <><PageHeader title="People" /><Empty title="One step left">{NOT_INSTALLED}</Empty></>;
  }
  if (!status.on || !status.findPeople) {
    const minutes = Math.max(1, Math.round((total * 0.5) / 60));
    return (
      <>
        <PageHeader title="People" />
        <div className="flex min-h-[50vh] items-center justify-center py-10">
          <div className="max-w-lg space-y-5">
            <ScanFace className="size-10 text-primary" strokeWidth={1.5} aria-hidden />
            <h2 className="text-2xl font-semibold tracking-tight">See your photos by who is in them</h2>
            <div className="space-y-3 text-sm text-muted-foreground">
              <p>RXShare finds the faces in your photos and groups the ones that belong together. You add the names, and searching for a name works from then on.</p>
              <p>All of it happens on this server, and only you see your people. Turning it off again deletes the face data.</p>
              {!status.on && <p>This also turns on search by what a photo shows, such as "dog on the beach", for everyone here. {total > 0 && `The server reads your ${countLabel(total, "photo")} in the background, in roughly ${countLabel(minutes, "minute")}. `}It needs about 500 MB of free memory while it works.</p>}
            </div>
            <button type="button" className={btnPrimary} disabled={busy} onClick={start}>Find people in my photos</button>
          </div>
        </div>
      </>
    );
  }

  const toggle = (id: string) => setPicked((p) => (p!.includes(id) ? p!.filter((x) => x !== id) : [...p!, id]));
  const named = people.filter((p) => p.name);
  const unnamed = people.filter((p) => !p.name);

  return (
    <div className="space-y-6">
      <PageHeader title={hidden ? "Hidden people" : "People"}>
        {picked ? (
          <>
            <button type="button" className={cn(btnPrimary, "px-4")} disabled={busy || picked.length < 2} onClick={merge}>{picked.length < 2 ? "Select two or more" : `Merge ${picked.length}`}</button>
            <button type="button" className={cn(btnSecondary, "gap-2 px-4")} onClick={() => setPicked(null)}><X className="size-4" aria-hidden />Cancel</button>
          </>
        ) : hidden ? <Link to="/dashboard/people" className={btnSecondary}>Back to People</Link> : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><button type="button" aria-label="People options" className={cn(btnSecondary, "w-11 px-0")}><EllipsisVertical className="size-4" aria-hidden /></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {people.length > 1 && <DropdownMenuItem onClick={() => setPicked([])}><Merge aria-hidden />Merge the same person</DropdownMenuItem>}
              {hiddenCount > 0 && <DropdownMenuItem asChild><Link to="?hidden=1"><Eye aria-hidden />Hidden people</Link></DropdownMenuItem>}
              <DropdownMenuItem onClick={stop} className="text-red-400 focus:text-red-300"><Trash2 aria-hidden />Stop finding people</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageHeader>
      <SmartSearchProgress status={status} total={total} onRetry={admin ? () => { void run({ action: "enable" }, "Could not try again"); } : undefined} />
      {people.length === 0 && !hidden && status.models.phase === "ready" && status.remaining.faces === 0 && (
        <Empty title="Nobody yet">People show up here once they are in three of your photos.</Empty>
      )}
      {named.length > 0 && <Faces people={named} picked={picked} onPick={toggle} onName={setNaming} />}
      {unnamed.length > 0 && (
        <section className="space-y-4">
          {named.length > 0 && <h2 className="text-lg font-semibold tracking-tight">Who are they?</h2>}
          <Faces people={unnamed} picked={picked} onPick={toggle} onName={setNaming} />
        </section>
      )}
      {naming && <NamePerson person={naming} onClose={() => setNaming(null)} onDone={() => { setNaming(null); void refresh(); }} />}
    </div>
  );
}

function Faces({ people, picked, onPick, onName }: { people: Person[]; picked: string[] | null; onPick: (id: string) => void; onName: (p: Person) => void }) {
  return (
    <ul className="grid grid-cols-3 gap-x-4 gap-y-7 sm:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]">
      {people.map((p) => {
        const on = picked?.includes(p.id);
        const label = p.name ?? "Unnamed person";
        const face = <img src={faceUrl(p.faceId)} alt="" loading="lazy" className={cn("aspect-square w-full rounded-full bg-white/[0.05] object-cover transition-opacity group-hover:opacity-85", on && "outline-3 outline-offset-3 outline-primary")} />;
        return (
          <li key={p.id} className="min-w-0 text-center">
            {picked
              ? <button type="button" aria-pressed={on} aria-label={`Select ${label}`} onClick={() => onPick(p.id)} className="group block w-full rounded-full">{face}</button>
              : <Link to={`/dashboard/people/${p.id}`} aria-label={`Photos of ${label}`} className="group block rounded-full">{face}</Link>}
            {p.name || picked
              ? <p className="mt-3 truncate text-sm font-semibold">{p.name ?? <span className="font-normal text-muted-foreground">No name</span>}</p>
              : <button type="button" onClick={() => onName(p)} className="mt-1.5 min-h-9 text-sm font-medium text-primary hover:underline">Add a name</button>}
            <p className="text-xs text-muted-foreground">{countLabel(p.count, "photo")}</p>
          </li>
        );
      })}
    </ul>
  );
}
