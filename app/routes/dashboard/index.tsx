import { useState, useCallback, useEffect } from "react";
import { useLoaderData, useRevalidator, useSearchParams } from "react-router";
import { getSession } from "~/.server/session";
import { query, queryOne } from "~/.server/db";
import { likeFold, likeTerm } from "~/.server/db/dialect";
import { formatFileSize, formatRelativeDate, getMimeCategory } from "~/lib/utils-format";
import { cn } from "~/lib/utils";
import { useToast } from "~/components/ui/use-toast";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { btnPrimary, btnSecondary, CheckField, controlClass, PasswordField, SelectField, TextAreaField, TextField } from "~/components/form";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { AudioPlayer } from "~/components/AudioPlayer";
import { UploadButton } from "~/components/upload/UploadButton";
import { useUploads, useUploadTarget, type UploadTarget } from "~/components/upload/UploadProvider";
import { batch, copyText, downloadZip as saveZip } from "~/lib/library-api";
import { formatDuration, mediaUrl } from "~/lib/photos";
import { getCsrfToken } from "~/lib/csrf";
import { isAdmin } from "~/.server/auth";
import { getFeatureFlagsMap } from "~/.server/features";
import { recountUsage } from "~/.server/trash";

const PER_PAGE = 24;

// The same groups getMimeCategory() makes in the browser, as SQL
const CODE_TYPES = "'application/json', 'application/javascript', 'application/xml', 'application/typescript'";
const TYPE_SQL: Record<string, string> = {
  image: "mime_type LIKE 'image/%'", video: "mime_type LIKE 'video/%'", audio: "mime_type LIKE 'audio/%'",
  pdf: "mime_type = 'application/pdf'", text: "mime_type LIKE 'text/%'", code: `mime_type IN (${CODE_TYPES})`,
  other: `NOT (mime_type LIKE 'image/%' OR mime_type LIKE 'video/%' OR mime_type LIKE 'audio/%' OR mime_type LIKE 'text/%' OR mime_type = 'application/pdf' OR mime_type IN (${CODE_TYPES}))`,
};

export async function loader({ request }: { request: Request }) {
  const session = await getSession(request);
  if (!session) throw new Response(null, { status: 302, headers: { Location: "/auth/login" } });
  const userId = session.user.id;
  const params = new URL(request.url).searchParams;

  const where = ["user_id = ?", "deleted_at IS NULL"];
  const args: any[] = [userId];
  const q = (params.get("q") || "").trim().slice(0, 200);
  if (q) {
    where.push(`(${["original_name", "file_name", "description"].map(likeFold).join(" OR ")})`);
    args.push(likeTerm(q), likeTerm(q), likeTerm(q));
  }
  const type = params.get("type") || "";
  if (Object.hasOwn(TYPE_SQL, type)) where.push(TYPE_SQL[type]);
  const status = params.get("status");
  if (status === "public" || status === "private") where.push(`is_public = ${status === "public" ? 1 : 0}`);
  const folder = params.get("folder");
  if (folder) { where.push("folder_id = ?"); args.push(folder); }

  const matching = (await queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM uploads WHERE ${where.join(" AND ")}`, args))!.n;
  const totalPages = Math.max(1, Math.ceil(matching / PER_PAGE));
  const page = Math.min(Math.max(1, Number.parseInt(params.get("page") || "1", 10) || 1), totalPages);
  const uploads = await query<any>(
    `SELECT id, file_name, original_name, mime_type, file_size, file_path, is_public, views, downloads, created_at, expires_at, folder_id, description, duration,
       thumbnail_path IS NOT NULL AS has_thumb, password_hash IS NOT NULL AS has_password
     FROM uploads WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
    [...args, PER_PAGE, (page - 1) * PER_PAGE]
  );

  return {
    uploads, matching, page, totalPages,
    totals: await queryOne<any>("SELECT COUNT(*) AS files, COALESCE(SUM(views), 0) AS views, COALESCE(SUM(downloads), 0) AS downloads FROM uploads WHERE user_id = ? AND deleted_at IS NULL", [userId]),
    used: await recountUsage(userId), // self-heals any drift in the stored counter
    folders: await query<any>("SELECT f.id, f.name, (SELECT COUNT(*) FROM uploads u WHERE u.folder_id = f.id AND u.deleted_at IS NULL) AS count FROM folders f WHERE f.user_id = ? ORDER BY f.created_at DESC", [userId]),
    settings: await queryOne<any>("SELECT disk_quota, max_upload_size, custom_path FROM user_settings WHERE user_id = ?", [userId]),
    systemSettings: await queryOne<any>("SELECT base_url FROM system_settings LIMIT 1"),
    featureFlags: await getFeatureFlagsMap(await isAdmin(userId)),
  };
}

export const meta = () => [{ title: "Files" }];

const TARGET: UploadTarget = { label: "Files", media: false };

export default function UploadsPage() {
  const { uploads, matching, page, totalPages, totals, used, folders, settings, systemSettings, featureFlags } = useLoaderData<typeof loader>();
  const { toast } = useToast();
  const revalidator = useRevalidator();
  const { finished } = useUploads();
  useUploadTarget(TARGET);
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [previewFile, setPreviewFile] = useState<any>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const [settingsFile, setSettingsFile] = useState<any>(null);
  const [filePassword, setFilePassword] = useState("");
  const [removePassword, setRemovePassword] = useState(false);
  const [fileExpiry, setFileExpiry] = useState("");
  const [fileDescription, setFileDescription] = useState("");
  const [moveToFolderFile, setMoveToFolderFile] = useState<any>(null);
  const [showNewFolderDialog, setShowNewFolderDialog] = useState(false);
  const [newFolderDialogName, setNewFolderDialogName] = useState("");
  const [focusIndex, setFocusIndex] = useState(-1);

  // Search, filters and page live in the address, so Back and links work
  const activeFolder = params.get("folder");
  const filterType = params.get("type") ?? "";
  const filterStatus = params.get("status") ?? "";
  const setParam = useCallback((key: string, value: string | null) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      if (key !== "page") next.delete("page");
      return next;
    }, { replace: key !== "page", preventScrollReset: key !== "page" });
    setFocusIndex(-1);
  }, [setParams]);
  useEffect(() => {
    if (search.trim() === (params.get("q") ?? "")) return;
    const timer = setTimeout(() => setParam("q", search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => { if (finished) revalidator.revalidate(); }, [finished]);

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const pageSelected = uploads.length > 0 && uploads.every((u: any) => selectedIds.has(u.id));
  const selectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const u of uploads) if (pageSelected) next.delete(u.id); else next.add(u.id);
      return next;
    });
  };

  const downloadZip = async () => {
    setWorking(true);
    try { await saveZip([...selectedIds], "rxshare-download.zip"); setSelectedIds(new Set()); }
    catch (err: any) { toast({ title: "Zip failed", description: err.message, variant: "destructive" }); }
    finally { setWorking(false); }
  };

  const deleteSelected = async () => {
    setWorking(true);
    try {
      const { count } = await batch("trash", selectedIds);
      setSelectedIds(new Set());
      revalidator.revalidate();
      toast({ title: `Moved ${count} ${count === 1 ? "file" : "files"} to trash` });
    } catch (err: any) { toast({ title: "Files not deleted", description: err.message, variant: "destructive" }); }
    finally { setWorking(false); }
  };

  const quota = settings?.disk_quota ?? 1073741824;
  const usagePercent = quota ? Math.min((used / quota) * 100, 100) : 0;

  const copyLink = (fileName: string) => {
    const base = systemSettings?.base_url || window.location.origin;
    const path = settings?.custom_path || `v`;
    void copyText(`${base}/${path}/${fileName}`).then((ok) => toast({ title: ok ? "Link copied!" : "The browser did not allow copying" }));
  };
  const deleteUpload = async (upload: any) => {
    const res = await fetch(`/api/delete/${upload.id}`, { method: "DELETE", headers: { ...(getCsrfToken() ? { "X-CSRF-Token": getCsrfToken()! } : {}) } });
    if (res.ok) { revalidator.revalidate(); toast({ title: "Moved to trash" }); }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Don't trigger when typing in inputs
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (document.querySelector("[role=dialog]") && e.key !== "Escape") return;
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;

      if ((e.key === "j" && plain) || e.key === "ArrowDown") { e.preventDefault(); setFocusIndex(i => Math.min(i + 1, uploads.length - 1)); }
      if ((e.key === "k" && plain) || e.key === "ArrowUp") { e.preventDefault(); setFocusIndex(i => Math.max(i - 1, 0)); }
      if (e.key === "Enter" && focusIndex >= 0) { e.preventDefault(); setPreviewFile(uploads[focusIndex]); }
      if (e.key === "Escape") { setPreviewFile(null); setSelectedIds(new Set()); setFocusIndex(-1); }
      if (e.key === "x" && plain && focusIndex >= 0) { e.preventDefault(); toggleSelect(uploads[focusIndex].id); }
      if (e.key === "a" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); selectAll(); }
      if (e.key === "u" && plain) { e.preventDefault(); document.querySelector<HTMLInputElement>("[data-upload-input]")?.click(); }
      if (e.key === "g" && plain) { e.preventDefault(); setViewMode("grid"); }
      if (e.key === "l" && plain) { e.preventDefault(); setViewMode("list"); }
      if (e.key === "Delete" && focusIndex >= 0) { e.preventDefault(); deleteUpload(uploads[focusIndex]); }
      if (e.key === "c" && plain && focusIndex >= 0) { e.preventDefault(); copyLink(uploads[focusIndex].file_name); }
      if (e.key === "/" || (e.key === "k" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        document.getElementById("file-search")?.focus();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [focusIndex, uploads, selectAll, toggleSelect, deleteUpload, copyLink]);

  const saveFileSettings = async () => {
    if (!settingsFile) return;
    const updates: any = {};
    if (fileExpiry) updates.expires_at = new Date(Date.now() + parseInt(fileExpiry) * 3600000).toISOString();
    if (fileExpiry === "0") updates.expires_at = null;
    // An empty password field means "leave it as it is"; removing protection is its own choice
    if (removePassword) updates.password = null; else if (filePassword) updates.password = filePassword;
    if (fileDescription !== undefined) updates.description = fileDescription || null;
    const res = await fetch(`/api/uploads/${settingsFile.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(getCsrfToken() ? { "X-CSRF-Token": getCsrfToken()! } : {}) },
      body: JSON.stringify(updates),
    });
    if (res.ok) { setSettingsFile(null); revalidator.revalidate(); toast({ title: "File settings updated" }); }
    else toast({ title: "Settings not saved", description: (await res.json().catch(() => null))?.error, variant: "destructive" });
  };

  const createFolder = async () => {
    const name = newFolderDialogName.trim();
    if (!name) return;
    const res = await fetch("/api/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(getCsrfToken() ? { "X-CSRF-Token": getCsrfToken()! } : {}) },
      body: JSON.stringify({ name }),
    });
    if (res.ok) {
      revalidator.revalidate();
      setNewFolderDialogName("");
      toast({ title: "Folder created" });
    }
  };

  const deleteFolder = async (folderId: string) => {
    const res = await fetch("/api/folders", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...(getCsrfToken() ? { "X-CSRF-Token": getCsrfToken()! } : {}) },
      body: JSON.stringify({ id: folderId }),
    });
    if (res.ok) {
      if (activeFolder === folderId) setParam("folder", null); else revalidator.revalidate();
      toast({ title: "Folder deleted" });
    }
  };

  const moveToFolder = async (uploadId: string, folderId: string | null) => {
    await fetch(`/api/uploads/${uploadId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(getCsrfToken() ? { "X-CSRF-Token": getCsrfToken()! } : {}) },
      body: JSON.stringify({ folder_id: folderId }),
    });
    revalidator.revalidate();
    toast({ title: folderId ? "Moved to folder" : "Removed from folder" });
  };

  const createShortLink = async (uploadId: string, fileName: string) => {
    const res = await fetch("/api/short-links", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(getCsrfToken() ? { "X-CSRF-Token": getCsrfToken()! } : {}) },
      body: JSON.stringify({ upload_id: uploadId }),
    });
    if (res.ok) {
      const d = await res.json();
      const base = systemSettings?.base_url || window.location.origin;
      const ok = await copyText(`${base}/s/${d.code}`);
      toast({ title: ok ? "Short link copied!" : "Short link created", description: ok ? undefined : `${base}/s/${d.code}` });
    }
  };
  const toggleVisibility = async (upload: any) => {
    const res = await fetch(`/api/uploads/${upload.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", ...(getCsrfToken() ? { "X-CSRF-Token": getCsrfToken()! } : {}) }, body: JSON.stringify({ is_public: upload.is_public ? 0 : 1 }) });
    if (res.ok) { revalidator.revalidate(); toast({ title: upload.is_public ? "Made private" : "Made public" }); }
  };

  const ext = (name: string) => (name.includes(".") ? name.split(".").pop()!.toUpperCase().slice(0, 5) : "FILE");
  const hasFilters = !!(search || filterType || filterStatus || activeFolder);
  const clearFilters = () => { setSearch(""); setParams({}, { replace: true }); };
  const openSettings = (upload: any) => { setSettingsFile(upload); setFilePassword(""); setRemovePassword(false); setFileExpiry(""); setFileDescription(upload.description || ""); };

  const actionsMenu = (upload: any) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Actions for ${upload.original_name}`} className="min-h-9 min-w-9 rounded-md border border-border bg-background px-2 text-sm hover:bg-white/5">
          •••
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem onClick={() => copyLink(upload.file_name)}>Copy link</DropdownMenuItem>
        {featureFlags.short_links && <DropdownMenuItem onClick={() => createShortLink(upload.id, upload.file_name)}>Copy short link</DropdownMenuItem>}
        <DropdownMenuItem onClick={() => toggleVisibility(upload)}>{upload.is_public ? "Make private" : "Make public"}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => openSettings(upload)}>File settings</DropdownMenuItem>
        {featureFlags.folders && <DropdownMenuItem onClick={() => setMoveToFolderFile(upload)}>{upload.folder_id ? "Change folder" : "Move to folder"}</DropdownMenuItem>}
        <DropdownMenuItem onClick={() => deleteUpload(upload)} className="text-red-400 focus:text-red-300">Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const statusText = (u: any) => (
    <span className="text-xs text-muted-foreground">{u.is_public ? "Public" : "Private"}{u.has_password ? ", password" : ""}{u.expires_at ? ", expires" : ""}</span>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Files</h1>
          <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
            <div className="flex gap-1.5"><dt>Files</dt><dd className="text-foreground">{totals.files.toLocaleString("en")}</dd></div>
            <div className="flex gap-1.5"><dt>Views</dt><dd className="text-foreground">{totals.views.toLocaleString("en")}</dd></div>
            <div className="flex gap-1.5"><dt>Downloads</dt><dd className="text-foreground">{totals.downloads.toLocaleString("en")}</dd></div>
          </dl>
        </div>
        <div className="w-full sm:w-72">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">Storage</span>
            <span>{formatFileSize(used)}{quota > 0 && ` of ${formatFileSize(quota)}`}</span>
          </div>
          <div
            role="progressbar" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(usagePercent)}
            className="mt-1.5 h-1.5 overflow-hidden rounded-sm bg-white/10"
          >
            <div className={cn("h-full rounded-sm", usagePercent > 90 ? "bg-red-400" : "bg-primary")} style={{ width: `${usagePercent}%` }} />
          </div>
        </div>
      </div>

      <div className="flex flex-col items-start justify-between gap-3 rounded-lg border border-dashed border-[var(--control-border)] p-4 sm:flex-row sm:items-center">
        <p className="text-sm text-muted-foreground">
          Drop files or folders anywhere on this page, paste an image, or choose files.{settings?.max_upload_size > 0 && ` Up to ${formatFileSize(settings.max_upload_size)} each.`}
        </p>
        <UploadButton target={TARGET} label="Choose files" className="shrink-0" />
      </div>

      {featureFlags.folders && (
        <div role="group" aria-label="Folders" className="flex flex-wrap items-center gap-2">
          <button type="button" aria-pressed={!activeFolder} onClick={() => setParam("folder", null)}
            className={cn("min-h-9 rounded-md border px-3 text-sm", !activeFolder ? "border-primary bg-primary/10" : "border-border text-muted-foreground hover:text-foreground")}>
            All files
          </button>
          {folders.map((f: any) => (
            <span key={f.id} className="inline-flex items-center">
              <button type="button" aria-pressed={activeFolder === f.id} onClick={() => setParam("folder", f.id)}
                className={cn("min-h-9 rounded-l-md border px-3 text-sm", activeFolder === f.id ? "border-primary bg-primary/10" : "border-border text-muted-foreground hover:text-foreground")}>
                {f.name} <span className="text-muted-foreground">({f.count})</span>
              </button>
              <button type="button" onClick={() => deleteFolder(f.id)} aria-label={`Delete folder ${f.name}`}
                className="min-h-9 rounded-r-md border border-l-0 border-border px-2 text-sm text-muted-foreground hover:text-red-400">×</button>
            </span>
          ))}
          <button type="button" onClick={() => { setNewFolderDialogName(""); setShowNewFolderDialog(true); }} className="min-h-9 rounded-md border border-dashed border-[var(--control-border)] px-3 text-sm text-muted-foreground hover:text-foreground">
            New folder
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-48 flex-1 sm:max-w-sm">
          <label htmlFor="file-search" className="sr-only">Search files</label>
          <input id="file-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search files (press /)" className={controlClass} />
        </div>
        {featureFlags.advanced_search && (
          <>
            <label className="sr-only" htmlFor="filter-type">File type</label>
            <select id="filter-type" value={filterType} onChange={(e) => setParam("type", e.target.value)} className={cn(controlClass, "w-auto")}>
              <option value="">All types</option><option value="image">Images</option><option value="video">Video</option><option value="audio">Audio</option>
              <option value="text">Text</option><option value="code">Code</option><option value="pdf">PDF</option><option value="other">Other</option>
            </select>
            <label className="sr-only" htmlFor="filter-status">Visibility</label>
            <select id="filter-status" value={filterStatus} onChange={(e) => setParam("status", e.target.value)} className={cn(controlClass, "w-auto")}>
              <option value="">Any visibility</option><option value="public">Public</option><option value="private">Private</option>
            </select>
          </>
        )}
        <div role="group" aria-label="Layout" className="ml-auto flex overflow-hidden rounded-md border border-[var(--control-border)]">
          <button type="button" aria-pressed={viewMode === "grid"} onClick={() => setViewMode("grid")} className={cn("min-h-11 px-3 text-sm sm:min-h-9", viewMode === "grid" ? "bg-white/10" : "text-muted-foreground hover:text-foreground")}>Grid</button>
          <button type="button" aria-pressed={viewMode === "list"} onClick={() => setViewMode("list")} className={cn("min-h-11 border-l border-[var(--control-border)] px-3 text-sm sm:min-h-9", viewMode === "list" ? "bg-white/10" : "text-muted-foreground hover:text-foreground")}>List</button>
        </div>
      </div>

      {selectedIds.size > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-card px-4 py-2 text-sm">
          <span>{selectedIds.size} selected</span>
          {featureFlags.zip_download && <button type="button" onClick={downloadZip} disabled={working} className="min-h-9 text-primary underline underline-offset-2 disabled:opacity-60">{working ? "Working…" : "Download as zip"}</button>}
          <button type="button" onClick={deleteSelected} disabled={working} className="min-h-9 text-red-400 underline underline-offset-2 disabled:opacity-60">Delete</button>
          <button type="button" onClick={() => setSelectedIds(new Set())} className="min-h-9 text-muted-foreground hover:text-foreground">Clear selection</button>
        </div>
      )}

      {matching === 0 ? (
        <div className="rounded-lg border border-border px-6 py-14 text-center">
          {totals.files === 0 ? (
            <>
              <p className="font-medium">No files yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Drop a file here, paste an image, or press U to choose one.</p>
            </>
          ) : (
            <>
              <p className="font-medium">No files match</p>
              <p className="mt-1 text-sm text-muted-foreground">Nothing fits the current search or filters.</p>
              {hasFilters && <button type="button" onClick={clearFilters} className="mt-3 min-h-11 text-sm text-primary underline underline-offset-2">Clear search and filters</button>}
            </>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {uploads.map((upload: any, i: number) => {
            const video = getMimeCategory(upload.mime_type) === "video";
            return (
              <li key={upload.id} className={cn("relative flex flex-col overflow-hidden rounded-lg border bg-card", selectedIds.has(upload.id) ? "border-primary" : "border-border", focusIndex === i && "outline outline-2 outline-primary")}>
                <label className="absolute left-2 top-2 z-10 flex size-9 items-center justify-center rounded-md bg-background/90">
                  <input type="checkbox" checked={selectedIds.has(upload.id)} onChange={() => toggleSelect(upload.id)} aria-label={`Select ${upload.original_name}`} className="size-4 accent-[var(--primary)]" />
                </label>
                <div className="absolute right-2 top-2 z-10">{actionsMenu(upload)}</div>
                <button type="button" onClick={() => setPreviewFile(upload)} className="flex flex-1 flex-col text-left">
                  <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-white/[0.04]">
                    {upload.has_thumb ? (
                      <>
                        <img src={mediaUrl(upload.id, "thumb")} alt="" loading="lazy" width={300} height={225} className="h-full w-full object-contain" />
                        {video && <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white">{formatDuration(upload.duration) || "Video"}</span>}
                      </>
                    ) : (
                      <span className="font-mono text-2xl text-muted-foreground">{ext(upload.original_name)}</span>
                    )}
                  </div>
                  <div className="space-y-0.5 p-3">
                    <p className="truncate text-sm font-medium" title={upload.original_name}>{upload.original_name}</p>
                    <p className="text-xs text-muted-foreground">{formatFileSize(upload.file_size)} · {formatRelativeDate(upload.created_at)}</p>
                    {statusText(upload)}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th scope="col" className="w-10 px-3 py-3">
                  <input type="checkbox" checked={pageSelected} onChange={selectAll} aria-label="Select all files on this page" className="size-4 accent-[var(--primary)]" />
                </th>
                <th scope="col" className="px-3 py-3 font-medium">Name</th>
                <th scope="col" className="px-3 py-3 font-medium">Size</th>
                <th scope="col" className="px-3 py-3 font-medium">Visibility</th>
                <th scope="col" className="px-3 py-3 font-medium">Uploaded</th>
                <th scope="col" className="w-14 px-3 py-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {uploads.map((upload: any, i: number) => (
                <tr key={upload.id} className={cn(selectedIds.has(upload.id) && "bg-primary/5", focusIndex === i && "outline outline-2 -outline-offset-2 outline-primary")}>
                  <td className="px-3 py-2"><input type="checkbox" checked={selectedIds.has(upload.id)} onChange={() => toggleSelect(upload.id)} aria-label={`Select ${upload.original_name}`} className="size-4 accent-[var(--primary)]" /></td>
                  <td className="max-w-xs px-3 py-2">
                    <button type="button" onClick={() => setPreviewFile(upload)} className="block min-h-9 max-w-full text-left">
                      <span className="block truncate font-medium">{upload.original_name}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">{upload.file_name}</span>
                    </button>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{formatFileSize(upload.file_size)}</td>
                  <td className="px-3 py-2">{upload.is_public ? "Public" : "Private"}</td>
                  <td className="px-3 py-2 text-muted-foreground">{formatRelativeDate(upload.created_at)}</td>
                  <td className="px-3 py-2 text-right">{actionsMenu(upload)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {matching > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pb-6 text-sm text-muted-foreground">
          <p>Showing {uploads.length} of {matching.toLocaleString("en")}</p>
          {totalPages > 1 && (
            <nav aria-label="Pagination" className="flex items-center gap-2">
              <button type="button" className={btnSecondary} onClick={() => setParam("page", page > 2 ? String(page - 1) : null)} disabled={page === 1}>Previous</button>
              <span aria-live="polite">Page {page} of {totalPages}</span>
              <button type="button" className={btnSecondary} onClick={() => setParam("page", String(page + 1))} disabled={page === totalPages}>Next</button>
            </nav>
          )}
        </div>
      )}
      <p className="pb-4 text-xs text-muted-foreground">Shortcuts: / search, U upload, G grid, L list, J and K move, Enter open, X select, C copy link, Delete remove.</p>

      <Dialog open={!!previewFile} onOpenChange={() => setPreviewFile(null)}>
        <DialogContent className="max-w-3xl">
          {previewFile && (
            <>
              <DialogHeader>
                <DialogTitle className="truncate pr-8">{previewFile.original_name}</DialogTitle>
                <DialogDescription>
                  {formatFileSize(previewFile.file_size)} · {formatRelativeDate(previewFile.created_at)} · {previewFile.views} views
                </DialogDescription>
              </DialogHeader>
              <FilePreview upload={previewFile} />
              <div className="flex flex-wrap gap-2">
                <a href={`/v/${previewFile.file_name}`} className={btnSecondary}>Open page</a>
                <button type="button" onClick={() => copyLink(previewFile.file_name)} className={btnSecondary}>Copy link</button>
                <a href={`/api/files/${previewFile.file_path}`} download={previewFile.original_name} className={btnPrimary}>Download</a>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!settingsFile} onOpenChange={() => setSettingsFile(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="truncate pr-8">File settings</DialogTitle>
            <DialogDescription className="truncate">{settingsFile?.original_name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-5">
            {featureFlags.file_expiration && (
              <div>
                <SelectField fieldId="fs-expiry" label="Expiration" value={fileExpiry} onChange={setFileExpiry}
                  options={[{ value: "", label: "No change" }, { value: "1", label: "1 hour" }, { value: "24", label: "24 hours" }, { value: "168", label: "7 days" }, { value: "720", label: "30 days" }, { value: "0", label: "Remove expiration" }]} />
                {settingsFile?.expires_at && <p className="mt-1.5 text-xs text-muted-foreground">Currently expires {new Date(settingsFile.expires_at).toLocaleString()}.</p>}
              </div>
            )}
            {featureFlags.password_protection && (
              <PasswordField fieldId="fs-password" label="Password" optional value={filePassword} onChange={setFilePassword}
                placeholder={settingsFile?.has_password ? "Type a new one to change it" : "No password"}
                hint={settingsFile?.has_password ? "This file is password protected. Leave empty to keep it." : undefined} />
            )}
            {featureFlags.password_protection && !!settingsFile?.has_password && (
              <CheckField label="Remove the password" checked={removePassword} onChange={setRemovePassword} />
            )}
            {featureFlags.folders && folders.length > 0 && (
              <SelectField fieldId="fs-folder" label="Folder" value={settingsFile?.folder_id || ""} onChange={(v) => moveToFolder(settingsFile.id, v || null)}
                options={[{ value: "", label: "No folder" }, ...folders.map((f: any) => ({ value: f.id, label: f.name }))]} />
            )}
            {featureFlags.file_notes && <TextAreaField fieldId="fs-notes" label="Description" optional value={fileDescription} onChange={setFileDescription} placeholder="A note shown with the file" />}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className={btnSecondary} onClick={() => setSettingsFile(null)}>Cancel</button>
            <button type="button" className={btnPrimary} onClick={saveFileSettings}>Save</button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showNewFolderDialog} onOpenChange={setShowNewFolderDialog}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>New folder</DialogTitle>
            <DialogDescription className="sr-only">Enter a name for the new folder.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); if (newFolderDialogName.trim()) { createFolder(); setShowNewFolderDialog(false); } }} className="space-y-4">
            <TextField fieldId="nf-name" label="Folder name" value={newFolderDialogName} onChange={setNewFolderDialogName} autoFocus autoComplete="off" />
            <div className="flex justify-end gap-2">
              <button type="button" className={btnSecondary} onClick={() => setShowNewFolderDialog(false)}>Cancel</button>
              <button type="submit" className={btnPrimary} disabled={!newFolderDialogName.trim()}>Create folder</button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!moveToFolderFile} onOpenChange={() => setMoveToFolderFile(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Move file</DialogTitle>
            <DialogDescription className="truncate">{moveToFolderFile?.original_name}</DialogDescription>
          </DialogHeader>
          {folders.length === 0 ? (
            <p className="text-sm text-muted-foreground">There are no folders yet. Create one first.</p>
          ) : (
            <div role="group" aria-label="Folders" className="max-h-64 space-y-1 overflow-y-auto">
              {[{ id: null as string | null, name: "No folder" }, ...folders].map((f: any) => (
                <button key={f.id ?? "none"} type="button" aria-pressed={(moveToFolderFile?.folder_id || null) === f.id}
                  onClick={() => { moveToFolder(moveToFolderFile.id, f.id); setMoveToFolderFile(null); }}
                  className={cn("flex min-h-11 w-full items-center rounded-md border px-3 text-left text-sm", (moveToFolderFile?.folder_id || null) === f.id ? "border-primary bg-primary/10" : "border-border hover:bg-white/5")}>
                  {f.name}
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function FilePreview({ upload }: { upload: any }) {
  const url = `/api/files/${upload.file_path}`;
  const category = getMimeCategory(upload.mime_type);
  if (category === "image") return <img src={mediaUrl(upload.id, "display")} alt={upload.original_name} className="mx-auto max-h-[60vh] max-w-full rounded object-contain" />;
  if (category === "video") return <video src={url} controls className="mx-auto max-h-[60vh] max-w-full rounded" />;
  if (category === "audio") return <AudioPlayer src={url} title={upload.original_name} />;
  if (category === "pdf") return <iframe src={url} title={upload.original_name} className="h-[60vh] w-full rounded border border-border" />;
  return <p className="py-10 text-center text-sm text-muted-foreground">No preview for this file type. Use Download or Open page.</p>;
}
