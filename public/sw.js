/* Receives photos from the phone's share sheet ("Share > RXShare") and hands them to the Photos page, which uploads them. */
const CACHE = "rxshare-incoming";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== "/share-target") return;
  event.respondWith((async () => {
    const form = await event.request.formData();
    const cache = await caches.open(CACHE);
    let n = 0;
    for (const file of form.getAll("files")) {
      if (typeof file === "string" || !file.size) continue;
      await cache.put(`/incoming/${Date.now()}-${n++}`, new Response(file, {
        headers: { "Content-Type": file.type, "X-File-Name": encodeURIComponent(file.name), "X-Last-Modified": String(file.lastModified) },
      }));
    }
    return Response.redirect("/dashboard/photos", 303);
  })());
});
