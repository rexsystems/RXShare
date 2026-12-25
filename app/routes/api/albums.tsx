import { nanoid } from "nanoid";
import { cleanText, fail, idList, readJson, requireUser } from "~/.server/api";
import { execute, queryOne, transaction } from "~/.server/db";
import type { Statement } from "~/.server/db/adapter";
import { inList } from "~/.server/db/dialect";
import { getAlbums } from "~/.server/library";

export async function loader({ request }: { request: Request }) {
  const user = await requireUser(request, "photo_library");
  return Response.json(await getAlbums(user.id));
}

export async function action({ request }: { request: Request }) {
  const user = await requireUser(request, "photo_library");
  const body = await readJson(request);
  const now = new Date().toISOString();

  if (request.method === "POST") {
    const name = cleanText(body.name, 120);
    if (!name) return fail("Give the album a name");
    const id = nanoid();
    const ids = idList(body.ids);
    const statements: Statement[] = [["INSERT INTO albums (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", [id, user.id, name, cleanText(body.description, 1000), now, now]]];
    if (ids.length) statements.push([`INSERT OR IGNORE INTO album_uploads (album_id, upload_id, added_at) SELECT ?, id, ? FROM uploads WHERE user_id = ? AND media_kind IS NOT NULL AND id IN ${inList(ids)}`, [id, now, user.id, ...ids]]);
    await transaction(statements);
    return Response.json({ id, name });
  }

  const album = await queryOne<any>("SELECT * FROM albums WHERE id = ? AND user_id = ?", [body.id, user.id]);
  if (!album) return fail("Album not found", 404);

  if (request.method === "PATCH") {
    const name = body.name === undefined ? album.name : cleanText(body.name, 120);
    if (!name) return fail("Give the album a name");
    const description = body.description === undefined ? album.description : cleanText(body.description, 1000);
    const cover = body.coverId === undefined ? album.cover_id : (await queryOne<any>("SELECT upload_id FROM album_uploads WHERE album_id = ? AND upload_id = ?", [album.id, body.coverId]))?.upload_id ?? null;
    await execute("UPDATE albums SET name = ?, description = ?, cover_id = ?, updated_at = ? WHERE id = ?", [name, description, cover, now, album.id]);
    return Response.json({ ok: true });
  }

  if (request.method === "DELETE") {
    await execute("DELETE FROM albums WHERE id = ?", [album.id]); // the photos stay; only the album and its links go
    return Response.json({ ok: true });
  }
  return fail("Method not allowed", 405);
}
