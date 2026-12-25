import { execute, query } from "~/.server/db";
import { getStorage } from "~/.server/storage";

/** Removes files that are already in the trash, for good: the original, everything generated from it, and the row. */
export async function purge(uploads: any[]): Promise<number> {
  const storage = await getStorage();
  for (const u of uploads) {
    for (const path of [u.file_path, u.thumbnail_path, u.preview_path, u.display_path]) if (path) await storage.delete(path);
    execute("DELETE FROM uploads WHERE id = ?", [u.id]);
  }
  for (const userId of new Set(uploads.map((u) => u.user_id))) recountUsage(userId);
  return uploads.length;
}

export function deleteForever(userId: string, ids: string[]): Promise<number> {
  return purge(query("SELECT * FROM uploads WHERE user_id = ? AND deleted_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))", [userId, JSON.stringify(ids)]));
}

/** Files in the trash still take up disk space, so they count until they are deleted for good. */
export function recountUsage(userId: string): number {
  const used = query<{ used: number }>("SELECT COALESCE(SUM(file_size), 0) AS used FROM uploads WHERE user_id = ?", [userId])[0].used;
  execute("UPDATE user_settings SET disk_used = ? WHERE user_id = ? AND disk_used != ?", [used, userId, used]);
  return used;
}
