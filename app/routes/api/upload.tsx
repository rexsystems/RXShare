import { rm } from "fs/promises";
import { getClientIp } from "~/.server/audit";
import { validateCsrf } from "~/.server/csrf";
import { discard, receiveForm, receiveRaw } from "~/.server/incoming";
import { assertFits, ingest, uploadError, uploadResponse } from "~/.server/ingest";
import { rateLimit } from "~/.server/rate-limit";
import { requestUser } from "~/.server/request-user";

/** The account that uploads, or the response that turns the request away */
async function check(request: Request): Promise<{ userId: string; viaToken: boolean } | Response> {
  const csrfError = await validateCsrf(request); // skipped for API tokens
  if (csrfError) return csrfError;
  const auth = await requestUser(request);
  // Only failed attempts are limited tightly: a phone sending its whole camera roll is normal use
  if (!auth) return rateLimit("upload-unauthorized", request, 30, 10 * 60 * 1000) || Response.json({ error: "Unauthorized" }, { status: 401 });
  return rateLimit("upload", request, 6000, 10 * 60 * 1000) || auth;
}

/**
 * One file per request, either as a form field called "file" or as the plain request body with its name in X-File-Name.
 * Session cookie or "Authorization: Bearer <API token>".
 */
export async function action({ request }: { request: Request }) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const auth = await check(request);
  if (auth instanceof Response) { await discard(request); return auth; }

  let path: string | null = null;
  try {
    // Check the announced size first, so a hopeless upload is refused before it is sent
    const settings = await assertFits(auth.userId, 0);
    const announced = Number(request.headers.get("Content-Length")) || 0;
    const rawName = request.headers.get("X-File-Name");
    await assertFits(auth.userId, rawName ? announced : Math.max(0, announced - 64 * 1024)); // a form is a little larger than its file

    const file = rawName
      ? await receiveRaw(request, decodeURIComponent(rawName), settings.max_upload_size)
      : await receiveForm(request, settings.max_upload_size);
    path = file.path;
    const option = (name: string, header: string) => file.fields[name] ?? request.headers.get(header);

    const result = await ingest({
      userId: auth.userId, path: file.path, name: file.name, type: file.type, size: file.size,
      private: option("visibility", "X-Visibility") === "private",
      modified: option("modified", "X-Modified"),
      folder: auth.viaToken ? settings.sharex_folder_name || "ShareX" : null,
      ip: getClientIp(request),
    });
    return await uploadResponse(request, result, settings.duplicate_handling === "reuse");
  } catch (err: any) {
    if (path) await rm(path, { force: true });
    await discard(request);
    return uploadError(err);
  }
}
