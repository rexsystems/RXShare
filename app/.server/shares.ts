import { customAlphabet } from "nanoid";
import { hasUnlockCookie } from "~/.server/access";
import { query, queryOne } from "~/.server/db";
import { ASSET_COLUMNS, albumCover, toAsset } from "~/.server/library";
import type { Asset } from "~/lib/photos";

/** Unguessable, and without characters people mix up when reading a link aloud */
export const newShareCode = customAlphabet("23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ", 20);

export interface ShareRow {
  id: string; code: string; user_id: string; album_id: string | null; title: string | null;
  password_hash: string | null; expires_at: string | null; allow_download: number; views: number;
}
export type ShareState = { state: "missing" } | { state: "expired" } | { state: "locked"; share: ShareRow } | { state: "open"; share: ShareRow };

/** Cookie name for "this browser entered the right password" */
export const shareCookieId = (share: { id: string }) => `share-${share.id}`;

export async function resolveShare(code: string | null | undefined, request: Request): Promise<ShareState> {
  const share = code ? await queryOne<ShareRow & { is_active: number | null }>(
    "SELECT s.*, us.is_active FROM share_links s LEFT JOIN user_settings us ON us.user_id = s.user_id WHERE s.code = ?", [code]
  ) : undefined;
  if (!share || share.is_active === 0) return { state: "missing" };
  if (share.expires_at && new Date(share.expires_at) < new Date()) return { state: "expired" };
  if (share.password_hash && !hasUnlockCookie(request, shareCookieId(share))) return { state: "locked", share };
  return { state: "open", share };
}

const scope = (share: ShareRow) =>
  share.album_id
    ? { join: "album_uploads m ON m.upload_id = u.id AND m.album_id = ?", id: share.album_id }
    : { join: "share_link_uploads m ON m.upload_id = u.id AND m.share_link_id = ?", id: share.id };

/** An upload as seen through a share: only while it is in the shared set and not in the trash */
export async function sharedUpload(share: ShareRow, uploadId: string): Promise<any | undefined> {
  const s = scope(share);
  return await queryOne(`SELECT u.* FROM uploads u JOIN ${s.join} WHERE u.id = ? AND u.user_id = ? AND u.deleted_at IS NULL`, [s.id, uploadId, share.user_id]);
}

export async function sharedAssets(share: ShareRow): Promise<Asset[]> {
  const s = scope(share);
  return (await query(
    `SELECT ${ASSET_COLUMNS} FROM uploads u JOIN ${s.join} WHERE u.user_id = ? AND u.media_kind IS NOT NULL AND u.deleted_at IS NULL ORDER BY u.taken_at DESC, u.id`,
    [s.id, share.user_id]
  )).map((r) => ({
    ...toAsset(r),
    favorite: false,
    // View-only links hide where a photo was taken and do not offer the original
    ...(share.allow_download ? {} : { place: null, zoomable: false }),
  }));
}

export async function sharedFiles(share: ShareRow): Promise<{ file_path: string; original_name: string }[]> {
  const s = scope(share);
  return await query(`SELECT u.file_path, u.original_name FROM uploads u JOIN ${s.join} WHERE u.user_id = ? AND u.deleted_at IS NULL ORDER BY u.taken_at`, [s.id, share.user_id]);
}

export async function shareInfo(share: ShareRow, assets: Asset[]) {
  const album = share.album_id ? await queryOne<any>("SELECT name, description, cover_id FROM albums WHERE id = ?", [share.album_id]) : null;
  const owner = await queryOne<any>("SELECT username FROM users WHERE id = ?", [share.user_id]);
  const chosen = share.album_id ? (await albumCover(share.album_id, album?.cover_id ?? null))?.id : null;
  const cover = assets.find((a) => a.id === chosen) ?? assets.find((a) => a.thumb) ?? null;
  return { title: album?.name || share.title || "Shared photos", description: album?.description || null, owner: owner?.username || null, cover };
}
