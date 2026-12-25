import { ZipArchive } from "archiver";
import { PassThrough, Readable } from "stream";
import { getStorage } from "~/.server/storage";

/** Streams a zip while reading one file at a time, so an album of thousands of photos never sits in memory. */
export async function zipResponse(files: { file_path: string; original_name: string }[], zipName: string): Promise<Response> {
  const storage = await getStorage();
  const used = new Set<string>();
  const uniqueName = (original: string) => {
    const clean = (original || "file").replace(/[\\/\0]/g, "_");
    const dot = clean.lastIndexOf(".");
    const [base, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
    let name = clean;
    for (let n = 1; used.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`;
    used.add(name.toLowerCase());
    return name;
  };

  const archive = new ZipArchive({ zlib: { level: 0 } }); // photos and videos are already compressed
  const out = new PassThrough();
  let aborted = false;
  const closed = new Promise<void>((resolve) => out.on("close", () => { aborted = true; resolve(); }));
  archive.on("error", (err: Error) => out.destroy(err));
  archive.pipe(out);

  void (async () => {
    for (const file of files) {
      if (aborted) return;
      let data: Buffer;
      try { data = await storage.read(file.file_path); } catch { continue; } // a missing file should not cost the whole download
      const added = new Promise<void>((resolve) => archive.once("entry", () => resolve()));
      archive.append(data, { name: uniqueName(file.original_name) });
      await Promise.race([added, closed]);
    }
    if (!aborted) await archive.finalize();
  })().catch((err) => out.destroy(err));

  const safeName = zipName.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 80) || "rxshare";
  return new Response(Readable.toWeb(out) as ReadableStream<Uint8Array>, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="rxshare-download.zip"; filename*=UTF-8''${encodeURIComponent(safeName)}.zip`,
      "Cache-Control": "no-store",
    },
  });
}
