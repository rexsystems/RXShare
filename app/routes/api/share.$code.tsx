import { fail, readJson } from "~/.server/api";
import { verifyPassword } from "~/.server/auth";
import { queryOne } from "~/.server/db";
import { signCookieValue } from "~/.server/file-password";
import { rateLimit } from "~/.server/rate-limit";
import { resolveShare, shareCookieId, shareInfo, sharedAssets, sharedFiles, sharedUpload } from "~/.server/shares";
import { toDetails } from "~/.server/library";
import { zipResponse } from "~/.server/zip";

/** Visitor side of a share link. GET ?asset=ID for details, GET ?download for everything as a zip. */
export async function loader({ params, request }: { params: { code: string }; request: Request }) {
  const link = await resolveShare(params.code, request);
  if (link.state !== "open" || !link.share.allow_download) return fail("Not found", 404);
  const q = new URL(request.url).searchParams;

  const assetId = q.get("asset");
  if (assetId) {
    const row = await sharedUpload(link.share, assetId);
    if (!row) return fail("Not found", 404);
    return Response.json({ ...toDetails(row, []), isPublic: false, fileName: "" });
  }
  if (q.has("download")) {
    const limited = rateLimit("share-zip", request, 10, 10 * 60 * 1000);
    if (limited) return limited;
    return zipResponse(await sharedFiles(link.share), (await shareInfo(link.share, (await sharedAssets(link.share)).slice(0, 1))).title);
  }
  return fail("Not found", 404);
}

/** Checks the password of a protected link and remembers this browser for an hour. */
export async function action({ params, request }: { params: { code: string }; request: Request }) {
  if (request.method !== "POST") return fail("Method not allowed", 405);
  const limited = rateLimit("share-unlock", request, 10, 5 * 60 * 1000);
  if (limited) return limited;
  const { password } = await readJson(request);
  const link = await resolveShare(params.code, request);
  if (link.state === "missing" || link.state === "expired") return fail("This link no longer works", 404);
  const hash = (await queryOne<any>("SELECT password_hash FROM share_links WHERE id = ?", [link.share.id]))?.password_hash;
  if (hash && !(typeof password === "string" && (await verifyPassword(password, hash)))) return fail("That password is not right.", 403);
  const id = shareCookieId(link.share);
  return Response.json({ ok: true }, {
    headers: { "Set-Cookie": `pw_${id}=${signCookieValue(id)}; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}` },
  });
}
