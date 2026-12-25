import { Archive, ArchiveRestore, Download, EllipsisVertical, FolderPlus, Heart, HeartOff, ImageMinus, ImageUp, RotateCcw, ScanFace, Share2, Trash2, UserX, X } from "lucide-react";
import type { ReactNode } from "react";
import { countLabel, type LibraryView } from "~/lib/photos";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";

export type SelectionAction = "share" | "album" | "favorite" | "unfavorite" | "archive" | "unarchive" | "download" | "trash" | "restore" | "delete" | "remove_from_album" | "cover" | "not_them" | "face";

interface SelectionBarProps {
  count: number;
  view: LibraryView;
  busy: boolean;
  allFavorite: boolean;
  /** picking photos for one album: a single clear action instead of the usual set */
  pickFor?: string;
  onAction: (action: SelectionAction) => void;
  onClear: () => void;
}

export function SelectionBar({ count, view, busy, allFavorite, pickFor, onAction, onClear }: SelectionBarProps) {
  const button = (action: SelectionAction, label: string, icon: ReactNode, className = "") => (
    <button type="button" key={action} title={label} aria-label={label} disabled={busy} onClick={() => onAction(action)}
      className={`flex size-11 items-center justify-center rounded-md hover:bg-white/10 disabled:opacity-50 [&>svg]:size-5 ${className}`}>
      {icon}
    </button>
  );
  return (
    <div role="toolbar" aria-label="Selected photos" className="fixed inset-x-0 top-0 z-40 border-b border-border bg-card shadow-lg">
      <div className="flex h-14 items-center gap-1 px-2 sm:px-4">
        <button type="button" onClick={onClear} aria-label="Clear selection" title="Clear selection" className="flex size-11 items-center justify-center rounded-md hover:bg-white/10"><X className="size-5" aria-hidden /></button>
        <p role="status" className="flex-1 truncate text-sm font-medium"><span className="sm:hidden">{count}</span><span className="max-sm:hidden">{countLabel(count)} selected</span></p>
        {pickFor ? (
          <button type="button" disabled={busy} onClick={() => onAction("album")} className="min-h-10 max-w-[60vw] truncate rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-[var(--primary-hover)] disabled:opacity-60">Add to {pickFor}</button>
        ) : view === "trash" ? (
          <>
            {button("restore", "Restore", <RotateCcw aria-hidden />)}
            {button("delete", "Delete for good", <Trash2 aria-hidden />)}
          </>
        ) : (
          <>
            {button("share", "Share", <Share2 aria-hidden />)}
            {button("album", "Add to album", <FolderPlus aria-hidden />)}
            {allFavorite ? button("unfavorite", "Remove from favorites", <HeartOff aria-hidden />) : button("favorite", "Favorite", <Heart aria-hidden />)}
            {button("download", "Download", <Download aria-hidden />, "max-sm:hidden")}
            {button("trash", "Delete", <Trash2 aria-hidden />)}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><button type="button" aria-label="More" title="More" className="flex size-11 items-center justify-center rounded-md hover:bg-white/10"><EllipsisVertical className="size-5" aria-hidden /></button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuItem className="sm:hidden" onClick={() => onAction("download")}><Download aria-hidden /> Download</DropdownMenuItem>
                {view === "archive"
                  ? <DropdownMenuItem onClick={() => onAction("unarchive")}><ArchiveRestore aria-hidden /> Move out of archive</DropdownMenuItem>
                  : <DropdownMenuItem onClick={() => onAction("archive")}><Archive aria-hidden /> Archive</DropdownMenuItem>}
                {view === "album" && count === 1 && <DropdownMenuItem onClick={() => onAction("cover")}><ImageUp aria-hidden /> Use as album cover</DropdownMenuItem>}
                {view === "album" && <DropdownMenuItem onClick={() => onAction("remove_from_album")}><ImageMinus aria-hidden /> Remove from album</DropdownMenuItem>}
                {view === "person" && count === 1 && <DropdownMenuItem onClick={() => onAction("face")}><ScanFace aria-hidden /> Use this face for them</DropdownMenuItem>}
                {view === "person" && <DropdownMenuItem onClick={() => onAction("not_them")}><UserX aria-hidden /> This is not them</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>
    </div>
  );
}
