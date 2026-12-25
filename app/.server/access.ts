import { queryOne } from "~/.server/db";
import { verifyCookieSignature } from "~/.server/file-password";
import { getSession } from "~/.server/session";

/** The columns every access decision needs. Select at least these before calling checkAccess. */
export interface AccessRow {
  id: string;
  user_id: string;
  is_public: number;
  password_hash: string | null;
  expires_at: string | null;
  deleted_at: string | null;
}

export type Access =
  | { ok: true; isOwner: boolean; /** safe for CDNs and shared caches */ publicCache: boolean }
  | { ok: false; reason: "missing" | "expired" | "password"; status: 404 | 410 | 403 };

const DENY = {
  missing: { ok: false, reason: "missing", status: 404 },
  expired: { ok: false, reason: "expired", status: 410 },
  password: { ok: false, reason: "password", status: 403 },
} as const;

export function hasUnlockCookie(request: Request, id: string): boolean {
  const cookies = request.headers.get("Cookie") || "";
  const match = cookies.split(/;\s*/).find((c) => c.startsWith(`pw_${id}=`));
  return !!match && verifyCookieSignature(match.slice(`pw_${id}=`.length), id);
}

/**
 * The one place that decides whether a request may see an upload. Every route that shows a file, a thumbnail or
 * its details goes through here, so trash, expiry, visibility and passwords mean the same thing everywhere.
 */
export async function checkAccess(upload: AccessRow | undefined, request: Request): Promise<Access> {
  if (!upload) return DENY.missing;
  const session = await getSession(request);
  if (session?.user.id === upload.user_id) return { ok: true, isOwner: true, publicCache: false };
  if (upload.deleted_at || !upload.is_public) return DENY.missing;
  if (upload.expires_at && new Date(upload.expires_at) < new Date()) return DENY.expired;
  if (upload.password_hash && !hasUnlockCookie(request, upload.id)) return DENY.password;
  return { ok: true, isOwner: false, publicCache: !upload.password_hash && !upload.expires_at };
}

/** SQL for "anyone may list this without a password", for public profile pages */
export const PUBLICLY_LISTED = "is_public = 1 AND deleted_at IS NULL AND password_hash IS NULL AND (expires_at IS NULL OR expires_at > ?)";

export async function findByPath(path: string): Promise<(AccessRow & { original_name: string; file_path: string; mime_type: string }) | undefined> {
  return await queryOne(
    `SELECT id, user_id, is_public, password_hash, expires_at, deleted_at, original_name, file_path, mime_type FROM uploads
     WHERE file_path = ? OR thumbnail_path = ? OR preview_path = ? OR display_path = ?`,
    [path, path, path, path]
  );
}

/** What a public page may know about a file. Whitelisted on purpose: rows also hold hashes, coordinates and camera data. */
export function publicFields(u: any) {
  return {
    id: u.id, file_name: u.file_name, original_name: u.original_name, mime_type: u.mime_type, file_size: u.file_size,
    file_path: u.file_path, thumbnail_path: u.thumbnail_path, preview_path: u.preview_path, display_path: u.display_path,
    views: u.views, downloads: u.downloads, created_at: u.created_at, description: u.description,
  };
}
