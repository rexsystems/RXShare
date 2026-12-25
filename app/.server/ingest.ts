import { rm } from "fs/promises";
import { nanoid } from "nanoid";
import { wakeIndexer } from "~/.server/ai/indexer";
import { logAudit } from "~/.server/audit";
import { getBaseUrl } from "~/.server/base-url";
import { execute, queryOne } from "~/.server/db";
import { hashFile, tooLarge, UploadError } from "~/.server/incoming";
import { parseWallClock } from "~/.server/media/dates";
import { mediaKind, resolveMime } from "~/.server/media/mime";
import { MEDIA_VERSION, processMedia } from "~/.server/media/process";
import { getStorage } from "~/.server/storage";
import { dispatchWebhook } from "~/.server/webhooks";
import { withinLimit } from "~/lib/limits";

export interface IngestOptions {
  userId: string;
  /** a complete file on this machine. It is moved or removed, also when something fails. */
  path: string;
  name: string;
  type: string;
  size: number;
  /** uploads to the photo library stay private whatever the account's default is */
  private?: boolean;
  /** when the file was last changed on the sender's clock, for photos without a date of their own */
  modified?: string | null;
  /** put it in a folder of this name, created when missing */
  folder?: string | null;
  ip?: string;
}

export interface IngestResult { upload: any; duplicate: boolean }

/** Limits of an account, and whether a file of this size still fits */
export async function assertFits(userId: string, size: number): Promise<any> {
  const settings = await queryOne<any>("SELECT * FROM user_settings WHERE user_id = ?", [userId]);
  if (!settings) throw new UploadError("User settings not found", 500);
  if (!settings.is_active) throw new UploadError("Account deactivated", 403);
  if (!withinLimit(size, settings.max_upload_size)) throw tooLarge();
  if (!withinLimit(settings.disk_used + size, settings.disk_quota)) throw new UploadError("Quota exceeded", 413);
  return settings;
}

const folderLocks = new Map<string, Promise<string>>();
/** Finds or creates a folder. Several files arriving together share one lookup, so they do not each create their own. */
function folderNamed(userId: string, name: string): Promise<string> {
  const key = `${userId}:${name}`;
  const running = folderLocks.get(key);
  if (running) return running;
  const lookup = (async () => {
    const existing = await queryOne<{ id: string }>("SELECT id FROM folders WHERE user_id = ? AND name = ?", [userId, name]);
    if (existing) return existing.id;
    const id = nanoid();
    await execute("INSERT INTO folders (id, user_id, name) VALUES (?, ?, ?)", [id, userId, name]);
    return id;
  })().finally(() => folderLocks.delete(key));
  folderLocks.set(key, lookup);
  return lookup;
}

/** Takes a received file into storage and the database, and prepares it for the photo library. */
export async function ingest(o: IngestOptions): Promise<IngestResult> {
  try {
    const settings = await assertFits(o.userId, o.size);
    const hash = await hashFile(o.path);

    const mode = settings.duplicate_handling || "reject";
    if (mode !== "allow") {
      const existing = await queryOne<any>("SELECT * FROM uploads WHERE user_id = ? AND file_hash = ? AND deleted_at IS NULL LIMIT 1", [o.userId, hash]);
      if (existing) return { upload: existing, duplicate: true };
    }

    const name = o.name.replace(/[\x00-\x1f]/g, "").slice(0, 500) || "file";
    const ext = (name.includes(".") ? name.split(".").pop()! : "bin").replace(/[^a-zA-Z0-9]/g, "").slice(0, 10) || "bin";
    const fileName = `${nanoid(16)}.${ext}`;
    const filePath = `${o.userId}/${fileName}`;
    const mime = resolveMime(o.type, name);
    const id = nanoid();
    const now = new Date().toISOString();
    const folderId = o.folder ? await folderNamed(o.userId, o.folder) : null;

    const storage = await getStorage();
    await storage.saveFile(filePath, o.path);
    try {
      await execute(
        "INSERT INTO uploads (id, user_id, file_name, original_name, mime_type, file_size, file_path, is_public, file_hash, folder_id, media_version, media_kind, taken_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, o.userId, fileName, name, mime, o.size, filePath, o.private || !settings.default_public ? 0 : 1, hash, folderId, MEDIA_VERSION, mediaKind(mime), now.slice(0, 19), now, now]
      );
    } catch (err) { await storage.delete(filePath); throw err; }
    await execute("UPDATE user_settings SET disk_used = disk_used + ? WHERE user_id = ?", [o.size, o.userId]);

    // Plain local storage already moved the file; otherwise the received copy is still here, unencrypted and nearby
    await processMedia({ id, file_path: filePath, mime_type: mime, original_name: name }, {
      localFile: storage.localPath?.(filePath) ?? o.path, fallbackDate: parseWallClock(o.modified),
    });

    wakeIndexer();
    await logAudit("upload", { userId: o.userId, targetType: "upload", targetId: id, details: name, ip: o.ip });
    void dispatchWebhook("upload", { id, fileName, originalName: name, size: o.size, mimeType: mime }).catch(() => {});
    return { upload: await queryOne<any>("SELECT * FROM uploads WHERE id = ?", [id]), duplicate: false };
  } finally {
    await rm(o.path, { force: true });
  }
}

/** What API clients such as ShareX read back */
export async function uploadResponse(request: Request, { upload, duplicate }: IngestResult, reuse: boolean): Promise<Response> {
  if (duplicate && !reuse) return Response.json({ error: "Duplicate file", existingId: upload.id, existingName: upload.original_name }, { status: 409 });
  const base = await getBaseUrl(request);
  return Response.json({
    id: upload.id,
    url: `${base}/v/${upload.file_name}`,
    raw_url: `${base}/api/raw/${upload.file_name}`,
    thumbnail_url: upload.thumbnail_path ? `${base}/api/files/${upload.thumbnail_path}` : null,
    delete_url: `${base}/api/delete/${upload.id}`,
    file_name: upload.file_name,
    ...(duplicate ? { reused: true } : {}),
  });
}

/** An upload that did not work out, in words the uploader can act on */
export function uploadError(err: any): Response {
  if (err instanceof UploadError) return Response.json({ error: err.message }, { status: err.status });
  if (err?.code === "ENOSPC") return Response.json({ error: "The server's disk is full" }, { status: 507 });
  if (err?.message === "aborted" || err?.code === "ECONNRESET") return Response.json({ error: "The upload was cut off" }, { status: 400 }); // nobody is left to read this
  console.error("[rxshare] Upload failed:", err);
  return Response.json({ error: "The server could not save this file" }, { status: 500 });
}
