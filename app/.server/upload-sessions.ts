import crypto from "crypto";
import { createWriteStream } from "fs";
import { readFile, rm, stat, writeFile } from "fs/promises";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { incomingPath, limiter, UploadError } from "~/.server/incoming";
import { assertFits, ingest, type IngestResult } from "~/.server/ingest";

/**
 * Large files arrive in pieces. That gets them past proxies that cap the size of one request (Cloudflare: 100 MB,
 * nginx: 1 MB unless told otherwise) and lets an upload go on where it stopped after a lost connection or a closed tab.
 */
export interface UploadInfo { name: string; type: string; size: number; modified: string | null; private: boolean }

const busy = new Set<string>();
/** Results the uploader may have missed because the connection dropped while the last piece was being processed */
const finished = new Map<string, { result: IngestResult; until: number }>();

/** The same file from the same person always gets the same id, which is how an interrupted upload is found again */
const sessionId = (userId: string, info: UploadInfo) =>
  crypto.createHash("sha256").update(JSON.stringify([userId, info.name, info.size, info.modified, info.private])).digest("hex").slice(0, 40);
const bytesOf = async (path: string) => (await stat(path).catch(() => null))?.size ?? 0;

export type SessionState = { id: string; offset: number; busy?: boolean; result?: IngestResult };

export async function openUpload(userId: string, info: UploadInfo, attempt: string): Promise<SessionState> {
  const id = sessionId(userId, info);
  const done = finished.get(`${id}:${attempt}`);
  if (done) return { id, offset: info.size, result: done.result };
  if (busy.has(id)) return { id, offset: await bytesOf(incomingPath(`${id}.part`)), busy: true };
  await assertFits(userId, info.size);
  await writeFile(incomingPath(`${id}.json`), JSON.stringify({ ...info, userId }));
  const offset = await bytesOf(incomingPath(`${id}.part`));
  return { id, offset };
}

/** Adds one piece. Returns the result once the file is complete, or how far it has come. */
export async function appendUpload(userId: string, id: string, offset: number, attempt: string, body: ReadableStream | null, ip?: string): Promise<SessionState> {
  if (!/^[0-9a-f]{40}$/.test(id)) throw new UploadError("Unknown upload", 404);
  const [part, meta] = [incomingPath(`${id}.part`), incomingPath(`${id}.json`)];
  const info = await readFile(meta, "utf8").then(JSON.parse).catch(() => null) as (UploadInfo & { userId: string }) | null;
  if (!info || info.userId !== userId) throw new UploadError("Unknown upload", 404);
  if (busy.has(id)) return { id, offset: await bytesOf(part), busy: true };

  busy.add(id);
  try {
    const have = await bytesOf(part);
    if (offset !== have) return { id, offset: have }; // the piece before was cut off, or arrived twice
    if (body) {
      // What did arrive stays if the connection drops, so the next try only sends the rest
      if (info.size > have) await pipeline(Readable.fromWeb(body as any), limiter(info.size - have), createWriteStream(part, { flags: "a" }));
      else await body.cancel();
    }
    const now = await bytesOf(part);
    if (now < info.size) return { id, offset: now };

    const result = await ingest({ ...info, userId, path: part, ip });
    await rm(meta, { force: true });
    const time = Date.now();
    for (const [key, entry] of finished) if (entry.until < time) finished.delete(key);
    finished.set(`${id}:${attempt}`, { result, until: time + 10 * 60 * 1000 });
    return { id, offset: info.size, result };
  } finally {
    busy.delete(id);
  }
}
