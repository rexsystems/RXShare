import busboy from "busboy";
import crypto from "crypto";
import { createReadStream, createWriteStream, mkdirSync } from "fs";
import { readdir, rm, stat } from "fs/promises";
import { nanoid } from "nanoid";
import { join } from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { withinLimit } from "~/lib/limits";

/**
 * Uploads land here first and are moved into storage once complete. They go straight from the network to disk, so a
 * 4 GB video needs no more memory than a photo. The folder is in the data volume, next to where most files end up.
 */
export const incomingDir = join(process.cwd(), "data", "incoming");
const DAY = 24 * 3600 * 1000;

export class UploadError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export const tooLarge = () => new UploadError("File too large", 413);

export function incomingPath(name = nanoid()): string {
  mkdirSync(incomingDir, { recursive: true });
  return join(incomingDir, name);
}

/** Passes data through while counting it, and stops the upload once it is over the limit (0 = none) */
export function limiter(limit: number): Transform & { bytes: number } {
  const t = new Transform({
    transform(chunk, _enc, done) {
      t.bytes += chunk.length;
      if (withinLimit(t.bytes, limit)) done(null, chunk); else done(tooLarge());
    },
  }) as Transform & { bytes: number };
  t.bytes = 0;
  return t;
}

export async function hashFile(path: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) hash.update(chunk);
  return hash.digest("hex");
}

export interface Received { path: string; name: string; type: string; size: number; fields: Record<string, string> }

/**
 * Reads what is left of a refused upload before answering. Otherwise the connection closes while the sender is still
 * busy sending, and it reports a network error instead of the reason. A very long one is cut off all the same.
 */
export async function discard(request: Request, limit = 32 * 1024 * 1024): Promise<void> {
  if (!request.body || request.body.locked) return;
  const reader = request.body.getReader();
  try {
    for (let n = 0; n < limit;) {
      const { done, value } = await reader.read();
      if (done) return;
      n += value.length;
    }
  } catch {} finally { reader.releaseLock(); }
}

/** The request body is the file itself */
export async function receiveRaw(request: Request, name: string, limit: number): Promise<Received> {
  const path = incomingPath();
  const counter = limiter(limit);
  try {
    if (request.body) await pipeline(Readable.fromWeb(request.body as any), counter, createWriteStream(path));
    else await pipeline(Readable.from([]), createWriteStream(path));
  } catch (err) { await rm(path, { force: true }); throw err; }
  return { path, name, type: (request.headers.get("Content-Type") || "").split(";")[0], size: counter.bytes, fields: {} };
}

/** A classic form upload: ShareX, curl -F and the like. Takes the first file, whatever order the fields come in. */
export async function receiveForm(request: Request, limit: number): Promise<Received> {
  if (!request.body) throw new UploadError("No file provided", 400);
  let parser: busboy.Busboy;
  try { parser = busboy({ headers: { "content-type": request.headers.get("Content-Type") || "" }, defParamCharset: "utf8", limits: { fields: 50, fieldSize: 64 * 1024 } }); }
  catch { throw new UploadError("Expected a form with a file", 400); }

  const fields: Record<string, string> = {};
  let received: Received | null = null;
  let writing: Promise<void> | null = null;
  const path = incomingPath();

  parser.on("field", (name, value) => { fields[name] = value; });
  parser.on("file", (_field, stream, info) => {
    if (writing) { stream.resume(); return; }
    const counter = limiter(limit);
    writing = pipeline(stream, counter, createWriteStream(path)).then(() => {
      received = { path, name: info.filename || "file", type: info.mimeType || "", size: counter.bytes, fields };
    });
    writing.catch((err) => parser.destroy(err)); // stop reading the rest of an oversized upload
  });
  try {
    await pipeline(Readable.fromWeb(request.body as any), parser);
    await writing;
  } catch (err) {
    await rm(path, { force: true });
    if (err instanceof UploadError) throw err;
    throw new UploadError("The upload was cut off", 400);
  }
  if (!received) throw new UploadError("No file provided", 400);
  return received;
}

/** Uploads that were never finished */
export async function cleanIncoming(): Promise<void> {
  for (const name of await readdir(incomingDir).catch(() => [])) {
    const path = join(incomingDir, name);
    const info = await stat(path).catch(() => null);
    if (info && Date.now() - info.mtimeMs > DAY) await rm(path, { force: true });
  }
}
