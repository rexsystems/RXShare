import crypto from "crypto";
import { getStorage } from "~/.server/storage";

/** Types that could run scripts on this origin are sent as plain downloads */
const DANGEROUS = new Set(["text/html", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/xml", "text/javascript", "application/javascript"]);
export const safeContentType = (mime: string | null | undefined) => (!mime || DANGEROUS.has(mime) ? "application/octet-stream" : mime);

function parseRange(header: string, total: number): { start: number; end: number } | null {
  const match = header.match(/bytes=(\d*)-(\d*)/);
  if (!match || (!match[1] && !match[2])) return null;
  let start = match[1] ? parseInt(match[1], 10) : 0;
  let end = match[2] ? parseInt(match[2], 10) : total - 1;
  if (!match[1]) { // "bytes=-500" means the last 500 bytes
    start = Math.max(0, total - end);
    end = total - 1;
  }
  if (start > end || start >= total) return null;
  return { start, end: Math.min(end, total - 1) };
}

/** RFC 6266: an ASCII fallback plus the real name, so "vacanță.jpg" survives the download */
function disposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

/** public: any cache, for good. brief: any cache, for minutes. private: only this browser. none: nowhere. */
export type Caching = "public" | "brief" | "private" | "none";

interface ServeOptions {
  contentType: string;
  fileName?: string;
  download?: boolean;
  cache: Caching;
}

const CACHE = {
  public: "public, max-age=31536000, immutable",
  brief: "public, max-age=300",
  private: "private, max-age=31536000, immutable",
  none: "private, no-store",
};

/** Streams a stored file with range support (video seeking), conditional requests and headers that keep uploads inert. */
export async function serveFile(request: Request, path: string, opts: ServeOptions): Promise<Response> {
  const storage = await getStorage();
  let size: number;
  try { size = await storage.getSize(path); } catch { return new Response("Not Found", { status: 404 }); }

  const etag = `"${crypto.createHash("sha1").update(`${path}:${size}`).digest("hex").slice(0, 20)}"`;
  const headers: Record<string, string> = {
    "Content-Type": opts.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": CACHE[opts.cache],
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    ...(opts.fileName ? { "Content-Disposition": disposition(opts.download ? "attachment" : "inline", opts.fileName) } : {}),
  };
  if (opts.cache === "private" || opts.cache === "none") headers.Vary = "Cookie";
  // Chrome refuses to open PDFs inside a sandboxed response
  if (opts.contentType === "application/pdf") headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'";

  if (opts.cache !== "none" && request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });

  const rangeHeader = request.headers.get("Range");
  if (rangeHeader) {
    const range = parseRange(rangeHeader, size);
    if (!range) return new Response("Range Not Satisfiable", { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    const { stream } = await storage.readRangeStream(path, range.start, range.end);
    return new Response(stream, {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${range.start}-${range.end}/${size}`, "Content-Length": String(range.end - range.start + 1) },
    });
  }
  try {
    const { stream } = await storage.readStream(path);
    return new Response(stream, { headers: { ...headers, "Content-Length": String(size) } });
  } catch {
    return new Response("Not Found", { status: 404 });
  }
}
