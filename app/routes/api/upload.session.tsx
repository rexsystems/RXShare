import { cleanText, fail, readJson, requireUser } from "~/.server/api";
import { getClientIp } from "~/.server/audit";
import { queryOne } from "~/.server/db";
import { uploadError, uploadResponse } from "~/.server/ingest";
import { rateLimit } from "~/.server/rate-limit";
import { appendUpload, openUpload, type SessionState } from "~/.server/upload-sessions";

/**
 * Uploads in pieces, for the web app.
 * POST /api/upload/session               { name, type, size, modified, private } -> { id, offset }
 * PUT  /api/upload/session/:id?offset=n  the next bytes                          -> { id, offset }, or the finished upload
 */
export async function action({ request, params }: { request: Request; params: { id?: string } }) {
  const user = await requireUser(request);
  const limited = rateLimit("upload-pieces", request, 20000, 10 * 60 * 1000);
  if (limited) return limited;
  const attempt = (request.headers.get("X-Attempt") || "").slice(0, 40);

  const answer = async (state: SessionState) => {
    if (!state.result) return Response.json(state);
    const settings = await queryOne<any>("SELECT duplicate_handling FROM user_settings WHERE user_id = ?", [user.id]);
    return uploadResponse(request, state.result, settings?.duplicate_handling === "reuse");
  };

  try {
    if (request.method === "POST" && !params.id) {
      const body = await readJson(request);
      const size = Number(body.size);
      const name = cleanText(body.name, 500);
      if (!name || !Number.isSafeInteger(size) || size < 0) return fail("Invalid file");
      return await answer(await openUpload(user.id, {
        name, size, type: cleanText(body.type, 100) ?? "", modified: cleanText(body.modified, 30), private: body.private === true,
      }, attempt));
    }
    if (request.method === "PUT" && params.id) {
      const offset = Number(new URL(request.url).searchParams.get("offset"));
      return await answer(await appendUpload(user.id, params.id, offset, attempt, request.body, getClientIp(request)));
    }
    return fail("Method not allowed", 405);
  } catch (err) {
    if (err instanceof Response) return err;
    return uploadError(err);
  }
}
