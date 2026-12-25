import { nanoid } from "nanoid";
import { createUser, generateToken } from "~/.server/auth";
import { createSessionHeaders } from "~/.server/session";
import { execute, queryOne } from "~/.server/db";
import { markSetupDone, isFirstRun } from "~/.server/db";
import { rateLimit } from "~/.server/rate-limit";
import { validateCsrf } from "~/.server/csrf";
import { verifyCaptcha } from "~/.server/captcha";

export async function action({ request }: { request: Request }) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  // CSRF protection
  const csrfError = await validateCsrf(request);
  if (csrfError) return csrfError;

  // CAPTCHA verification (skip during initial setup)
  if (!isFirstRun()) {
    const captchaError = await verifyCaptcha(request, "signup");
    if (captchaError) return captchaError;
  }

  // Rate limit: 5 signups per 30 minutes per IP
  const limited = rateLimit("signup", request, 5, 30 * 60 * 1000);
  if (limited) return limited;

  const body = await request.json();
  const { email, password, username, isSetup, siteName, baseUrl, captchaProvider, captchaSiteKey, captchaSecretKey, captchaOnLogin, captchaOnSignup, resendApiKey, emailFrom } = body;

  if (!email || !password || !username) return Response.json({ error: "All fields required" }, { status: 400 });

  // Check registration allowed (unless setup on first run)
  const isSetupMode = isSetup && isFirstRun();
  if (!isSetupMode) {
    const sys = await queryOne<any>("SELECT allow_registration FROM system_settings LIMIT 1");
    if (sys && !sys.allow_registration) {
      // Check if invite code is provided
      if (!body.invite_code) return Response.json({ error: "Registration is disabled" }, { status: 403 });
      const invite = await queryOne<any>("SELECT * FROM invites WHERE code = ?", [body.invite_code]);
      if (!invite) return Response.json({ error: "Invalid invite code" }, { status: 403 });
      if (invite.expires_at && new Date(invite.expires_at) < new Date()) return Response.json({ error: "Invite expired" }, { status: 403 });
      if (invite.uses >= invite.max_uses) return Response.json({ error: "Invite fully used" }, { status: 403 });
    }
  }

  // Take the invite's place first, so two people cannot both sign up with its last use
  const invited = !isSetupMode && !!body.invite_code;
  if (invited) {
    const { changes } = await execute("UPDATE invites SET uses = uses + 1 WHERE code = ? AND uses < max_uses", [String(body.invite_code)]);
    if (changes === 0) return Response.json({ error: "Invite fully used" }, { status: 403 });
  }

  let created = false;
  try {
    const user = await createUser(email, password, username);
    created = true;

    if (isSetupMode) {
      // The owner of the server gets no storage limits (0 = unlimited)
      await execute("UPDATE user_settings SET is_admin = 1, disk_quota = 0, max_upload_size = 0 WHERE user_id = ?", [user.id]);
      // Create system settings
      const existing = await queryOne<any>("SELECT id FROM system_settings LIMIT 1");
      if (!existing) {
        await execute(
          "INSERT INTO system_settings (id, site_name, base_url, captcha_provider, captcha_site_key, captcha_secret_key, captcha_on_login, captcha_on_signup, resend_api_key, email_from) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [nanoid(), siteName || "RXShare", baseUrl || null, captchaProvider || "none", captchaSiteKey || null, captchaSecretKey || null, captchaOnLogin ? 1 : 0, captchaOnSignup ? 1 : 0, resendApiKey || null, emailFrom || null]
        );
      }
      markSetupDone();
    }

    if (isSetupMode) {
      // Auto-login for setup
      const token = generateToken(user.id);
      const headers = await createSessionHeaders(token);
      return Response.json({ user }, { headers });
    }

    if (invited) await execute("UPDATE invites SET used_by = ? WHERE code = ?", [user.id, String(body.invite_code)]);

    return Response.json({ user });
  } catch (err: any) {
    if (invited && !created) await execute("UPDATE invites SET uses = uses - 1 WHERE code = ?", [String(body.invite_code)]);
    return Response.json({ error: err.message }, { status: 400 });
  }
}
