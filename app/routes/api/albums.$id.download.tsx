import { fail, requireUser } from "~/.server/api";
import { query, queryOne } from "~/.server/db";
import { rateLimit } from "~/.server/rate-limit";
import { zipResponse } from "~/.server/zip";

export async function loader({ request, params }: { request: Request; params: { id: string } }) {
  const user = await requireUser(request, "zip_download");
  const limited = rateLimit("zip-download", request, 30, 10 * 60 * 1000);
  if (limited) return limited;
  const album = await queryOne<any>("SELECT id, name FROM albums WHERE id = ? AND user_id = ?", [params.id, user.id]);
  if (!album) return fail("Album not found", 404);
  return zipResponse(
    await query("SELECT u.file_path, u.original_name FROM album_uploads au JOIN uploads u ON u.id = au.upload_id WHERE au.album_id = ? AND u.deleted_at IS NULL ORDER BY u.taken_at", [album.id]),
    album.name
  );
}
