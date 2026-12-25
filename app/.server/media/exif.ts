import exifr from "exifr";
import sharp from "sharp";
import { parseWallClock } from "./dates";

export interface PhotoMeta {
  takenAt: string | null;
  latitude: number | null;
  longitude: number | null;
  camera: string | null;
  lens: string | null;
  fNumber: number | null;
  exposure: number | null;
  iso: number | null;
  focalLength: number | null;
}

export const EMPTY_META: PhotoMeta = {
  takenAt: null, latitude: null, longitude: null, camera: null, lens: null, fNumber: null, exposure: null, iso: null, focalLength: null,
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\0/g, "").trim().slice(0, 120) || null : null);

/** "Canon" + "Canon EOS R6" should not read "Canon Canon EOS R6" */
export function cameraName(make: string | null, model: string | null): string | null {
  if (!model) return make;
  if (!make || model.toLowerCase().startsWith(make.toLowerCase().split(" ")[0])) return model;
  const nice = make === make.toUpperCase() && make.length > 4 ? make[0] + make.slice(1).toLowerCase() : make;
  return `${nice[0].toUpperCase()}${nice.slice(1)} ${model}`;
}

export function validCoords(lat: unknown, lon: unknown): [number, number] | null {
  if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null; // 0,0 is what broken GPS writes
  return [lat, lon];
}

/** The TIFF data after an "Exif\0\0" marker, wherever in the file that is */
function findExifBlock(data: Buffer): Buffer | null {
  for (let at = data.indexOf("Exif\0\0", 0, "latin1"); at >= 0; at = data.indexOf("Exif\0\0", at + 6, "latin1")) {
    const head = data.subarray(at + 6, at + 10).toString("latin1");
    if (head === "II*\0" || head === "MM\0*") return data.subarray(at + 6);
  }
  return null;
}

export async function readExif(data: Buffer): Promise<PhotoMeta> {
  const options = { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: false, reviveValues: false, translateValues: false };
  const parse = async (block: Buffer | null | undefined): Promise<any> => {
    if (!block?.length) return null;
    try {
      const tags = await exifr.parse(block, options as any);
      return tags && Object.keys(tags).some((k) => k !== "errors") ? tags : null;
    } catch { return null; }
  };
  const tags =
    (await parse(data)) ??
    // Some HEIC writers use a container layout the parser trips over; the block inside is ordinary EXIF
    (await parse(findExifBlock(data))) ??
    // WebP: sharp hands over the raw block, with or without its "Exif\0\0" prefix
    (await parse(await sharp(data).metadata().then((m) => m.exif && (m.exif.subarray(0, 4).toString("latin1") === "Exif" ? m.exif.subarray(6) : m.exif), () => null)));
  if (!tags) return EMPTY_META;
  const coords = validCoords(tags.latitude, tags.longitude);
  return {
    takenAt: parseWallClock(tags.DateTimeOriginal) || parseWallClock(tags.CreateDate),
    latitude: coords?.[0] ?? null,
    longitude: coords?.[1] ?? null,
    camera: cameraName(str(tags.Make), str(tags.Model)),
    lens: str(tags.LensModel),
    fNumber: num(tags.FNumber),
    exposure: num(tags.ExposureTime),
    iso: num(Array.isArray(tags.ISO) ? tags.ISO[0] : tags.ISO),
    focalLength: num(tags.FocalLength),
  };
}
