import { execute, query } from "~/.server/db";
import { wakeIndexer } from "~/.server/ai/indexer";
import { mediaKind, resolveMime } from "./mime";
import { MEDIA_VERSION, processMedia } from "./process";

/** Brings uploads from before the photo library (or from an older media version) up to date, one at a time. */
async function run() {
  let done = 0;
  for (;;) {
    const rows = await query<any>(
      `SELECT id, file_path, mime_type, original_name, thumbnail_path, preview_path FROM uploads
       WHERE media_version < ? ORDER BY created_at DESC LIMIT 100`,
      [MEDIA_VERSION]
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      const mime = resolveMime(row.mime_type, row.original_name);
      if (mime !== row.mime_type && mediaKind(mime)) {
        await execute("UPDATE uploads SET mime_type = ? WHERE id = ?", [mime, row.id]);
        row.mime_type = mime;
      }
      await processMedia(row);
      if (mediaKind(mime)) {
        done++;
        await new Promise((r) => setTimeout(r, 25)); // leave room for visitors
      }
    }
  }
  if (done) console.log(`[rxshare] Photo library: prepared ${done} existing ${done === 1 ? "file" : "files"}.`);
}

let started = false;
export function startBackfill() {
  if (started) return;
  started = true;
  setTimeout(() => {
    run().catch((err) => console.warn("[rxshare] Photo library backfill stopped:", err?.message)).finally(wakeIndexer); // smart search reads the thumbnails made here
  }, 1000).unref();
}
