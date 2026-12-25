import { useEffect, useState } from "react";
import { Images, Plus } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { btnPrimary, controlClass } from "~/components/form";
import { toast } from "~/hooks/use-toast";
import { api, batch } from "~/lib/library-api";
import { countLabel, mediaUrl, type AlbumSummary } from "~/lib/photos";

/** Adds photos to an existing album or to a new one made on the spot. */
export function AlbumPicker({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const [albums, setAlbums] = useState<AlbumSummary[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { api<AlbumSummary[]>("GET", "/api/albums").then(setAlbums).catch(() => setAlbums([])); }, []);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try { toast({ title: await work() }); onDone(); }
    catch (err: any) { toast({ title: "Not added", description: err.message, variant: "destructive" }); setBusy(false); }
  };
  const add = (a: AlbumSummary) => run(async () => {
    const { count } = await batch("add_to_album", ids, { albumId: a.id });
    return count === 0 ? `Already in ${a.name}` : `Added ${countLabel(count)} to ${a.name}`;
  });
  const create = () => run(async () => {
    await api("POST", "/api/albums", { name, ids });
    return `Album ${name.trim()} created`;
  });

  const typed = name.trim().toLowerCase();
  const shown = (albums ?? []).filter((a) => a.name.toLowerCase().includes(typed));

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="z-[70] max-w-md">
        <DialogHeader>
          <DialogTitle>Add to album</DialogTitle>
          <DialogDescription>{countLabel(ids.length)} selected</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (typed) void create(); }} className="flex gap-2">
          <label htmlFor="album-name" className="sr-only">Find an album, or name a new one</label>
          <input id="album-name" autoFocus autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="Find an album, or name a new one" className={controlClass} />
          <button type="submit" disabled={!typed || busy} className={`${btnPrimary} shrink-0 gap-1.5 px-4`}><Plus className="size-4" aria-hidden />Create</button>
        </form>
        <ul className="-mx-2 max-h-80 min-h-20 overflow-y-auto">
          {shown.map((a) => (
            <li key={a.id}>
              <button type="button" disabled={busy} onClick={() => add(a)} className="flex w-full items-center gap-3 rounded-md p-2 text-left hover:bg-white/5 disabled:opacity-60">
                <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded bg-white/[0.06]">
                  {a.coverId ? <img src={mediaUrl(a.coverId, "thumb")} alt="" className="h-full w-full object-cover" /> : <Images className="size-5 text-muted-foreground" aria-hidden />}
                </span>
                <span className="min-w-0"><span className="block truncate text-sm font-medium">{a.name}</span><span className="block text-xs text-muted-foreground">{countLabel(a.count)}</span></span>
              </button>
            </li>
          ))}
          {albums && shown.length === 0 && <li className="p-2 text-sm text-muted-foreground">{typed ? `No album called "${name.trim()}" yet. Create it with the button above.` : "No albums yet. Name the first one above."}</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

