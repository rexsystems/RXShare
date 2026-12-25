import { nanoid } from "nanoid";
import { cleanText, fail, idList, readJson, requireUser } from "~/.server/api";
import { hashPassword } from "~/.server/auth";
import { execute, queryOne, transaction } from "~/.server/db";
import { rateLimit } from "~/.server/rate-limit";
import { getShares } from "~/.server/library";
import { newShareCode } from "~/.server/shares";

export async function loader({ request }: { request: Request }) {
  const user = await requireUser(request, "photo_library");
  return Response.json(getShares(user.id));
}

function parseExpiry(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw fail("Invalid expiration date");
  if (date < new Date()) throw fail("The expiration date must be in the future");
  return date.toISOString();
}

export async function action({ request }: { request: Request }) {
  const user = await requireUser(request, "photo_library");
  const body = await readJson(request);

  if (request.method === "POST") {
    const limited = rateLimit("share-create", request, 100, 10 * 60 * 1000);
    if (limited) return limited;
    const album = body.albumId ? queryOne<any>("SELECT id FROM albums WHERE id = ? AND user_id = ?", [body.albumId, user.id]) : null;
    const ids = body.albumId ? [] : idList(body.ids);
    if (body.albumId && !album) return fail("Album not found", 404);
    if (!album && ids.length === 0) return fail("Nothing selected to share");

    const password = typeof body.password === "string" && body.password ? await hashPassword(body.password.slice(0, 128)) : null;
    const expires = parseExpiry(body.expiresAt);
    const [id, code] = [nanoid(), newShareCode()];
    transaction(() => {
      execute(
        "INSERT INTO share_links (id, code, user_id, album_id, title, password_hash, expires_at, allow_download, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, code, user.id, album?.id ?? null, cleanText(body.title, 120), password, expires, body.allowDownload === false ? 0 : 1, new Date().toISOString()]
      );
      for (const upload of ids) execute("INSERT OR IGNORE INTO share_link_uploads (share_link_id, upload_id) SELECT ?, id FROM uploads WHERE id = ? AND user_id = ? AND deleted_at IS NULL AND media_kind IS NOT NULL", [id, upload, user.id]);
    });
    return Response.json({ id, code });
  }

  const share = queryOne<any>("SELECT * FROM share_links WHERE id = ? AND user_id = ?", [body.id, user.id]);
  if (!share) return fail("Link not found", 404);

  if (request.method === "PATCH") {
    const password = body.password === undefined ? share.password_hash : body.password ? await hashPassword(String(body.password).slice(0, 128)) : null;
    const expires = body.expiresAt === undefined ? share.expires_at : parseExpiry(body.expiresAt);
    const download = body.allowDownload === undefined ? share.allow_download : body.allowDownload ? 1 : 0;
    execute("UPDATE share_links SET password_hash = ?, expires_at = ?, allow_download = ? WHERE id = ?", [password, expires, download, share.id]);
    return Response.json({ ok: true });
  }
  if (request.method === "DELETE") {
    execute("DELETE FROM share_links WHERE id = ?", [share.id]);
    return Response.json({ ok: true });
  }
  return fail("Method not allowed", 405);
}
