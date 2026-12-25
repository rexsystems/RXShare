import { execute, query } from "~/.server/db";
import { inList } from "~/.server/db/dialect";
import { getStorage } from "~/.server/storage";

/** Removes files that are already in the trash, for good: the original, everything generated from it, and the row. */
export async function purge(uploads: any[]): Promise<number> {
  const storage = await getStorage();
  for (const u of uploads) {
    for (const path of [u.file_path, u.thumbnail_path, u.preview_path, u.display_path]) if (path) await storage.delete(path);
    await execute("DELETE FROM uploads WHERE id = ?", [u.id]);
  }
  for (const userId of new Set(uploads.map((u) => u.user_id))) await recountUsage(userId);
  return uploads.length;
}

export async function deleteForever(userId: string, ids: string[]): Promise<Promise<number>> {
  if (ids.length === 0) return Promise.resolve(0);
  return purge(await query(`SELECT * FROM uploads WHERE user_id = ? AND deleted_at IS NOT NULL AND id IN ${inList(ids)}`, [userId, ...ids]));
}

/** Files in the trash still take up disk space, so they count until they are deleted for good. */
export async function recountUsage(userId: string): Promise<number> {
  const used = (await query<{ used: number }>("SELECT COALESCE(SUM(file_size), 0) AS used FROM uploads WHERE user_id = ?", [userId]))[0].used;
  await execute("UPDATE user_settings SET disk_used = ? WHERE user_id = ? AND disk_used != ?", [used, userId, used]);
  return used;
}
