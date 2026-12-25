import { nanoid } from "nanoid";
import { getSession } from "~/.server/session";
import { query, execute } from "~/.server/db";
import { generateToken } from "~/lib/utils-format";
import { hashApiToken } from "~/.server/auth";
import { rateLimit } from "~/.server/rate-limit";
import { validateCsrf } from "~/.server/csrf";

export async function loader({ request }: { request: Request }) {
  const session = await getSession(request);
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const tokens = await query<any>("SELECT id, name, scope, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC", [session.user.id]);
  return Response.json(tokens);
}

export async function action({ request }: { request: Request }) {
  // CSRF protection
  const csrfError = await validateCsrf(request);
  if (csrfError) return csrfError;

  const session = await getSession(request);
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 });

  if (request.method === "POST") {
    // Rate limit: 10 token creations per hour
    const limited = rateLimit("tokens", request, 10, 60 * 60 * 1000);
    if (limited) return limited;

    const { name, scope } = await request.json();
    if (!name?.trim()) return Response.json({ error: "Name required" }, { status: 400 });
    const token = generateToken();
    const tokenHash = hashApiToken(token);
    await execute("INSERT INTO api_tokens (id, user_id, token, name, scope, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [nanoid(), session.user.id, tokenHash, String(name).trim().slice(0, 100), scope === "backup" ? "backup" : "upload", new Date().toISOString()]);
    return Response.json({ token });
  }

  if (request.method === "DELETE") {
    const { id } = await request.json();
    await execute("DELETE FROM api_tokens WHERE id = ? AND user_id = ?", [id, session.user.id]);
    return Response.json({ ok: true });
  }

  return new Response("Method not allowed", { status: 405 });
}
