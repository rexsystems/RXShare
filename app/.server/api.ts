import { isAdmin } from "~/.server/auth";
import { validateCsrf } from "~/.server/csrf";
import { getFeatureFlagsMap, isFeatureEnabled } from "~/.server/features";
import { getSession } from "~/.server/session";

export const fail = (error: string, status = 400) => Response.json({ error }, { status });

/** Signed-in user of a JSON API. Throws the ready-made 401/403 response otherwise; changes also need the CSRF token. */
export async function requireUser(request: Request, feature?: string): Promise<{ id: string; username: string | null }> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    const csrf = await validateCsrf(request);
    if (csrf) throw csrf;
  }
  const session = await getSession(request);
  if (!session) throw fail("Unauthorized", 401);
  if (feature && !await isFeatureEnabled(feature, await isAdmin(session.user.id))) throw fail("Feature disabled", 403);
  return session.user;
}

/** Signed-in user of a dashboard page. Sends visitors to the login page, and to Files when the photo library is switched off. */
export async function requirePage(request: Request, feature = "photo_library") {
  const session = await getSession(request);
  if (!session) throw new Response(null, { status: 302, headers: { Location: "/auth/login" } });
  const features = await getFeatureFlagsMap(await isAdmin(session.user.id));
  if (!features[feature]) throw new Response(null, { status: 302, headers: { Location: "/dashboard" } });
  return { user: session.user, features };
}

export async function readJson(request: Request): Promise<any> {
  try { return (await request.json()) ?? {}; } catch { throw fail("Invalid request body"); }
}

export const cleanText = (v: unknown, max: number): string | null =>
  typeof v === "string" ? v.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "").trim().slice(0, max) || null : null;

/** A list of ids from the client: strings only, no repeats, capped */
export function idList(v: unknown, max = 5000): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 64))].slice(0, max);
}
