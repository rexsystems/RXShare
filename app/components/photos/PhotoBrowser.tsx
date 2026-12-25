import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { ToastAction } from "~/components/ui/toast";
import { VIEW_HASH } from "~/hooks/use-back-to-close";
import { toast } from "~/hooks/use-toast";
import { api, batch, downloadZip, saveUrl } from "~/lib/library-api";
import { countLabel, mediaUrl, type Asset, type AssetDetails, type LibraryView } from "~/lib/photos";
import { useUploads } from "~/components/upload/UploadProvider";
import { AlbumPicker } from "./AlbumPicker";
import { SelectionBar, type SelectionAction } from "./SelectionBar";
import { ShareDialog } from "./ShareDialog";
import { Timeline } from "./Timeline";
import { useTimeline, type TimelineSource } from "./useTimeline";
import { Viewer } from "./Viewer";

interface PhotoBrowserProps {
  source: TimelineSource;
  view: LibraryView;
  album?: { id: string; name: string };
  person?: { id: string; name: string | null };
  /** choosing photos to put into this album */
  pickFor?: { id: string; name: string };
  onPicked?: () => void;
  baseUrl?: string | null;
  showMap?: boolean;
  empty: ReactNode;
  /** the parent's own numbers (album size, cover) went out of date */
  onChanged?: () => void;
  slideshow?: { requested: number };
}

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
const failed = (title: string, e: unknown) => toast({ title, description: message(e), variant: "destructive" });

/** Timeline, selection, viewer and every action on photos. All library pages are this with a different source. */
export function PhotoBrowser({ source, view, album, person, pickFor, onPicked, baseUrl, showMap, empty, onChanged, slideshow }: PhotoBrowserProps) {
  const data = useTimeline(source);
  const { loaded, load, neighbor, patch, remove, refresh } = data;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "album" | "share"; ids: string[] } | null>(null);
  const [autoPlay, setAutoPlay] = useState(false);
  const anchor = useRef<string | null>(null);
  const list = useRef(loaded);
  list.current = loaded;

  // Newly uploaded photos appear without a reload
  const { finished } = useUploads();
  const seen = useRef(finished);
  useEffect(() => {
    if (seen.current === finished) return;
    seen.current = finished;
    void refresh();
    onChanged?.();
  }, [finished, refresh, onChanged]);

  // ---- The open photo lives in the address (#id), so Back closes it and a reload brings it back
  const navigate = useNavigate();
  const { hash } = useLocation();
  const openId = hash === VIEW_HASH ? "" : hash.slice(1);
  const pushed = useRef(false);
  const [opened, setOpened] = useState<Asset | null>(null);
  const live = openId ? loaded.find((a) => a.id === openId) ?? (opened?.id === openId ? opened : null) : null;

  const goTo = useCallback((id: string, replace: boolean) => navigate({ hash: id }, { replace, preventScrollReset: true }), [navigate]);
  const open = useCallback((asset: Asset) => { pushed.current = true; setOpened(asset); goTo(asset.id, false); }, [goTo]);
  const show = useCallback((asset: Asset) => { setOpened(asset); goTo(asset.id, true); }, [goTo]);
  const close = useCallback(() => {
    setAutoPlay(false);
    if (pushed.current) navigate(-1); else goTo("", true);
    pushed.current = false;
  }, [navigate, goTo]);

  useEffect(() => {
    if (!openId || live) return;
    let stop = false;
    // Opened from a bookmark or after a reload: find out which month it is in and load that
    api<AssetDetails>("GET", `/api/library/asset?id=${encodeURIComponent(openId)}`)
      .then((d) => load(d.takenAt.slice(0, 7)))
      .then((assets) => { if (!stop && !assets.some((a) => a.id === openId)) goTo("", true); })
      .catch(() => { if (!stop) goTo("", true); });
    return () => { stop = true; };
  }, [openId, live, load, goTo]);

  const requested = useRef(slideshow?.requested ?? 0);
  useEffect(() => {
    if (!slideshow || slideshow.requested === requested.current) return;
    requested.current = slideshow.requested;
    const first = data.buckets[0];
    if (first) void load(first.month).then((assets) => { if (assets[0]) { setAutoPlay(true); open(assets[0]); } });
  }, [slideshow, data.buckets, load, open]);

  // ---- Selection
  const toggle = useCallback((asset: Asset, range: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const from = range && anchor.current ? list.current.findIndex((a) => a.id === anchor.current) : -1;
      const to = list.current.findIndex((a) => a.id === asset.id);
      if (from >= 0 && to >= 0) for (const a of list.current.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(a.id);
      else if (next.has(asset.id)) next.delete(asset.id);
      else next.add(asset.id);
      return next;
    });
    anchor.current = asset.id;
  }, []);
  const toggleMany = useCallback((assets: Asset[], on: boolean) => {
    setSelected((prev) => { const next = new Set(prev); for (const a of assets) if (on) next.add(a.id); else next.delete(a.id); return next; });
  }, []);
  const clear = useCallback(() => { setSelected(new Set()); anchor.current = null; }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (openId || dialog || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape" && selected.size) clear();
      if (e.key === "a" && (e.ctrlKey || e.metaKey) && list.current.length) { e.preventDefault(); toggleMany(list.current, true); }
      if (e.key === "Delete" && selected.size) void act(view === "trash" ? "delete" : "trash");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // ---- Actions on one photo or many
  /** Leaves the open photo before it disappears from the list */
  const stepAway = async (ids: Set<string>) => {
    if (!live || !ids.has(live.id)) return;
    const next = (await neighbor(live.id, 1)) ?? (await neighbor(live.id, -1));
    if (next && !ids.has(next.id)) show(next); else close();
  };
  const drop = async (ids: Set<string>) => { await stepAway(ids); remove(ids); onChanged?.(); };

  const undoable = (title: string, undo: () => Promise<unknown>) =>
    toast({
      title, duration: 8000,
      action: <ToastAction altText="Undo" onClick={() => { undo().then(() => { void refresh(); onChanged?.(); }).catch((e) => failed("Could not undo", e)); }}>Undo</ToastAction>,
    });

  const perform = async (action: SelectionAction, ids: Set<string>): Promise<void> => {
    const n = countLabel(ids.size);
    const all = [...ids];
    switch (action) {
      case "share": setDialog({ kind: "share", ids: all }); return;
      case "album":
        if (!pickFor) { setDialog({ kind: "album", ids: all }); return; }
        await batch("add_to_album", all, { albumId: pickFor.id });
        toast({ title: `Added ${n} to ${pickFor.name}` });
        onPicked?.();
        return;
      case "download": {
        const only = ids.size === 1 ? all[0] : null;
        if (only) saveUrl(mediaUrl(only, "original", { download: true })); else await downloadZip(all);
        return;
      }
      case "favorite":
      case "unfavorite":
        await batch(action, all);
        if (view === "favorites" && action === "unfavorite") await drop(ids); else patch(ids, { favorite: action === "favorite" });
        return;
      case "archive":
        await batch(action, all);
        if (view === "timeline") await drop(ids);
        undoable(`Archived ${n}`, () => batch("unarchive", all));
        return;
      case "unarchive":
        await batch(action, all);
        await drop(ids);
        toast({ title: `Moved ${n} back to Photos` });
        return;
      case "trash":
        await batch(action, all);
        await drop(ids);
        undoable(`Moved ${n} to trash`, () => batch("restore", all));
        return;
      case "restore":
        await batch(action, all);
        await drop(ids);
        toast({ title: `Restored ${n}` });
        return;
      case "delete":
        if (!window.confirm(`Delete ${n} for good? This cannot be undone.`)) return;
        await batch(action, all);
        await drop(ids);
        toast({ title: `Deleted ${n}` });
        return;
      case "remove_from_album":
        await batch(action, all, { albumId: album!.id });
        await drop(ids);
        undoable(`Removed ${n} from ${album!.name}`, () => batch("add_to_album", all, { albumId: album!.id }));
        return;
      case "not_them": {
        await api("POST", "/api/people", { action: "not_them", id: person!.id, uploads: all });
        await drop(ids);
        toast({ title: `${n} taken out` });
        return;
      }
      case "face":
        await api("PATCH", "/api/people", { id: person!.id, coverOf: all[0] });
        toast({ title: "Picture changed" });
        onChanged?.();
        return;
      case "cover":
        await api("PATCH", "/api/albums", { id: album!.id, coverId: all[0] });
        toast({ title: "Album cover changed" });
        onChanged?.();
        return;
    }
  };

  const act = async (action: SelectionAction) => {
    if (busy || selected.size === 0) return;
    setBusy(true);
    try {
      await perform(action, selected);
      if (action !== "share" && action !== "album") clear();
      if (action === "album" && pickFor) clear();
    } catch (e) { failed("That did not work", e); }
    finally { setBusy(false); }
  };
  const one = (action: SelectionAction) => (asset: Asset) => { void perform(action, new Set([asset.id])).catch((e) => failed("That did not work", e)); };

  if (data.total === 0) return <>{empty}</>;
  const chosen = loaded.filter((a) => selected.has(a.id));
  const inTrash = view === "trash";

  return (
    <>
      <Timeline data={data} selected={selected} onOpen={open} onToggle={toggle} onToggleMany={toggleMany} />
      {selected.size > 0 && (
        <SelectionBar count={selected.size} view={view} busy={busy} pickFor={pickFor?.name} allFavorite={chosen.length > 0 && chosen.every((a) => a.favorite)} onAction={act} onClear={clear} />
      )}
      {live && (
        <Viewer
          asset={live} neighbor={neighbor} onNavigate={show} onClose={close} view={view} showMap={showMap} autoPlay={autoPlay}
          onFavorite={inTrash ? undefined : (a) => one(a.favorite ? "unfavorite" : "favorite")(a)}
          onArchive={inTrash ? undefined : one(view === "archive" ? "unarchive" : "archive")}
          onTrash={one(inTrash ? "delete" : "trash")}
          onRestore={one("restore")}
          onShare={inTrash ? undefined : one("share")}
          onAddToAlbum={inTrash ? undefined : (a) => setDialog({ kind: "album", ids: [a.id] })}
          onSetCover={view === "album" ? one("cover") : undefined}
          onDateChange={(a, takenAt) => { setOpened({ ...a, takenAt }); void refresh(); }}
        />
      )}
      {dialog?.kind === "album" && <AlbumPicker ids={dialog.ids} onClose={() => setDialog(null)} onDone={() => { setDialog(null); clear(); onChanged?.(); }} />}
      {dialog?.kind === "share" && <ShareDialog ids={dialog.ids} baseUrl={baseUrl} onClose={() => setDialog(null)} onCreated={clear} />}
    </>
  );
}
