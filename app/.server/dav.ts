import crypto from "crypto";
import { rename, rm, stat } from "fs/promises";
import { nanoid } from "nanoid";
import { getClientIp } from "~/.server/audit";
import { execute, query, queryOne } from "~/.server/db";
import { discard, incomingPath, receiveRaw, UploadError } from "~/.server/incoming";
import { assertFits, ingest } from "~/.server/ingest";
import { rateLimit } from "~/.server/rate-limit";
import { tokenUser } from "~/.server/request-user";
import { mediaKind, resolveMime } from "~/.server/media/mime";
import { processMedia } from "~/.server/media/process";
import { safeContentType, serveFile } from "~/.server/serve";

/**
 * A WebDAV folder for apps that back up a phone (PhotoSync, FolderSync, rclone and others).
 *
 * It is a drop box rather than a view of the library. The app sees what it sent, under the names it used, which is how
 * it knows what is left to do. Nothing it does here can delete a photo: DELETE and overwriting only change this list.
 * And a photo deleted in RXShare stays on the list, so the next backup does not bring it back.
 */
interface Entry { id: string; path_key: string; parent_key: string; path: string; is_folder: number; file_size: number; modified_at: string; upload_id: string | null }

const key = (path: string) => crypto.createHash("sha1").update(path).digest("hex");
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const text = (status: number, body = "", headers: Record<string, string> = {}) => new Response(body || null, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...headers } });

/** Names apps use while a file is on its way. It becomes a photo once it is renamed to its real name. */
const isPartial = (path: string) => /(^[.~])|\.(tmp|temp|part|partial|filepart|tacitpart|crdownload|upload)$|~$/i.test(baseName(path));
const partialPath = (userId: string, path: string) => incomingPath(`dav-${key(`${userId}:${path}`)}`);

function cleanPath(raw: string): string {
  let decoded: string;
  try { decoded = decodeURIComponent(raw); } catch { throw new UploadError("Bad path", 400); }
  const parts = decoded.split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === ".." || /[\x00-\x1f]/.test(p)) || decoded.length > 1000) throw new UploadError("Bad path", 400);
  return `/${parts.join("/")}`.normalize("NFC");
}

const find = (userId: string, path: string) => queryOne<Entry>("SELECT * FROM backup_files WHERE user_id = ? AND path_key = ?", [userId, key(path)]);

async function put(userId: string, path: string, entry: { folder?: boolean; size?: number; modified?: string; uploadId?: string | null }) {
  const values = [entry.folder ? 1 : 0, entry.size ?? 0, entry.modified ?? new Date().toISOString(), entry.uploadId ?? null];
  const { changes } = await execute("INSERT OR IGNORE INTO backup_files (is_folder, file_size, modified_at, upload_id, id, user_id, path_key, parent_key, path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [...values, nanoid(), userId, key(path), key(parentOf(path)), path]);
  if (changes === 0) await execute("UPDATE backup_files SET is_folder = ?, file_size = ?, modified_at = ?, upload_id = ? WHERE user_id = ? AND path_key = ?", [...values, userId, key(path)]);
}

/** Folders above a path. Strict WebDAV would refuse the upload instead; several apps count on it just working. */
async function ensureParents(userId: string, path: string) {
  for (let p = parentOf(path); p !== "/"; p = parentOf(p)) {
    const { changes } = await execute("INSERT OR IGNORE INTO backup_files (id, user_id, path_key, parent_key, path, is_folder, modified_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
      [nanoid(), userId, key(p), key(parentOf(p)), p, new Date().toISOString()]);
    if (changes === 0) return;
  }
}

/** The entry and everything below it */
async function subtree(userId: string, entry: Entry): Promise<Entry[]> {
  const all = [entry];
  for (let i = 0; i < all.length; i++) {
    if (all[i].is_folder) all.push(...await query<Entry>("SELECT * FROM backup_files WHERE user_id = ? AND parent_key = ?", [userId, all[i].path_key]));
  }
  return all;
}

/** For apps with temporary names isPartial() does not know: the file was taken for a document until now */
async function renameUpload(userId: string, id: string, from: string, to: string) {
  const row = await queryOne<any>("SELECT id, file_path, mime_type, original_name FROM uploads WHERE id = ? AND user_id = ? AND original_name = ?", [id, userId, from]);
  if (!row || from === to) return;
  const mime = mediaKind(row.mime_type) ? row.mime_type : resolveMime(null, to);
  await execute("UPDATE uploads SET original_name = ?, mime_type = ? WHERE id = ?", [to, mime, id]);
  if (mime !== row.mime_type) await processMedia({ ...row, original_name: to, mime_type: mime });
}

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "");
const href = (path: string, folder: boolean) => `/dav${path === "/" ? "" : path.split("/").map(encodeURIComponent).join("/")}${folder ? "/" : ""}`;

function describe(e: Pick<Entry, "path" | "is_folder" | "file_size" | "modified_at" | "id">, quota?: { used: number; limit: number }): string {
  const modified = new Date(e.modified_at);
  return `<d:response><d:href>${xml(href(e.path, !!e.is_folder))}</d:href><d:propstat><d:prop>`
    + `<d:displayname>${xml(baseName(e.path) || "RXShare")}</d:displayname>`
    + `<d:getlastmodified>${modified.toUTCString()}</d:getlastmodified><d:creationdate>${modified.toISOString()}</d:creationdate>`
    + (e.is_folder
      ? "<d:resourcetype><d:collection/></d:resourcetype>"
      : `<d:resourcetype/><d:getcontentlength>${e.file_size}</d:getcontentlength><d:getcontenttype>${xml(resolveMime(null, e.path))}</d:getcontenttype><d:getetag>"${e.id}-${e.file_size}"</d:getetag>`)
    + (quota ? `<d:quota-used-bytes>${quota.used}</d:quota-used-bytes>${quota.limit ? `<d:quota-available-bytes>${Math.max(0, quota.limit - quota.used)}</d:quota-available-bytes>` : ""}` : "")
    + "</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>";
}
const multistatus = (body: string) => new Response(`<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:">${body}</d:multistatus>`, { status: 207, headers: { "Content-Type": "application/xml; charset=utf-8" } });

async function signIn(request: Request): Promise<string | Response> {
  const header = request.headers.get("Authorization");
  const challenge = (body: string) => text(401, body, { "WWW-Authenticate": 'Basic realm="RXShare backup", charset="UTF-8"' });
  // Most apps ask without a login first and answer the challenge, so only wrong logins count as attempts
  if (!header) return challenge("Sign in with your username and a backup password from Settings.");
  const [kind, value = ""] = header.split(" ");
  const password = /^basic$/i.test(kind) ? Buffer.from(value, "base64").toString("utf8").split(":").slice(1).join(":") : value;
  const userId = password ? await tokenUser(password.trim(), "backup") : null;
  if (userId) return userId;
  return rateLimit("dav-login", request, 30, 10 * 60 * 1000) ?? challenge("That is not a backup password. Create one in Settings, Phone backup.");
}

/** X-OC-Mtime: what Nextcloud-style clients send so a file keeps its date */
function sentDate(request: Request): Date | null {
  const seconds = Number(request.headers.get("X-OC-Mtime"));
  return seconds > 0 && seconds < 1e11 ? new Date(seconds * 1000) : null;
}

export async function handleDav(request: Request, rawPath: string): Promise<Response> {
  const method = request.headers.get("X-Dav-Method");
  if (!method) return text(405);
  if (method === "OPTIONS") return new Response(null, { status: 200, headers: { DAV: "1", Allow: "OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, MOVE", "MS-Author-Via": "DAV" } });

  const user = await signIn(request);
  if (typeof user !== "string") { await discard(request); return user; }

  try {
    const response = await respond(request, method, user, cleanPath(rawPath));
    await discard(request);
    return response;
  } catch (err: any) {
    await discard(request);
    if (err instanceof UploadError) return text(err.message === "Quota exceeded" ? 507 : err.status, err.message);
    if (err?.code === "ENOSPC") return text(507, "The server's disk is full");
    console.error("[rxshare] Backup request failed:", err);
    return text(500, "Something went wrong on the server");
  }
}

async function respond(request: Request, method: string, userId: string, path: string): Promise<Response> {
  const root: Entry = { id: "root", path_key: key("/"), parent_key: "", path: "/", is_folder: 1, file_size: 0, modified_at: new Date().toISOString(), upload_id: null };
  const entry = path === "/" ? root : await find(userId, path);

  /** Adds a received file to the library and to the list */
  const store = async (file: { path: string; size: number; type: string }, to: string, modified: Date | null) => {
    const { upload } = await ingest({
      userId, path: file.path, name: baseName(to), type: file.type, size: file.size, private: true,
      modified: modified?.toISOString() ?? null, ip: getClientIp(request),
    });
    await ensureParents(userId, to);
    await put(userId, to, { size: file.size, modified: modified?.toISOString(), uploadId: upload.id });
  };

  switch (method) {
    case "PROPFIND": {
      if (request.headers.get("Depth") === "infinity") {
        return new Response('<?xml version="1.0" encoding="utf-8"?>\n<d:error xmlns:d="DAV:"><d:propfind-finite-depth/></d:error>', { status: 403, headers: { "Content-Type": "application/xml; charset=utf-8" } });
      }
      if (!entry) {
        const waiting = await stat(partialPath(userId, path)).catch(() => null);
        return waiting ? multistatus(describe({ id: "partial", path, is_folder: 0, file_size: waiting.size, modified_at: waiting.mtime.toISOString() })) : text(404, "Not found");
      }
      const settings = await queryOne<{ disk_used: number; disk_quota: number }>("SELECT disk_used, disk_quota FROM user_settings WHERE user_id = ?", [userId]);
      const children = entry.is_folder && request.headers.get("Depth") !== "0"
        ? await query<Entry>("SELECT * FROM backup_files WHERE user_id = ? AND parent_key = ?", [userId, entry.path_key]) : [];
      return multistatus(describe(entry, entry.is_folder && settings ? { used: settings.disk_used, limit: settings.disk_quota } : undefined) + children.map((c) => describe(c)).join(""));
    }

    case "GET":
    case "HEAD": {
      if (!entry) return text(404, "Not found");
      if (entry.is_folder) return text(200, "This address is for backup apps such as PhotoSync or FolderSync. Your photos are in RXShare itself.");
      const upload = entry.upload_id ? await queryOne<any>("SELECT file_path, mime_type FROM uploads WHERE id = ? AND user_id = ? AND deleted_at IS NULL", [entry.upload_id, userId]) : null;
      if (method === "HEAD") {
        return new Response(null, { headers: { "Content-Length": String(entry.file_size), "Content-Type": resolveMime(null, path), "Last-Modified": new Date(entry.modified_at).toUTCString(), ETag: `"${entry.id}-${entry.file_size}"` } });
      }
      if (!upload) return text(410, "This file was deleted in RXShare");
      return serveFile(request, upload.file_path, { contentType: safeContentType(upload.mime_type), fileName: baseName(path), download: true, cache: "none" });
    }

    case "PUT": {
      if (path === "/" || entry?.is_folder) return text(409, "There is a folder with this name");
      if (request.headers.get("Content-Range")) return text(400, "Partial uploads are not supported");
      const settings = await assertFits(userId, Number(request.headers.get("Content-Length")) || 0);
      const file = await receiveRaw(request, baseName(path), settings.max_upload_size);
      const modified = sentDate(request);
      if (isPartial(path)) await rename(file.path, partialPath(userId, path));
      else await store(file, path, modified);
      return text(entry ? 204 : 201, "", { ...(modified ? { "X-OC-MTime": "accepted" } : {}) });
    }

    case "MKCOL": {
      if (entry) return text(405, "Already exists");
      await ensureParents(userId, path);
      await put(userId, path, { folder: true });
      return text(201);
    }

    case "DELETE": {
      if (path === "/") return text(403, "The backup folder itself cannot be deleted");
      if (!entry) {
        const waiting = partialPath(userId, path);
        if (!await stat(waiting).catch(() => null)) return text(404, "Not found");
        await rm(waiting, { force: true });
        return text(204);
      }
      for (const e of await subtree(userId, entry)) await execute("DELETE FROM backup_files WHERE id = ?", [e.id]);
      return text(204);
    }

    case "MOVE": {
      const destination = request.headers.get("Destination");
      if (!destination) return text(400, "No destination");
      const url = new URL(destination, request.url);
      if (!/^\/dav\/./.test(url.pathname)) return text(502, "The destination has to be in the backup folder");
      const to = cleanPath(url.pathname.slice(4));
      if (to === path) return text(403, "Source and destination are the same");
      if (to.startsWith(`${path}/`) || path === "/") return text(403, "A folder cannot move into itself");
      const target = await find(userId, to);
      if (target && request.headers.get("Overwrite")?.toUpperCase() === "F") return text(412, "Already exists");

      const waiting = await stat(partialPath(userId, path)).catch(() => null);
      if (waiting) {
        if (target?.is_folder) return text(409, "There is a folder with this name");
        if (isPartial(to)) await rename(partialPath(userId, path), partialPath(userId, to));
        else await store({ path: partialPath(userId, path), size: waiting.size, type: "" }, to, sentDate(request));
        return text(target ? 204 : 201);
      }
      if (!entry) return text(404, "Not found");
      if (target) for (const e of await subtree(userId, target)) await execute("DELETE FROM backup_files WHERE id = ?", [e.id]);
      await ensureParents(userId, to);
      for (const e of await subtree(userId, entry)) {
        const moved = to + e.path.slice(path.length);
        await execute("UPDATE backup_files SET path = ?, path_key = ?, parent_key = ? WHERE id = ?", [moved, key(moved), key(parentOf(moved)), e.id]);
      }
      if (entry.upload_id) await renameUpload(userId, entry.upload_id, baseName(path), baseName(to));
      return text(target ? 204 : 201);
    }

    case "PROPPATCH": {
      if (!entry) return text(404, "Not found");
      // The only property apps set is the file's date; anything else is accepted and forgotten
      const body = (await request.text()).slice(0, 20_000);
      const value = body.match(/<[^>/]*(?:getlastmodified|lastmodified|Win32LastModifiedTime)[^>]*>([^<]+)</i)?.[1]?.trim();
      const date = value ? new Date(/^\d+$/.test(value) ? Number(value) * 1000 : value) : null;
      if (date && !Number.isNaN(date.getTime()) && entry !== root) await execute("UPDATE backup_files SET modified_at = ? WHERE id = ?", [date.toISOString(), entry.id]);
      return multistatus(`<d:response><d:href>${xml(href(path, !!entry.is_folder))}</d:href><d:propstat><d:prop/><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`);
    }
  }
  return text(405, "", { Allow: "OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, MOVE" });
}
