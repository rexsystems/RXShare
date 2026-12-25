const CACHE = "rxshare-incoming";

/** Files the phone's share sheet handed to the service worker (see public/sw.js). Each is returned once. */
export async function takeSharedFiles(): Promise<File[]> {
  if (typeof caches === "undefined" || !(await caches.has(CACHE).catch(() => false))) return [];
  const cache = await caches.open(CACHE);
  const files: File[] = [];
  for (const request of await cache.keys()) {
    const res = await cache.match(request);
    if (!res) continue;
    const name = decodeURIComponent(res.headers.get("X-File-Name") || "photo.jpg");
    files.push(new File([await res.blob()], name, { type: res.headers.get("Content-Type") || "", lastModified: Number(res.headers.get("X-Last-Modified")) || Date.now() }));
  }
  await caches.delete(CACHE);
  return files;
}
