import { getSession } from "~/.server/session";
import { query } from "~/.server/db";
import { inList } from "~/.server/db/dialect";
import { zipResponse } from "~/.server/zip";
import { idList } from "~/.server/api";
import { rateLimit } from "~/.server/rate-limit";
import { validateCsrf } from "~/.server/csrf";
import { isFeatureEnabled } from "~/.server/features";
import { isAdmin } from "~/.server/auth";

export async function action({ request }: { request: Request }) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const csrfError = await validateCsrf(request);
  if (csrfError) return csrfError;

  const limited = rateLimit("zip-download", request, 10, 10 * 60 * 1000);
  if (limited) return limited;

  const session = await getSession(request);
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!await isFeatureEnabled("zip_download", await isAdmin(session.user.id))) return Response.json({ error: "Feature disabled" }, { status: 403 });

  const ids = idList((await request.json()).ids);
  if (ids.length === 0) return Response.json({ error: "No files selected" }, { status: 400 });

  // Fetch uploads owned by this user
  const uploads = await query<any>(
    `SELECT file_path, original_name FROM uploads WHERE user_id = ? AND deleted_at IS NULL AND id IN ${inList(ids)} ORDER BY taken_at`,
    [session.user.id, ...ids]
  );
  if (uploads.length === 0) return Response.json({ error: "No files found" }, { status: 404 });

  return zipResponse(uploads, "rxshare-download");
}
