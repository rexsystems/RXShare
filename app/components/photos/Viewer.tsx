import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Archive, ArchiveRestore, ArrowLeft, ChevronLeft, ChevronRight, Download, EllipsisVertical, FolderPlus, Heart, ImageUp, Info, Pause, Play, RotateCcw, Share2, Trash2 } from "lucide-react";
import { cn } from "~/lib/utils";
import { clockTime, longDate, mediaUrl, shortDate, type Asset, type LibraryView } from "~/lib/photos";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { InfoPanel } from "./InfoPanel";
import { hashToImage } from "./thumbhash";
import { ZoomStage } from "./ZoomStage";

export interface ViewerActions {
  onFavorite?: (asset: Asset) => void;
  onArchive?: (asset: Asset) => void;
  onTrash?: (asset: Asset) => void;
  onRestore?: (asset: Asset) => void;
  onShare?: (asset: Asset) => void;
  onAddToAlbum?: (asset: Asset) => void;
  onSetCover?: (asset: Asset) => void;
  onDateChange?: (asset: Asset, takenAt: string) => void;
}

interface ViewerProps extends ViewerActions {
  asset: Asset;
  neighbor: (id: string, step: 1 | -1) => Promise<Asset | null>;
  onNavigate: (asset: Asset) => void;
  onClose: () => void;
  view: LibraryView | "share" | "memory";
  share?: string;
  canDownload?: boolean;
  showMap?: boolean;
  autoPlay?: boolean;
  title?: string;
}

const SLIDE_MS = 5000;
const iconButton = "flex size-11 shrink-0 items-center justify-center rounded-md text-white hover:bg-white/15 disabled:opacity-40";

function IconButton({ label, onClick, children, className, pressed }: { label: string; onClick?: () => void; children: ReactNode; className?: string; pressed?: boolean }) {
  return <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} className={cn(iconButton, className)}>{children}</button>;
}

export function Viewer(props: ViewerProps) {
  const { asset, neighbor, onNavigate, onClose, view, share, canDownload = true, showMap = false, autoPlay = false, title } = props;
  const [info, setInfo] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [playing, setPlaying] = useState(autoPlay);
  const [zoom, setZoom] = useState(1);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [beside, setBeside] = useState<{ id: string; prev: Asset | null; next: Asset | null }>({ id: "", prev: null, next: null });
  const stage = useRef<HTMLDivElement | null>(null);
  const inTrash = view === "trash";
  const drawable = asset.kind !== "file" && (asset.kind === "video" || asset.display || asset.thumb || asset.zoomable);

  const stageRef = useCallback((el: HTMLDivElement | null) => {
    stage.current = el;
    if (!el) return;
    const observer = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Look up both neighbours early and fetch the next picture, so moving on feels instant
  useEffect(() => {
    let stop = false;
    void Promise.all([neighbor(asset.id, -1), neighbor(asset.id, 1)]).then(([prev, next]) => {
      if (stop) return;
      setBeside({ id: asset.id, prev, next });
      for (const a of [next, prev]) if (a?.kind === "image") new Image().src = mediaUrl(a.id, "display", { share });
    });
    return () => { stop = true; };
  }, [asset.id, neighbor, share]);

  const go = useCallback((step: 1 | -1) => {
    if (beside.id !== asset.id) { void neighbor(asset.id, step).then((a) => a && onNavigate(a)); return; }
    const target = step > 0 ? beside.next : beside.prev;
    if (target) onNavigate(target);
  }, [beside, asset.id, neighbor, onNavigate]);

  const atEnd = beside.id === asset.id && !beside.next;
  useEffect(() => {
    if (!playing || asset.kind === "video") return; // videos move on when they finish
    const timer = setTimeout(() => { if (atEnd) setPlaying(false); else go(1); }, SLIDE_MS);
    return () => clearTimeout(timer);
  }, [playing, asset, atEnd, go]);

  // Hide the controls during a slideshow until the mouse moves
  useEffect(() => {
    if (!playing) { setChrome(true); return; }
    let timer = setTimeout(() => setChrome(false), 1500);
    const wake = () => { setChrome(true); clearTimeout(timer); timer = setTimeout(() => setChrome(false), 2000); };
    window.addEventListener("pointermove", wake);
    return () => { clearTimeout(timer); window.removeEventListener("pointermove", wake); };
  }, [playing]);

  const download = () => { const a = document.createElement("a"); a.href = mediaUrl(asset.id, "original", { share, download: true }); a.download = asset.name; a.click(); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    const act: Record<string, (() => void) | undefined> = {
      arrowright: () => go(1), arrowleft: () => go(-1),
      i: canDownload ? () => setInfo((v) => !v) : undefined,
      f: props.onFavorite && (() => props.onFavorite!(asset)),
      a: props.onArchive && (() => props.onArchive!(asset)),
      d: canDownload ? download : undefined,
      delete: props.onTrash && (() => props.onTrash!(asset)),
      s: () => setPlaying((v) => !v),
    };
    // Arrow keys and space belong to a focused video player
    if (e.target instanceof HTMLVideoElement && ["arrowright", "arrowleft"].includes(key)) return;
    if (act[key]) { e.preventDefault(); e.stopPropagation(); act[key]!(); }
  };

  // Drawn size: as large as fits, but small pictures are not blown up past their own pixels
  const fit = Math.min(box.w, box.h * asset.ratio, asset.width ? Math.max(asset.width, 160) : Infinity);
  const width = Math.max(1, Math.round(fit));
  const height = Math.max(1, Math.round(fit / asset.ratio));

  const hasMenu = props.onAddToAlbum || props.onArchive || props.onSetCover;

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          onKeyDown={onKeyDown}
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}
          onInteractOutside={(e) => e.preventDefault()}
          className="fixed inset-0 z-50 flex bg-black text-foreground outline-none"
        >
          <div className="relative min-w-0 flex-1 overflow-hidden">
            <div ref={stageRef} className="absolute inset-0">
              {asset.kind === "video" ? (
                <div className="absolute inset-0 flex items-center justify-center">
                  <video
                    key={asset.id} src={mediaUrl(asset.id, "original", { share })} poster={asset.thumb ? mediaUrl(asset.id, "thumb", { share }) : undefined}
                    controls autoPlay playsInline onEnded={() => { if (playing) { if (atEnd) setPlaying(false); else go(1); } }}
                    className="max-h-full max-w-full outline-none" style={{ width, height }}
                  />
                </div>
              ) : drawable ? (
                box.w > 0 && (
                  <ZoomStage id={asset.id} width={width} height={height} enabled onSwipe={go} onDismiss={onClose} onTap={() => { if (!playing) setChrome((v) => !v); }} onZoomChange={setZoom}>
                    <Picture key={asset.id} asset={asset} share={share} detailed={zoom > 1.2} />
                  </ZoomStage>
                )
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center text-sm text-muted-foreground">
                  <p>No preview for {asset.name}.</p>
                  {canDownload && <button type="button" onClick={download} className="min-h-11 rounded-md border border-[var(--control-border)] px-5 text-foreground hover:bg-white/10">Download</button>}
                </div>
              )}
            </div>

            {playing && asset.kind !== "video" && (
              <div key={asset.id} aria-hidden className="absolute inset-x-0 top-0 z-10 h-0.5 origin-left bg-primary motion-reduce:hidden" style={{ animation: `rx-progress ${SLIDE_MS}ms linear forwards` }} />
            )}

            <div className={cn("absolute inset-x-0 top-0 z-10 flex items-center gap-1 bg-gradient-to-b from-black/70 to-transparent px-2 pb-8 pt-2 transition-opacity", chrome ? "opacity-100" : "pointer-events-none opacity-0")}>
              <IconButton label="Close" onClick={onClose}><ArrowLeft className="size-5" aria-hidden /></IconButton>
              <div className="min-w-0 flex-1 px-1 text-white">
                <Dialog.Title className="truncate text-sm font-medium">{title ?? (asset.place || longDate(asset.takenAt))}</Dialog.Title>
                <p className="truncate text-xs text-white/70">{title || asset.place ? <><span className="max-sm:hidden">{longDate(asset.takenAt)}</span><span className="sm:hidden">{shortDate(asset.takenAt)}</span>, {clockTime(asset.takenAt)}</> : clockTime(asset.takenAt)}</p>
              </div>
              <IconButton label={playing ? "Stop slideshow (S)" : "Slideshow (S)"} onClick={() => setPlaying((v) => !v)} className="max-sm:hidden">
                {playing ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}
              </IconButton>
              {props.onShare && !inTrash && <IconButton label="Share" onClick={() => props.onShare!(asset)}><Share2 className="size-5" aria-hidden /></IconButton>}
              {props.onFavorite && !inTrash && (
                <IconButton label={asset.favorite ? "Remove from favorites (F)" : "Favorite (F)"} pressed={asset.favorite} onClick={() => props.onFavorite!(asset)}>
                  <Heart className={cn("size-5", asset.favorite && "fill-current")} aria-hidden />
                </IconButton>
              )}
              {canDownload && <IconButton label="Details (I)" pressed={info} onClick={() => setInfo((v) => !v)}><Info className="size-5" aria-hidden /></IconButton>}
              {canDownload && <IconButton label="Download (D)" onClick={download} className={cn(hasMenu && "max-sm:hidden")}><Download className="size-5" aria-hidden /></IconButton>}
              {inTrash && props.onRestore && <IconButton label="Restore" onClick={() => props.onRestore!(asset)}><RotateCcw className="size-5" aria-hidden /></IconButton>}
              {!inTrash && hasMenu && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><button type="button" aria-label="More" title="More" className={iconButton}><EllipsisVertical className="size-5" aria-hidden /></button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="z-[60] min-w-52">
                    {props.onAddToAlbum && <DropdownMenuItem onClick={() => props.onAddToAlbum!(asset)}><FolderPlus aria-hidden /> Add to album</DropdownMenuItem>}
                    {props.onSetCover && asset.thumb && <DropdownMenuItem onClick={() => props.onSetCover!(asset)}><ImageUp aria-hidden /> Use as album cover</DropdownMenuItem>}
                    {props.onArchive && <DropdownMenuItem onClick={() => props.onArchive!(asset)}>{view === "archive" ? <><ArchiveRestore aria-hidden /> Move out of archive</> : <><Archive aria-hidden /> Archive</>}</DropdownMenuItem>}
                    <DropdownMenuItem onClick={() => setPlaying(true)} className="sm:hidden"><Play aria-hidden /> Slideshow</DropdownMenuItem>
                    <DropdownMenuItem onClick={download} className="sm:hidden"><Download aria-hidden /> Download</DropdownMenuItem>
                    {props.onTrash && <DropdownMenuItem onClick={() => props.onTrash!(asset)} className="sm:hidden"><Trash2 aria-hidden /> Delete</DropdownMenuItem>}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {props.onTrash && <IconButton label={inTrash ? "Delete for good" : "Delete (Del)"} onClick={() => props.onTrash!(asset)} className={cn(hasMenu && !inTrash && "max-sm:hidden")}><Trash2 className="size-5" aria-hidden /></IconButton>}
            </div>

            {(["prev", "next"] as const).map((side) => beside.id === asset.id && beside[side] && zoom <= 1.05 && (
              <button
                key={side} type="button" aria-label={side === "prev" ? "Previous" : "Next"} onClick={() => go(side === "prev" ? -1 : 1)}
                className={cn("group absolute top-1/2 z-10 hidden h-2/3 w-24 -translate-y-1/2 items-center px-4 [@media(hover:hover)]:flex", side === "prev" ? "left-0 justify-start" : "right-0 justify-end", !chrome && "pointer-events-none opacity-0")}
              >
                <span className="flex size-11 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                  {side === "prev" ? <ChevronLeft className="size-6" aria-hidden /> : <ChevronRight className="size-6" aria-hidden />}
                </span>
              </button>
            ))}
          </div>

          {info && <InfoPanel asset={asset} share={share} editable={!share && !inTrash} showMap={showMap} onClose={() => setInfo(false)} onDateChange={(t) => props.onDateChange?.(asset, t)} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Blurred preview, then thumbnail, then screen version, then (once zoomed in) the original, each fading over the last. */
function Picture({ asset, share, detailed }: { asset: Asset; share?: string; detailed: boolean }) {
  const [screen, setScreen] = useState(false);
  const [full, setFull] = useState(false);
  const [broken, setBroken] = useState(false);
  const layer = "absolute inset-0 h-full w-full";
  return (
    <div className="absolute inset-0 bg-cover" style={{ backgroundImage: !screen && asset.hash ? `url(${hashToImage(asset.hash)})` : undefined }}>
      {asset.thumb && !screen && <img src={mediaUrl(asset.id, "thumb", { share })} alt="" draggable={false} className={layer} />}
      {!broken && (
        <img
          src={mediaUrl(asset.id, "display", { share })} alt={asset.name} draggable={false}
          ref={(el) => { if (el?.complete && el.naturalWidth && !screen) setScreen(true); }}
          onLoad={() => setScreen(true)} onError={() => setBroken(true)}
          className={cn(layer, "transition-opacity duration-150", screen ? "opacity-100" : "opacity-0")}
        />
      )}
      {asset.zoomable && detailed && (
        <img src={mediaUrl(asset.id, "original", { share })} alt="" draggable={false} onLoad={() => setFull(true)} className={cn(layer, full ? "opacity-100" : "opacity-0")} />
      )}
    </div>
  );
}
