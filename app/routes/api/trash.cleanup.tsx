import { getSession } from "~/.server/session";
import { isAdmin } from "~/.server/auth";
import { query } from "~/.server/db";
import { purge } from "~/.server/trash";
import { validateCsrf } from "~/.server/csrf";
import { rateLimit } from "~/.server/rate-limit";

export async function action({ request }: { request: Request }) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const csrfError = await validateCsrf(request);
  if (csrfError) return csrfError;

  const limited = rateLimit("trash-cleanup", request, 5, 10 * 60 * 1000);
  if (limited) return limited;

  const session = await getSession(request);
  if (!session || !await isAdmin(session.user.id)) return Response.json({ error: "Forbidden" }, { status: 403 });

  // Find all uploads trashed more than 30 days ago
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const expired = await query<any>("SELECT * FROM uploads WHERE deleted_at IS NOT NULL AND deleted_at < ?", [cutoff]);

  return Response.json({ ok: true, deleted: await purge(expired) });
}
