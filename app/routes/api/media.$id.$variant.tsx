import { checkAccess } from "~/.server/access";
import { queryOne } from "~/.server/db";
import { isWebImage } from "~/.server/media/mime";
import { safeContentType, serveFile, type Caching } from "~/.server/serve";
import { resolveShare, sharedUpload } from "~/.server/shares";

/**
 * Photos and videos by id. thumb: grid size. display: fills a screen, metadata removed. original: the uploaded file.
 * Opened by the owner, by anyone if the file is public, or through ?share=CODE for what that link covers.
 */
export async function loader({ params, request }: { params: { id: string; variant: string }; request: Request }) {
  const url = new URL(request.url);
  const shareCode = url.searchParams.get("share");
  let upload: any;
  let cache: Caching;
  let originals = true;

  if (shareCode) {
    const link = await resolveShare(shareCode, request);
    if (link.state !== "open") return new Response("Not Found", { status: 404 });
    upload = await sharedUpload(link.share, params.id);
    originals = !!link.share.allow_download;
    cache = "private"; // the link can be revoked, so shared caches must not keep a copy
  } else {
    upload = await queryOne<any>("SELECT * FROM uploads WHERE id = ?", [params.id]);
    const access = await checkAccess(upload, request);
    if (!access.ok) return new Response("Not Found", { status: 404 });
    cache = access.publicCache ? "public" : access.isOwner ? "private" : "none";
  }
  if (!upload) return new Response("Not Found", { status: 404 });

  if (params.variant === "thumb") {
    return upload.thumbnail_path ? serveFile(request, upload.thumbnail_path, { contentType: "image/webp", cache }) : new Response("Not Found", { status: 404 });
  }
  if (params.variant === "social") {
    return upload.preview_path ? serveFile(request, upload.preview_path, { contentType: "image/webp", cache }) : new Response("Not Found", { status: 404 });
  }
  if (params.variant === "display" && upload.display_path) return serveFile(request, upload.display_path, { contentType: "image/webp", cache });

  // Videos and animations have no reduced version: they play from the original even on view-only links
  const playable = upload.media_kind === "video" || (upload.animated && isWebImage(upload.mime_type));
  const download = url.searchParams.get("download") === "1";
  if (params.variant === "display" ? playable || originals : params.variant === "original" && (originals || (playable && !download))) {
    return serveFile(request, upload.file_path, { contentType: safeContentType(upload.mime_type), fileName: upload.original_name, download, cache });
  }
  return new Response("Not Found", { status: 404 });
}
