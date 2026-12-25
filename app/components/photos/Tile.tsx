import { memo, useRef, useState } from "react";
import { Check, FileText, Heart, Play } from "lucide-react";
import { cn } from "~/lib/utils";
import { formatDuration, longDate, mediaUrl, type Asset } from "~/lib/photos";
import { hashToImage } from "./thumbhash";

interface TileProps {
  asset: Asset;
  x: number; y: number; w: number; h: number;
  selected: boolean;
  selecting: boolean;
  selectable: boolean;
  share?: string;
  onOpen: (asset: Asset) => void;
  onToggle: (asset: Asset, range: boolean) => void;
}

export const Tile = memo(function Tile({ asset, x, y, w, h, selected, selecting, selectable, share, onOpen, onToggle }: TileProps) {
  const [ready, setReady] = useState(false);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; fired: boolean } | null>(null);
  const cancelPress = () => { if (press.current) clearTimeout(press.current.timer); };
  const label = `${asset.kind === "video" ? "Video" : asset.kind === "image" ? "Photo" : "File"}, ${asset.name}, ${longDate(asset.takenAt)}`;

  return (
    <div
      className="group/tile absolute"
      style={{ left: x, top: y, width: w, height: h }}
      // Touch and hold starts selecting, as in any phone gallery
      onPointerDown={(e) => {
        if (!selectable || selecting || e.pointerType === "mouse") return;
        press.current = { fired: false, timer: setTimeout(() => { if (press.current) press.current.fired = true; navigator.vibrate?.(12); onToggle(asset, false); }, 420) };
      }}
      onPointerMove={(e) => { if (Math.abs(e.movementY) + Math.abs(e.movementX) > 6) cancelPress(); }}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={(e) => { if (press.current?.fired) e.preventDefault(); }}
    >
      <button
        type="button"
        data-asset={asset.id}
        aria-label={selecting ? `${selected ? "Deselect" : "Select"}: ${label}` : label}
        aria-pressed={selecting ? selected : undefined}
        onClick={(e) => {
          if (press.current?.fired) { press.current = null; return; }
          if (selecting) onToggle(asset, e.shiftKey); else onOpen(asset);
        }}
        className={cn(
          "absolute select-none overflow-hidden bg-white/[0.06] bg-cover bg-center transition-[inset,border-radius] duration-150 [-webkit-touch-callout:none]",
          selected ? "inset-2.5 rounded-md outline outline-2 outline-offset-4 outline-primary" : "inset-0 rounded-[2px]"
        )}
        style={{ backgroundImage: asset.thumb && !ready && asset.hash ? `url(${hashToImage(asset.hash)})` : undefined }}
      >
        {asset.thumb ? (
          <img
            src={mediaUrl(asset.id, "thumb", { share })}
            alt="" decoding="async" draggable={false}
            ref={(el) => { if (el?.complete && el.naturalWidth && !ready) setReady(true); }}
            onLoad={() => setReady(true)}
            className={cn("h-full w-full object-cover transition-opacity duration-200", ready ? "opacity-100" : "opacity-0")}
          />
        ) : (
          <span className="flex h-full w-full flex-col items-center justify-center gap-2 px-2 text-xs text-muted-foreground">
            {asset.kind === "video" ? <Play className="size-6" aria-hidden /> : <FileText className="size-6" aria-hidden />}
            <span className="line-clamp-2 break-all">{asset.name}</span>
          </span>
        )}
        {asset.kind === "video" && asset.thumb && (
          <span className="absolute right-1.5 top-1.5 flex items-center gap-1 text-xs font-medium tabular-nums text-white [text-shadow:0_1px_3px_rgb(0_0_0/.8)]">
            {formatDuration(asset.duration)}<Play className="size-3.5 fill-current" aria-hidden />
          </span>
        )}
        {asset.favorite && <Heart className="absolute bottom-1.5 left-1.5 size-4 fill-white text-white drop-shadow-[0_1px_2px_rgb(0_0_0/.8)]" aria-hidden />}
      </button>
      {selectable && (
        <button
          type="button"
          aria-label={`${selected ? "Deselect" : "Select"} ${asset.name}`}
          aria-pressed={selected}
          tabIndex={selecting ? -1 : 0}
          onClick={(e) => onToggle(asset, e.shiftKey)}
          className={cn(
            "absolute left-0 top-0 flex size-9 items-center justify-center transition-opacity",
            selecting ? "opacity-100" : "opacity-0 focus-visible:opacity-100 group-hover/tile:opacity-100 [@media(hover:none)]:pointer-events-none"
          )}
        >
          <span className={cn("flex size-5 items-center justify-center rounded-full border-2 shadow-sm", selected ? "border-primary bg-primary text-primary-foreground" : "border-white bg-black/30")}>
            {selected && <Check className="size-3.5" strokeWidth={3.5} aria-hidden />}
          </span>
        </button>
      )}
    </div>
  );
});
