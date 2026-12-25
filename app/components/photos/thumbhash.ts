import { thumbHashToDataURL } from "thumbhash";

const cache = new Map<string, string>();

/** A ~25-byte hash turned into a blurred preview, shown while the real thumbnail loads */
export function hashToImage(hash: string | null): string | undefined {
  if (!hash) return undefined;
  let url = cache.get(hash);
  if (!url) {
    try { url = thumbHashToDataURL(Uint8Array.from(atob(hash), (c) => c.charCodeAt(0))); } catch { return undefined; }
    if (cache.size > 4000) cache.clear();
    cache.set(hash, url);
  }
  return url;
}
