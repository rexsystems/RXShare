/** Browsers often send no type (or a generic one) for phone formats, so fall back to the file extension. */
const BY_EXT: Record<string, string> = {
  heic: "image/heic", heif: "image/heif", avif: "image/avif", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  webp: "image/webp", gif: "image/gif", tif: "image/tiff", tiff: "image/tiff", bmp: "image/bmp", svg: "image/svg+xml",
  mp4: "video/mp4", m4v: "video/x-m4v", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
  avi: "video/x-msvideo", "3gp": "video/3gpp", mts: "video/mp2t", m2ts: "video/mp2t",
};

export function resolveMime(type: string | null | undefined, name: string): string {
  if (type && type !== "application/octet-stream") return type;
  return BY_EXT[name.split(".").pop()?.toLowerCase() || ""] || type || "application/octet-stream";
}

export function mediaKind(mime: string): "image" | "video" | null {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  return null;
}

export const isHeic = (mime: string) => mime === "image/heic" || mime === "image/heif";

/** Image types every current browser can draw from an <img> tag */
const WEB_IMAGES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"]);
export const isWebImage = (mime: string) => WEB_IMAGES.has(mime);
