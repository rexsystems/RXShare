import { useState } from "react";
import { Link, useLoaderData, useNavigate } from "react-router";
import { Images, Plus, Share2 } from "lucide-react";
import { requirePage } from "~/.server/api";
import { getAlbums } from "~/.server/library";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { btnPrimary, btnSecondary, TextField } from "~/components/form";
import { Empty, PageHeader } from "~/components/photos/PageHeader";
import { hashToImage } from "~/components/photos/thumbhash";
import { useUploadTarget } from "~/components/upload/UploadProvider";
import { toast } from "~/hooks/use-toast";
import { api } from "~/lib/library-api";
import { countLabel, dateRange, mediaUrl } from "~/lib/photos";

export async function loader({ request }: { request: Request }) {
  const { user } = await requirePage(request);
  return { albums: await getAlbums(user.id) };
}

export const meta = () => [{ title: "Albums" }];

export default function AlbumsPage() {
  const { albums } = useLoaderData<typeof loader>();
  const [creating, setCreating] = useState(false);
  useUploadTarget({ label: "Photos", media: true });
  const create = <button type="button" className={`${btnPrimary} gap-2 px-4`} onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden />New album</button>;

  return (
    <div className="space-y-6">
      <PageHeader title="Albums">{albums.length > 0 && create}</PageHeader>
      {albums.length === 0 ? (
        <Empty title="No albums yet" action={create}>Group a trip, a party or a project, then share it with one link.</Empty>
      ) : (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {albums.map((a) => (
            <li key={a.id}>
              <Link to={`/dashboard/albums/${a.id}`} className="group block rounded-lg">
                <span className="relative flex aspect-square items-center justify-center overflow-hidden rounded-lg bg-white/[0.05] bg-cover" style={{ backgroundImage: a.coverHash ? `url(${hashToImage(a.coverHash)})` : undefined }}>
                  {a.coverId
                    ? <img src={mediaUrl(a.coverId, "thumb")} alt="" loading="lazy" className="h-full w-full object-cover transition-opacity group-hover:opacity-85" />
                    : <Images className="size-9 text-muted-foreground" aria-hidden />}
                  {a.shared && <span title="Shared with a link" className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-full bg-black/60 text-white"><Share2 className="size-3.5" aria-label="Shared" /></span>}
                </span>
                <span className="mt-2.5 block truncate text-sm font-semibold">{a.name}</span>
                <span className="block text-xs text-muted-foreground">{countLabel(a.count)}</span>
                {a.from && <span className="block truncate text-xs text-muted-foreground">{dateRange(a.from, a.to)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && <NewAlbum onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewAlbum({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { navigate(`/dashboard/albums/${(await api<{ id: string }>("POST", "/api/albums", { name })).id}`); }
    catch (err: any) { toast({ title: "Album not created", description: err.message, variant: "destructive" }); setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>New album</DialogTitle><DialogDescription className="sr-only">Name the album.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          <TextField fieldId="new-album" label="Name" value={name} onChange={setName} autoFocus autoComplete="off" maxLength={120} />
          <div className="flex justify-end gap-2">
            <button type="button" className={btnSecondary} onClick={onClose}>Cancel</button>
            <button type="submit" className={btnPrimary} disabled={!name.trim() || busy}>Create album</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
