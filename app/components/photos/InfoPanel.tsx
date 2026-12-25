import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Aperture, CalendarDays, HardDrive, Images, Lock, MapPin, Pencil, ScanFace, X } from "lucide-react";
import { toast } from "~/hooks/use-toast";
import { api, batch } from "~/lib/library-api";
import { clockTime, faceUrl, formatDuration, longDate, type Asset, type AssetDetails } from "~/lib/photos";
import { formatFileSize } from "~/lib/utils-format";
import { controlClass, linkClass } from "~/components/form";
import { MapView } from "./MapView";

interface InfoPanelProps {
  asset: Asset;
  share?: string;
  editable: boolean;
  showMap: boolean;
  onClose: () => void;
  onDateChange: (takenAt: string) => void;
}

const shutter = (s: number) => (s >= 0.4 ? `${Math.round(s * 10) / 10} s` : `1/${Math.round(1 / s)} s`);

function Row({ icon: Icon, children }: { icon: typeof X; children: React.ReactNode }) {
  return (
    <div className="flex gap-4">
      <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">{children}</div>
    </div>
  );
}

export function InfoPanel({ asset, share, editable, showMap, onClose, onDateChange }: InfoPanelProps) {
  const [info, setInfo] = useState<AssetDetails | null>(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState("");
  const [editDate, setEditDate] = useState(false);

  useEffect(() => {
    let stop = false;
    setFailed(false);
    setEditDate(false);
    api<AssetDetails>("GET", share ? `/api/share/${share}?asset=${asset.id}` : `/api/library/asset?id=${asset.id}`)
      .then((d) => { if (!stop) { setInfo(d); setNote(d.description ?? ""); } })
      .catch(() => { if (!stop) setFailed(true); });
    return () => { stop = true; };
  }, [asset.id, share]);

  const points = useMemo(() => (info?.latitude != null && info.longitude != null ? [{ id: info.id, lat: info.latitude, lon: info.longitude }] : []), [info]);

  const saveNote = async () => {
    if (!info || note.trim() === (info.description ?? "")) return;
    try {
      await api("PATCH", `/api/uploads/${info.id}`, { description: note.trim() || null });
      setInfo({ ...info, description: note.trim() || null });
    } catch (err: any) { toast({ title: "Description not saved", description: err.message, variant: "destructive" }); }
  };

  const saveDate = async (value: string) => {
    if (!info || !value) return;
    const takenAt = value.length === 16 ? `${value}:00` : value;
    try {
      await batch("date", [info.id], { takenAt });
      setInfo({ ...info, takenAt });
      setEditDate(false);
      onDateChange(takenAt);
    } catch (err: any) { toast({ title: "Date not changed", description: err.message, variant: "destructive" }); }
  };

  const ready = info?.id === asset.id ? info : null;
  const exposure = ready && [ready.fNumber && `ƒ/${Math.round(ready.fNumber * 10) / 10}`, ready.exposure && shutter(ready.exposure), ready.focalLength && `${Math.round(ready.focalLength * 10) / 10} mm`, ready.iso && `ISO ${ready.iso}`].filter(Boolean) as string[];

  return (
    <aside aria-label="Details" className="absolute inset-0 z-20 flex flex-col overflow-y-auto bg-background lg:static lg:w-[360px] lg:shrink-0 lg:border-l lg:border-border">
      <div className="flex items-center justify-between px-5 py-3">
        <h2 className="text-base font-semibold">Details</h2>
        <button type="button" onClick={onClose} aria-label="Close details" className="flex size-10 items-center justify-center rounded-md hover:bg-white/10"><X className="size-5" aria-hidden /></button>
      </div>
      {failed && <p className="px-5 text-sm text-muted-foreground">Details could not be loaded.</p>}
      {ready && (
        <div className="space-y-6 px-5 pb-8 pt-1">
          {editable ? (
            <div>
              <label htmlFor="asset-note" className="sr-only">Description</label>
              <textarea
                id="asset-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote}
                placeholder="Add a description" className={`${controlClass} resize-none`}
              />
            </div>
          ) : ready.description && <p className="text-sm">{ready.description}</p>}

          <Row icon={CalendarDays}>
            {editDate ? (
              <form onSubmit={(e) => { e.preventDefault(); void saveDate(new FormData(e.currentTarget).get("date") as string); }} className="space-y-2">
                <label htmlFor="asset-date" className="sr-only">Date taken</label>
                <input id="asset-date" name="date" type="datetime-local" defaultValue={ready.takenAt.slice(0, 16)} required className={controlClass} />
                <button type="submit" className={linkClass}>Save date</button>
              </form>
            ) : (
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-medium">{longDate(ready.takenAt)}</p><p className="text-muted-foreground">{clockTime(ready.takenAt)}</p></div>
                {editable && <button type="button" onClick={() => setEditDate(true)} aria-label="Change date" className="flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-white/10"><Pencil className="size-4" aria-hidden /></button>}
              </div>
            )}
          </Row>

          {(ready.camera || exposure!.length > 0) && (
            <Row icon={Aperture}>
              {ready.camera && <p className="font-medium">{ready.camera}</p>}
              {ready.lens && <p className="text-muted-foreground">{ready.lens}</p>}
              {exposure!.length > 0 && <p className="mt-1 flex flex-wrap gap-x-4 tabular-nums text-muted-foreground">{exposure!.map((e) => <span key={e}>{e}</span>)}</p>}
            </Row>
          )}

          <Row icon={HardDrive}>
            <p className="break-all font-medium">{ready.name}</p>
            <p className="flex flex-wrap gap-x-4 tabular-nums text-muted-foreground">
              {ready.width && ready.height && <span>{ready.width} × {ready.height}</span>}
              {ready.duration && <span>{formatDuration(ready.duration)}</span>}
              <span>{formatFileSize(ready.size)}</span>
            </p>
          </Row>

          {editable && (
            <Row icon={Lock}>
              <p className="font-medium">{ready.isPublic ? "Anyone with the link" : "Only you"}</p>
              <p className="text-muted-foreground">{ready.isPublic ? <a href={`/v/${ready.fileName}`} target="_blank" rel="noopener noreferrer" className={linkClass}>Open its public page</a> : "Visible to others only through links you share."}</p>
            </Row>
          )}

          {!!ready.people?.length && (
            <Row icon={ScanFace}>
              <ul className="flex flex-wrap gap-x-4 gap-y-3">
                {ready.people.map((p) => (
                  <li key={p.faceId}>
                    <Link to={`/dashboard/people/${p.id}`} className="block w-16 rounded-md text-center">
                      <img src={faceUrl(p.faceId)} alt="" width={56} height={56} className="mx-auto size-14 rounded-full object-cover" />
                      <span className="mt-1 block truncate text-xs">{p.name ?? <span className="text-primary">Add a name</span>}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Row>
          )}

          {ready.albums.length > 0 && (
            <Row icon={Images}>
              <ul className="space-y-1">{ready.albums.map((a) => <li key={a.id}><Link to={`/dashboard/albums/${a.id}`} className={linkClass}>{a.name}</Link></li>)}</ul>
            </Row>
          )}

          {(ready.city || points.length > 0) && (
            <Row icon={MapPin}>
              {ready.city && <p className="font-medium">{ready.city}</p>}
              <p className="text-muted-foreground">{ready.country}</p>
              {!ready.city && points[0] && <p className="tabular-nums">{points[0].lat.toFixed(4)}, {points[0].lon.toFixed(4)}</p>}
            </Row>
          )}
          {showMap && points.length > 0 && <MapView points={points} pin className="h-48 w-full overflow-hidden rounded-lg border border-border" />}
        </div>
      )}
    </aside>
  );
}
