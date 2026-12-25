import { cleanText, fail, idList, readJson, requireUser } from "~/.server/api";
import { getClientIp, logAudit } from "~/.server/audit";
import { execute, query, queryOne, transaction } from "~/.server/db";
import { rateLimit } from "~/.server/rate-limit";
import { deleteForever } from "~/.server/trash";
import { dispatchWebhook } from "~/.server/webhooks";

const UPDATES: Record<string, string> = {
  favorite: "is_favorite = 1", unfavorite: "is_favorite = 0",
  archive: "is_archived = 1", unarchive: "is_archived = 0",
  public: "is_public = 1", private: "is_public = 0",
  restore: "deleted_at = NULL",
};

/** One action on many files. Only touches files that belong to the signed-in user; other ids are ignored. */
export async function action({ request }: { request: Request }) {
  if (request.method !== "POST") return fail("Method not allowed", 405);
  const user = await requireUser(request);
  const limited = rateLimit("library-batch", request, 600, 10 * 60 * 1000);
  if (limited) return limited;

  const body = await readJson(request);
  const ids = idList(body.ids);
  if (ids.length === 0) return fail("No files selected");
  const now = new Date().toISOString();

  if (body.action === "delete") {
    return Response.json({ ok: true, count: await deleteForever(user.id, ids) });
  }

  if (body.action === "add_to_album" || body.action === "remove_from_album") {
    const album = queryOne<any>("SELECT id FROM albums WHERE id = ? AND user_id = ?", [body.albumId, user.id]);
    if (!album) return fail("Album not found", 404);
    const count = transaction(() => {
      let n = 0;
      for (const id of ids) {
        n += body.action === "add_to_album"
          ? execute("INSERT OR IGNORE INTO album_uploads (album_id, upload_id, added_at) SELECT ?, id, ? FROM uploads WHERE id = ? AND user_id = ? AND media_kind IS NOT NULL", [album.id, now, id, user.id]).changes
          : execute("DELETE FROM album_uploads WHERE album_id = ? AND upload_id = ?", [album.id, id]).changes;
      }
      execute("UPDATE albums SET updated_at = ? WHERE id = ?", [now, album.id]);
      return n;
    });
    return Response.json({ ok: true, count });
  }

  if (body.action === "trash") {
    const rows = query<any>(`SELECT id, file_name, original_name FROM uploads WHERE user_id = ? AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))`, [user.id, JSON.stringify(ids)]);
    transaction(() => { for (const r of rows) execute("UPDATE uploads SET deleted_at = ? WHERE id = ?", [now, r.id]); });
    for (const r of rows) {
      logAudit("delete", { userId: user.id, targetType: "upload", targetId: r.id, details: r.original_name, ip: getClientIp(request) });
      dispatchWebhook("delete", { id: r.id, fileName: r.file_name, originalName: r.original_name });
    }
    return Response.json({ ok: true, count: rows.length });
  }

  if (body.action === "date") {
    // "2026-12-25T10:30" from a date field, kept as the camera's own clock
    const value = cleanText(body.takenAt, 19);
    if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value) || Number.isNaN(Date.parse(`${value}Z`))) return fail("Invalid date");
    const full = value.length === 16 ? `${value}:00` : value;
    const count = transaction(() => ids.reduce((n, id) => n + execute("UPDATE uploads SET taken_at = ?, taken_at_manual = 1, updated_at = ? WHERE id = ? AND user_id = ?", [full, now, id, user.id]).changes, 0));
    return Response.json({ ok: true, count });
  }

  const set = Object.hasOwn(UPDATES, body.action) ? UPDATES[body.action] : null;
  if (!set) return fail("Unknown action");
  const count = transaction(() => ids.reduce((n, id) => n + execute(`UPDATE uploads SET ${set}, updated_at = ? WHERE id = ? AND user_id = ?`, [now, id, user.id]).changes, 0));
  return Response.json({ ok: true, count });
}
