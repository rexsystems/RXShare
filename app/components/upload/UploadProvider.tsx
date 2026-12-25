import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, CopyCheck, RotateCw, X } from "lucide-react";
import { batch } from "~/lib/library-api";
import { withinLimit } from "~/lib/limits";
import { countLabel } from "~/lib/photos";
import { sendFile } from "~/lib/send-file";
import { formatFileSize } from "~/lib/utils-format";

export interface UploadTarget {
  /** shown while dragging: "Drop to add to Summer 2026" */
  label: string;
  /** the photo library: photos and videos only, private */
  media: boolean;
  album?: { id: string; name: string };
}

interface Item {
  key: number;
  file: File;
  target: UploadTarget;
  state: "waiting" | "sending" | "processing" | "done" | "duplicate" | "failed";
  progress: number;
  error?: string;
}

interface UploadContext {
  add: (files: Iterable<File>, target?: UploadTarget) => void;
  setTarget: (target: UploadTarget | null) => void;
  /** goes up whenever uploads finished, so lists know to reload */
  finished: number;
}

const Context = createContext<UploadContext>({ add: () => {}, setTarget: () => {}, finished: 0 });
export const useUploads = () => useContext(Context);

/** While this page is open, dropped and pasted files go here. */
export function useUploadTarget(target: UploadTarget) {
  const { setTarget } = useUploads();
  const key = JSON.stringify(target);
  useEffect(() => { setTarget(JSON.parse(key)); return () => setTarget(null); }, [key, setTarget]);
}

export const MEDIA_ACCEPT = "image/*,video/*,.heic,.heif,.avif,.mov,.mkv";
const MEDIA_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif|tiff?|bmp|svg|mp4|m4v|mov|webm|mkv|avi|3gp|mts|m2ts)$/i;
const isMedia = (f: File) => /^(image|video)\//.test(f.type) || MEDIA_EXT.test(f.name);

const PARALLEL = 3;

/** Files inside dropped folders too, however deep */
async function filesFromDrop(items: DataTransferItemList): Promise<File[]> {
  // Both have to be read before the first await, because the browser empties the list once the event is over
  const out: File[] = [];
  const entries: FileSystemEntry[] = [];
  for (const item of Array.from(items)) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    const file = entry ? null : item.getAsFile();
    if (entry) entries.push(entry);
    else if (file) out.push(file);
  }
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) { out.push(await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))); return; }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (part.length === 0) return;
      for (const e of part) await walk(e);
    }
  };
  for (const e of entries) await walk(e);
  return out.filter((f) => !f.name.startsWith("."));
}

const DEFAULT_TARGET: UploadTarget = { label: "Files", media: false };

export function UploadProvider({ children, maxSize }: { children: ReactNode; maxSize: number }) {
  const [items, setItems] = useState<Item[]>([]);
  const [open, setOpen] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [finished, setFinished] = useState(0);
  const [target, setTarget] = useState<UploadTarget | null>(null);
  const targetRef = useRef<UploadTarget>(DEFAULT_TARGET);
  targetRef.current = target ?? DEFAULT_TARGET;

  const queue = useRef<Item[]>([]);
  const active = useRef(new Set<Item>());
  const nextKey = useRef(1);
  const dirty = useRef(false);

  const publish = useCallback(() => setItems([...queue.current]), []);
  const bump = useCallback(() => { if (dirty.current) { dirty.current = false; setFinished((n) => n + 1); } }, []);

  const send = useCallback(async (item: Item) => {
    let shown = 0;
    const onProgress = (bytes: number) => {
      item.progress = item.file.size ? bytes / item.file.size : 1;
      item.state = bytes >= item.file.size ? "processing" : "sending";
      if (Date.now() - shown > 100 || item.progress === 1) { shown = Date.now(); publish(); }
    };
    const { id, duplicate, error } = await sendFile(item.file, { private: item.target.media }, onProgress);
    if (item.target.album && id) await batch("add_to_album", [id], { albumId: item.target.album.id }).catch(() => {});
    if (id && (!duplicate || item.target.album)) dirty.current = true;
    item.state = error ? "failed" : duplicate ? "duplicate" : "done";
    item.error = error;
    publish();
  }, [publish]);

  const pump = useCallback(() => {
    for (;;) {
      if (active.current.size >= PARALLEL) return;
      const next = queue.current.find((i) => i.state === "waiting" && !active.current.has(i));
      if (!next) return;
      active.current.add(next);
      next.state = "sending";
      publish();
      void send(next).then(() => {
        active.current.delete(next);
        const left = queue.current.some((i) => i.state === "waiting") || active.current.size > 0;
        // Refresh the page now and then during a long import, and always at the end
        if (!left || queue.current.filter((i) => i.state === "done").length % 25 === 0) bump();
        pump();
      });
    }
  }, [publish, send, bump]);

  const add = useCallback((files: Iterable<File>, to?: UploadTarget) => {
    const destination = to ?? targetRef.current;
    if (!queue.current.some((i) => i.state === "waiting" || i.state === "sending" || i.state === "processing")) queue.current = [];
    for (const file of files) {
      const error = !withinLimit(file.size, maxSize) ? `Larger than your ${formatFileSize(maxSize)} limit`
        : destination.media && !isMedia(file) ? "Not a photo or video. Upload it in Files" : undefined;
      queue.current.push({ key: nextKey.current++, file, target: destination, state: error ? "failed" : "waiting", progress: 0, error });
    }
    setOpen(true);
    publish();
    pump();
  }, [maxSize, publish, pump]);

  // Too large or the wrong type will not change on a second try
  const canRetry = (i: Item) => i.state === "failed" && withinLimit(i.file.size, maxSize) && !(i.target.media && !isMedia(i.file));
  const retry = () => {
    for (const i of queue.current) if (canRetry(i)) { i.state = "waiting"; i.progress = 0; i.error = undefined; }
    publish();
    pump();
  };

  // Drop anywhere on the page
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDragging(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDragging(false); } };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      void filesFromDrop(e.dataTransfer!.items).then((files) => { if (files.length) add(files); });
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragenter", enter); window.removeEventListener("dragleave", leave); window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
  }, [add]);

  // Ctrl+V with a screenshot on the clipboard
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const image = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith("image/"))?.getAsFile();
      if (!image) return;
      e.preventDefault();
      const ext = image.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
      add([new File([image], `paste-${Date.now()}.${ext}`, { type: image.type })]);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [add]);

  const running = items.some((i) => i.state === "waiting" || i.state === "sending" || i.state === "processing");
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    // Phones pause the page when the screen goes dark, so keep it on for a long import
    let lock: { release(): Promise<void> } | null = null;
    let over = false;
    const stayAwake = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock?.request("screen").then((l) => { if (over) void l.release(); else lock = l; }).catch(() => {});
    };
    stayAwake();
    document.addEventListener("visibilitychange", stayAwake); // the browser drops the lock when the tab is hidden
    return () => {
      over = true;
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", stayAwake);
      void lock?.release();
    };
  }, [running]);

  const value = useMemo(() => ({ add, setTarget, finished }), [add, finished]);
  const count = (s: Item["state"]) => items.filter((i) => i.state === s).length;
  const [done, duplicates, failures] = [count("done"), count("duplicate"), count("failed")];
  const bytes = items.reduce((n, i) => n + i.file.size, 0);
  const sent = items.reduce((n, i) => n + (i.state === "done" || i.state === "duplicate" || i.state === "failed" ? 1 : i.progress) * i.file.size, 0);
  const percent = bytes ? Math.round((sent / bytes) * 100) : 100;
  // The list stays short: what is moving now and what went wrong
  const listed = [...items.filter((i) => i.state === "failed"), ...items.filter((i) => i.state === "sending" || i.state === "processing")].slice(0, 50);

  return (
    <Context.Provider value={value}>
      {children}
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-[80] flex items-center justify-center bg-background/95 p-6">
          <div className="flex h-full w-full items-center justify-center rounded-lg border-2 border-dashed border-primary">
            <p className="text-2xl font-semibold tracking-tight">Drop to add to {targetRef.current.album?.name ?? targetRef.current.label}</p>
          </div>
        </div>
      )}
      {items.length > 0 && (
        <section aria-label="Uploads" className="fixed bottom-20 right-3 z-40 w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-lg border border-border bg-card shadow-xl lg:bottom-5 lg:right-5">
          <div className="flex items-center gap-1 py-1 pl-4 pr-1">
            <p role="status" className="min-w-0 flex-1 truncate text-sm font-medium">
              {running ? `Uploading ${done + duplicates + failures + 1} of ${items.length}` : done ? `Uploaded ${countLabel(done, "file")}${failures ? `, ${failures} not uploaded` : ""}` : failures ? `${countLabel(failures, "file")} not uploaded` : "Nothing new to upload"}
            </p>
            {listed.length > 0 && (
              <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={open ? "Hide upload list" : "Show upload list"} className="flex size-10 items-center justify-center rounded-md hover:bg-white/10">
                {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronUp className="size-4" aria-hidden />}
              </button>
            )}
            {!running && (
              <button type="button" onClick={() => { queue.current = []; publish(); }} aria-label="Close" className="flex size-10 items-center justify-center rounded-md hover:bg-white/10"><X className="size-4" aria-hidden /></button>
            )}
          </div>
          {running && (
            <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 bg-white/10">
              <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
            </div>
          )}
          {open && listed.length > 0 && (
            <ul className="max-h-56 divide-y divide-border overflow-y-auto border-t border-border text-sm">
              {listed.map((i) => (
                <li key={i.key} className="flex items-center gap-3 px-4 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{i.file.name}</span>
                    {i.error && <span className="block text-xs text-red-300">{i.error}</span>}
                  </span>
                  {i.state !== "failed" && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{i.state === "processing" ? "Preparing" : `${Math.round(i.progress * 100)}%`}</span>}
                </li>
              ))}
            </ul>
          )}
          {!running && (duplicates > 0 || items.some(canRetry)) && (
            <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2 text-sm text-muted-foreground">
              <span className="flex items-center gap-2">
                {duplicates > 0 && <><CopyCheck className="size-4 shrink-0" aria-hidden />{duplicates === 1 ? "1 was already here" : `${duplicates} were already here`}</>}
              </span>
              {items.some(canRetry) && <button type="button" onClick={retry} className="flex min-h-9 items-center gap-1.5 font-medium text-foreground hover:text-primary"><RotateCw className="size-4" aria-hidden />Try again</button>}
            </div>
          )}
        </section>
      )}
    </Context.Provider>
  );
}
