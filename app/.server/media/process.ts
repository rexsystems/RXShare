import { createWriteStream } from "fs";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import sharp, { type Sharp } from "sharp";
import { rgbaToThumbHash } from "thumbhash";
import { execute } from "~/.server/db";
import { getStorage } from "~/.server/storage";
import { dateFromFileName } from "./dates";
import { EMPTY_META, readExif, type PhotoMeta } from "./exif";
import { reverseGeocode } from "./geo";
import { decodeHeic } from "./heic";
import { isHeic, mediaKind } from "./mime";
import { hasFfmpeg, probeVideo, videoFrame } from "./video";

/** Bump this when the output below changes: uploads processed by an older version are redone in the background. */
export const MEDIA_VERSION = 1;

interface Source { id: string; file_path: string; mime_type: string; original_name: string; thumbnail_path?: string | null; preview_path?: string | null }
export interface MediaResult { thumbnailPath: string | null; previewPath: string | null }

/** 64-bit difference hash: each bit says whether a pixel is brighter than its right neighbour. Survives resizing and recompression. */
async function perceptualHash(image: Sharp): Promise<string | null> {
  const px = await image.clone().resize(9, 8, { fit: "fill" }).greyscale().removeAlpha().raw().toBuffer();
  const step = px.length / 72;
  let bits = 0n;
  let set = 0;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const on = px[(y * 9 + x) * step] > px[(y * 9 + x + 1) * step];
    bits = (bits << 1n) | (on ? 1n : 0n);
    if (on) set++;
  }
  // Nearly flat images (blank screenshots, solid colours) all hash alike and would match each other
  return set < 5 || set > 59 ? null : bits.toString(16).padStart(16, "0");
}

async function blurHash(image: Sharp): Promise<string> {
  const { data, info } = await image.clone().resize(100, 100, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return Buffer.from(rgbaToThumbHash(info.width, info.height, data)).toString("base64");
}

async function withVideoFile<T>(source: Source, localFile: string | undefined, fn: (path: string) => Promise<T>): Promise<T> {
  const storage = await getStorage();
  const direct = localFile ?? storage.localPath?.(source.file_path);
  if (direct) return fn(direct);
  // Encrypted or remote: ffmpeg needs a seekable plain file
  const dir = await mkdtemp(join(tmpdir(), "rxshare-"));
  try {
    const path = join(dir, "video");
    await pipeline(Readable.fromWeb((await storage.readStream(source.file_path)).stream as any), createWriteStream(path));
    return await fn(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Everything the photo library needs to know about one upload: thumbnail, screen-size version, social preview,
 * capture date, place, camera and duplicate fingerprint. Never throws; a file that cannot be read keeps working as a plain file.
 */
export async function processMedia(source: Source, opts: { /** a plain copy of the file on this machine */ localFile?: string; fallbackDate?: string | null } = {}): Promise<MediaResult> {
  const kind = mediaKind(source.mime_type);
  // Recorded before the work starts, so a file that crashes the process is not retried on every boot
  await execute("UPDATE uploads SET media_version = ?, media_kind = ? WHERE id = ?", [MEDIA_VERSION, kind, source.id]);
  if (!kind) return { thumbnailPath: null, previewPath: null };

  let image: Sharp | null = null;
  let animated = false;
  let meta: PhotoMeta = EMPTY_META;
  let size: { width: number | null; height: number | null } = { width: null, height: null };
  let duration: number | null = null;

  try {
    if (kind === "video") {
      if (await hasFfmpeg()) {
        await withVideoFile(source, opts.localFile, async (path) => {
          const probe = await probeVideo(path);
          size = probe;
          duration = probe.duration;
          meta = { ...EMPTY_META, takenAt: probe.takenAt, latitude: probe.latitude, longitude: probe.longitude, camera: probe.camera };
          image = sharp(await videoFrame(path, probe.duration));
        });
      }
    } else {
      const data = opts.localFile ? await readFile(opts.localFile) : await (await getStorage()).read(source.file_path);
      meta = await readExif(data);
      if (isHeic(source.mime_type)) {
        const raw = await decodeHeic(data); // already upright: libheif applies the rotation itself
        size = raw;
        image = sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } }).removeAlpha();
      } else {
        const info = await sharp(data, { failOn: "none" }).metadata();
        animated = (info.pages ?? 1) > 1 && source.mime_type !== "image/tiff";
        const sideways = (info.orientation ?? 1) >= 5;
        size = { width: (sideways ? info.height : info.width) ?? null, height: (sideways ? info.width : info.height) ?? null };
        image = sharp(data, { failOn: "none" }).rotate(); // turn it the way the camera was held
      }
    }
  } catch (err: any) {
    console.warn(`[rxshare] Could not read ${source.original_name}: ${err?.message}`);
  }

  const paths = { thumb: null as string | null, preview: null as string | null, display: null as string | null };
  let thumbhash: string | null = null;
  let phash: string | null = null;

  const decoded = image as Sharp | null;
  if (decoded) {
    const storage = await getStorage();
    const base = source.file_path.replace(/\.[^./]+$/, "");
    const make = async (pipeline: Sharp, suffix: string, quality: number) => {
      const path = `${base}_${suffix}.webp`;
      await storage.save(path, await pipeline.webp({ quality }).toBuffer());
      return path;
    };
    const results = await Promise.allSettled([
      make(decoded.clone().resize(1440, 480, { fit: "inside", withoutEnlargement: true }), "t", 76),
      make(decoded.clone().resize(1200, 630, { fit: "cover", position: "center" }), "og", 80),
      // Animations keep playing from the original; everything else gets a fast, metadata-free screen version
      kind === "image" && !animated ? make(decoded.clone().resize(2048, 2048, { fit: "inside", withoutEnlargement: true }), "d", 82) : Promise.resolve(null),
      blurHash(decoded),
      kind === "image" ? perceptualHash(decoded) : Promise.resolve(null),
    ] as const);
    const value = <T,>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : null);
    paths.thumb = value(results[0]);
    paths.preview = value(results[1]);
    paths.display = value(results[2]);
    thumbhash = value(results[3]);
    phash = value(results[4]);

    // Replace files made by an older version. New names also get past caches that kept the old ones "forever".
    for (const old of [source.thumbnail_path, source.preview_path]) {
      if (old && old !== paths.thumb && old !== paths.preview) await storage.delete(old);
    }
  }

  const place = meta.latitude !== null && meta.longitude !== null ? await reverseGeocode(meta.latitude, meta.longitude).catch(() => null) : null;
  const takenAt = meta.takenAt || dateFromFileName(source.original_name) || opts.fallbackDate || null;

  await execute(
    `UPDATE uploads SET
      thumbnail_path = COALESCE(?, thumbnail_path), preview_path = COALESCE(?, preview_path), display_path = ?,
      width = ?, height = ?, duration = ?, thumbhash = ?, phash = ?, animated = ?,
      taken_at = CASE WHEN taken_at_manual = 1 THEN taken_at ELSE COALESCE(?, taken_at) END, latitude = ?, longitude = ?, city = ?, country = ?,
      camera = ?, lens = ?, f_number = ?, exposure = ?, iso = ?, focal_length = ?
     WHERE id = ?`,
    [
      paths.thumb, paths.preview, paths.display,
      size.width, size.height, duration, thumbhash, phash, animated ? 1 : 0,
      takenAt, meta.latitude, meta.longitude, place?.city ?? null, place?.country ?? null,
      meta.camera, meta.lens, meta.fNumber, meta.exposure, meta.iso, meta.focalLength,
      source.id,
    ]
  );
  return { thumbnailPath: paths.thumb, previewPath: paths.preview };
}
