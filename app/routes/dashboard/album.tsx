import { useMemo, useState } from "react";
import { Link, useLoaderData, useNavigate, useOutletContext, useRevalidator } from "react-router";
import { ArrowLeft, Download, EllipsisVertical, Images, Pencil, Play, Share2, Trash2 } from "lucide-react";
import { requirePage } from "~/.server/api";
import { queryOne } from "~/.server/db";
import { getBuckets } from "~/.server/library";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { btnPrimary, btnSecondary, TextAreaField, TextField } from "~/components/form";
import { Empty } from "~/components/photos/PageHeader";
import { PhotoBrowser } from "~/components/photos/PhotoBrowser";
import { ShareDialog } from "~/components/photos/ShareDialog";
import { UploadButton } from "~/components/upload/UploadButton";
import { useUploadTarget } from "~/components/upload/UploadProvider";
import { toast } from "~/hooks/use-toast";
import { api, saveUrl } from "~/lib/library-api";
import { countLabel, dateRange } from "~/lib/photos";
import { cn } from "~/lib/utils";

export async function loader({ request, params }: { request: Request; params: { id: string } }) {
  const { user } = await requirePage(request);
  const album = await queryOne<any>("SELECT id, name, description FROM albums WHERE id = ? AND user_id = ?", [params.id, user.id]);
  if (!album) throw new Response("Not Found", { status: 404 });
  const query = new URLSearchParams({ view: "album", album: album.id });
  const range = await queryOne<any>(
    "SELECT MIN(u.taken_at) AS first, MAX(u.taken_at) AS last FROM album_uploads au JOIN uploads u ON u.id = au.upload_id WHERE au.album_id = ? AND u.deleted_at IS NULL", [album.id]
  );
  return { album, query: query.toString(), buckets: await getBuckets(user.id, query), from: range?.first ?? null, to: range?.last ?? null };
}

export const meta = ({ loaderData }: any) => [{ title: loaderData?.album?.name ?? "Album" }];

export default function AlbumPage() {
  const { album, query, buckets, from, to } = useLoaderData<typeof loader>();
  const { systemSettings, features } = useOutletContext<any>();
  const revalidator = useRevalidator();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"share" | "edit" | null>(null);
  const [slideshow, setSlideshow] = useState({ requested: 0 });
  const target = { label: album.name, media: true, album: { id: album.id, name: album.name } };
  useUploadTarget(target);
  const source = useMemo(() => ({ type: "api" as const, query, buckets }), [query, buckets]);
  const count = buckets.reduce((n, b) => n + b.count, 0);

  const remove = async () => {
    if (!window.confirm(`Delete the album "${album.name}"? Its photos stay in your library, and its shared links stop working.`)) return;
    try { await api("DELETE", "/api/albums", { id: album.id }); toast({ title: `Album ${album.name} deleted` }); navigate("/dashboard/albums"); }
    catch (err: any) { toast({ title: "Album not deleted", description: err.message, variant: "destructive" }); }
  };
  const choose = <Link to={`/dashboard/photos?addTo=${album.id}`} className={cn(btnSecondary, "gap-2 px-4")}><Images className="size-4" aria-hidden />Choose from Photos</Link>;

  return (
    <div className="space-y-4">
      <Link to="/dashboard/albums" className="-ml-1 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden />Albums</Link>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <h1 className="break-words text-3xl font-semibold tracking-tight sm:text-4xl">{album.name}</h1>
          {count > 0 && <p className="mt-1.5 flex flex-wrap gap-x-4 text-sm text-muted-foreground"><span>{countLabel(count)}</span><span>{dateRange(from, to)}</span></p>}
          {album.description && <p className="mt-2 max-w-prose whitespace-pre-line text-sm">{album.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {count > 0 && <button type="button" className={cn(btnPrimary, "gap-2 px-4")} onClick={() => setDialog("share")}><Share2 className="size-4" aria-hidden />Share</button>}
          {count > 0 && choose}
          {count > 0 && <UploadButton target={target} className="border border-[var(--control-border)] bg-transparent font-medium text-foreground hover:bg-white/5" />}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><button type="button" aria-label="Album options" className={cn(btnSecondary, "w-11 px-0")}><EllipsisVertical className="size-4" aria-hidden /></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              {count > 1 && <DropdownMenuItem onClick={() => setSlideshow({ requested: slideshow.requested + 1 })}><Play aria-hidden />Play slideshow</DropdownMenuItem>}
              {count > 0 && <DropdownMenuItem onClick={() => saveUrl(`/api/albums/${album.id}/download`)}><Download aria-hidden />Download all</DropdownMenuItem>}
              <DropdownMenuItem onClick={() => setDialog("edit")}><Pencil aria-hidden />Edit name and description</DropdownMenuItem>
              <DropdownMenuItem onClick={remove} className="text-red-400 focus:text-red-300"><Trash2 aria-hidden />Delete album</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <PhotoBrowser
        source={source} view="album" album={album} baseUrl={systemSettings?.base_url} showMap={features.photo_map} slideshow={slideshow} onChanged={() => revalidator.revalidate()}
        empty={<Empty title="This album is empty" action={<div className="flex flex-wrap justify-center gap-2"><UploadButton target={target} label="Upload photos" />{choose}</div>}>Drop photos here, or pick some that are already in your library.</Empty>}
      />
      {dialog === "share" && <ShareDialog album={album} baseUrl={systemSettings?.base_url} onClose={() => setDialog(null)} />}
      {dialog === "edit" && <EditAlbum album={album} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); revalidator.revalidate(); }} />}
    </div>
  );
}

function EditAlbum({ album, onClose, onSaved }: { album: any; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(album.name);
  const [description, setDescription] = useState(album.description ?? "");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("PATCH", "/api/albums", { id: album.id, name, description }); onSaved(); }
    catch (err: any) { toast({ title: "Album not saved", description: err.message, variant: "destructive" }); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Edit album</DialogTitle><DialogDescription className="sr-only">Change the name and description.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-5">
          <TextField fieldId="album-edit-name" label="Name" value={name} onChange={setName} autoFocus autoComplete="off" maxLength={120} />
          <TextAreaField fieldId="album-edit-description" label="Description" optional value={description} onChange={setDescription} hint="Visitors with a shared link see this too." />
          <div className="flex justify-end gap-2">
            <button type="button" className={btnSecondary} onClick={onClose}>Cancel</button>
            <button type="submit" className={btnPrimary} disabled={!name.trim()}>Save album</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
