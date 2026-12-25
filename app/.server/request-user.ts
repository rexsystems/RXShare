import { verifyApiToken, type TokenScope } from "~/.server/auth";
import { execute, queryOne } from "~/.server/db";
import { getSession } from "~/.server/session";

/** Accepts a session cookie or an API token */
export async function requestUser(request: Request): Promise<{ userId: string; viaToken: boolean } | null> {
  const session = await getSession(request);
  if (session) return { userId: session.user.id, viaToken: false };
  const auth = request.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const userId = await tokenUser(auth.slice(7).trim());
  return userId ? { userId, viaToken: true } : null;
}

/** The account behind an API token, or null when the token is unknown, meant for something else, or the account switched off */
export async function tokenUser(token: string, scope: TokenScope = "upload"): Promise<string | null> {
  const found = await verifyApiToken(token, scope);
  if (!found) return null;
  const settings = await queryOne<{ is_active: number }>("SELECT is_active FROM user_settings WHERE user_id = ?", [found.user_id]);
  if (settings?.is_active === 0) return null;
  const now = Date.now();
  if (now - Date.parse(found.last_used_at || "1970-01-01") > 60_000) {
    await execute("UPDATE api_tokens SET last_used_at = ? WHERE id = ?", [new Date(now).toISOString(), found.id]);
  }
  return found.user_id;
}
