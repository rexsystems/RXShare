import { nanoid } from "nanoid";
import crypto from "crypto";
import { getSession } from "~/.server/session";
import { query, queryOne, execute } from "~/.server/db";
import { getStorage } from "~/.server/storage";
import { parseWallClock } from "~/.server/media/dates";
import { mediaKind, resolveMime } from "~/.server/media/mime";
import { MEDIA_VERSION, processMedia } from "~/.server/media/process";
import { getBaseUrl } from "~/.server/base-url";
import { rateLimit } from "~/.server/rate-limit";
import { verifyApiToken } from "~/.server/auth";
import { validateCsrf } from "~/.server/csrf";
import { logAudit, getClientIp } from "~/.server/audit";
import { dispatchWebhook } from "~/.server/webhooks";
import { verifyCaptcha } from "~/.server/captcha";

async function authenticateRequest(request: Request): Promise<{ user: any; isApiToken: boolean } | null> {
  const session = await getSession(request);
  if (session) return { user: session.user, isApiToken: false };
  const auth = request.headers.get("Authorization");
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7);
    const result = verifyApiToken(token);
    if (result) {
      execute("UPDATE api_tokens SET last_used_at = ? WHERE user_id = ?", [new Date().toISOString(), result.user_id]);
      const user = queryOne<any>("SELECT id, email, username FROM users WHERE id = ?", [result.user_id]);
      if (user) return { user, isApiToken: true };
    }
  }
  return null;
}

export async function action({ request }: { request: Request }) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  // CSRF protection (skipped for Bearer token auth)
  const csrfError = await validateCsrf(request);
  if (csrfError) return csrfError;

  // CAPTCHA verification (skipped for Bearer token / API uploads)
  const captchaError = await verifyCaptcha(request, "upload");
  if (captchaError) return captchaError;

  const auth = await authenticateRequest(request);
  if (!auth) {
    // Only failed attempts are limited tightly: a phone sending its whole camera roll is normal use
    return rateLimit("upload-unauthorized", request, 30, 10 * 60 * 1000) || Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const limited = rateLimit("upload", request, 6000, 10 * 60 * 1000);
  if (limited) return limited;
  const { user, isApiToken } = auth;

  const settings = queryOne<any>("SELECT * FROM user_settings WHERE user_id = ?", [user.id]);
  if (!settings) return Response.json({ error: "User settings not found" }, { status: 500 });
  if (!settings.is_active) return Response.json({ error: "Account deactivated" }, { status: 403 });

  const formData = await request.formData();
  const file = formData.get("file") as File | null;
  if (!file || typeof file === "string") return Response.json({ error: "No file provided" }, { status: 400 });
  // Photos uploaded to the library stay private whatever the account's default is; sharing is a separate step
  const isPublic = formData.get("visibility") === "private" ? 0 : settings.default_public ? 1 : 0;
  const mimeType = resolveMime(file.type, file.name);

  if (file.size > settings.max_upload_size) return Response.json({ error: "File too large" }, { status: 413 });
  if (settings.disk_used + file.size > settings.disk_quota) return Response.json({ error: "Quota exceeded" }, { status: 413 });

  const ext = (file.name.split(".").pop() || "bin").replace(/[^a-zA-Z0-9]/g, "").slice(0, 10) || "bin";
  const fileName = `${nanoid(16)}.${ext}`;
  const filePath = `${user.id}/${fileName}`;

  const storage = await getStorage();

  // Read file into buffer to compute SHA-256 hash for duplicate detection
  const buffer = Buffer.from(await file.arrayBuffer());
  const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");

  // Check for duplicates for the same user
  const duplicateHandling = settings.duplicate_handling || "reject";
  const existing = queryOne<any>("SELECT * FROM uploads WHERE user_id = ? AND file_hash = ? AND deleted_at IS NULL", [user.id, fileHash]);
  
  if (existing) {
    if (duplicateHandling === "reject") {
      return Response.json({ error: "Duplicate file", existingId: existing.id, existingName: existing.original_name }, { status: 409 });
    } else if (duplicateHandling === "reuse") {
      // Return existing file URL
      const baseUrl = getBaseUrl(request);
      return Response.json({
        id: existing.id,
        url: `${baseUrl}/v/${existing.file_name}`,
        raw_url: `${baseUrl}/api/raw/${existing.file_name}`,
        thumbnail_url: existing.thumbnail_path ? `${baseUrl}/api/files/${existing.thumbnail_path}` : null,
        delete_url: `${baseUrl}/api/delete/${existing.id}`,
        file_name: existing.file_name,
        reused: true,
      });
    }
    // If "allow", continue with upload
  }

  await storage.save(filePath, buffer);

  const uploadId = nanoid();
  const now = new Date().toISOString();

  // Auto-assign to ShareX folder for API token uploads
  let folderId: string | null = null;
  if (isApiToken) {
    const folderName = settings.sharex_folder_name || "ShareX";
    const existing = queryOne<any>("SELECT id FROM folders WHERE user_id = ? AND name = ?", [user.id, folderName]);
    if (existing) {
      folderId = existing.id;
    } else {
      folderId = nanoid();
      execute("INSERT INTO folders (id, user_id, name) VALUES (?, ?, ?)", [folderId, user.id, folderName]);
    }
  }

  execute(
    "INSERT INTO uploads (id, user_id, file_name, original_name, mime_type, file_size, file_path, is_public, file_hash, folder_id, media_version, media_kind, taken_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [uploadId, user.id, fileName, file.name, mimeType, file.size, filePath, isPublic, fileHash, folderId, MEDIA_VERSION, mediaKind(mimeType), now.slice(0, 19), now, now]
  );
  // The browser sends when the file was last changed, for photos that carry no date of their own
  const { thumbnailPath } = await processMedia(
    { id: uploadId, file_path: filePath, mime_type: mimeType, original_name: file.name },
    { data: buffer, fallbackDate: parseWallClock(formData.get("modified")) }
  );

  execute("UPDATE user_settings SET disk_used = disk_used + ? WHERE user_id = ?", [file.size, user.id]);

  logAudit("upload", { userId: user.id, targetType: "upload", targetId: uploadId, details: file.name, ip: getClientIp(request) });
  dispatchWebhook("upload", { id: uploadId, fileName, originalName: file.name, size: file.size, mimeType });

  const baseUrl = getBaseUrl(request);
  return Response.json({
    id: uploadId,
    url: `${baseUrl}/v/${fileName}`,
    raw_url: `${baseUrl}/api/raw/${fileName}`,
    thumbnail_url: thumbnailPath ? `${baseUrl}/api/files/${thumbnailPath}` : null,
    delete_url: `${baseUrl}/api/delete/${uploadId}`,
    file_name: fileName,
  });
}
