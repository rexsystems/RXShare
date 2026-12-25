import { posix } from "path";
import { checkAccess, findByPath } from "~/.server/access";
import { safeContentType, serveFile, type Caching } from "~/.server/serve";

const mimeMap: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg",
  pdf: "application/pdf", json: "application/json", css: "text/css", txt: "text/plain", md: "text/plain",
};

export async function loader({ request }: { request: Request }) {
  let path: string;
  try { path = decodeURIComponent(new URL(request.url).pathname.replace("/api/files/", "")).replace(/\\/g, "/"); }
  catch { return new Response("Bad Request", { status: 400 }); }
  path = posix.resolve("/", path).slice(1);
  if (!path) return new Response("Not Found", { status: 404 });

  const upload = await findByPath(path);
  // Avatars are the only stored files without an upload row that are meant to be public
  if (!upload && !path.startsWith("avatars/")) return new Response("Not Found", { status: 404 });

  let cache: Caching = "brief"; // a new avatar keeps the old path
  if (upload) {
    const access = await checkAccess(upload, request);
    if (!access.ok) return new Response(access.reason === "password" ? "Password required" : access.reason === "expired" ? "This link has expired" : "Not Found", { status: access.status });
    cache = access.publicCache ? "public" : access.isOwner ? "private" : "none";
  }

  const isOriginal = upload?.file_path === path;
  const contentType = isOriginal ? upload!.mime_type : mimeMap[path.split(".").pop()?.toLowerCase() || ""];
  return serveFile(request, path, { contentType: safeContentType(contentType), cache, fileName: isOriginal ? upload!.original_name : undefined });
}
