import type { MiddlewareFunction } from "react-router";
import { captchaSources } from "~/.server/captcha";
import { queryOne } from "~/.server/db";

// React Router injects inline scripts for hydration, so 'unsafe-inline' is required for script-src.
const csp = (captcha: string) => [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${captcha}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://cdn.694206767.xyz https://tile.openstreetmap.org",
  "media-src 'self' blob:",
  `connect-src 'self'${captcha}`,
  `frame-src 'self'${captcha}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

/**
 * Browsers throw away "Secure" cookies that arrive over plain HTTP, which made signing in impossible at
 * http://192.168.x.x:6910 on a home network. Sites with an https:// base URL always keep the flag.
 */
async function dropSecureFlag(response: Response) {
  const cookies = response.headers.getSetCookie();
  if (!cookies.some((c) => /;\s*Secure/i.test(c))) return;
  try {
    const base = (await queryOne<{ base_url: string | null }>("SELECT base_url FROM system_settings LIMIT 1"))?.base_url || process.env.BASE_URL || "";
    if (base.trim().toLowerCase().startsWith("https://")) return;
  } catch {}
  response.headers.delete("Set-Cookie");
  for (const c of cookies) response.headers.append("Set-Cookie", c.replace(/;\s*Secure/i, ""));
}

/** Applies security headers to every response. Handlers that set their own value (e.g. raw file serving) win. */
export const securityHeaders: MiddlewareFunction<Response> = async ({ request }, next) => {
  const response = await next();
  const set = (k: string, v: string) => { if (!response.headers.has(k)) response.headers.set(k, v); };

  set("X-Content-Type-Options", "nosniff");
  set("X-Frame-Options", "SAMEORIGIN");
  set("Referrer-Policy", "strict-origin-when-cross-origin");
  set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  set("Content-Security-Policy", csp(await captchaSources()));

  const proto = (request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.replace(":", "")).split(",")[0].trim();
  if (proto === "https") set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  else await dropSecureFlag(response);

  return response;
};
