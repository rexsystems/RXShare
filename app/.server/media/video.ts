import { execFile } from "child_process";
import { parseWallClock } from "./dates";
import { validCoords } from "./exif";

const run = (cmd: string, args: string[]) =>
  new Promise<Buffer>((resolve, reject) => {
    execFile(cmd, args, { encoding: "buffer", timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });

/**
 * Uploads are untrusted. Playlist formats (HLS, concat, DASH) can point ffmpeg at other files or addresses, so only
 * real video containers are accepted, and only from the file itself.
 */
const SAFE_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg,flv,asf,ogg,h264,hevc"];

let available: Promise<boolean> | null = null;
/** ffmpeg ships in the Docker image. Without it videos still upload and play, they just have no poster. */
export function hasFfmpeg(): Promise<boolean> {
  return (available ??= run("ffprobe", ["-version"]).then(() => true, () => {
    console.warn("[rxshare] ffmpeg was not found, so videos will have no thumbnails.");
    return false;
  }));
}

export interface VideoMeta { width: number | null; height: number | null; duration: number | null; takenAt: string | null; latitude: number | null; longitude: number | null; camera: string | null }

export async function probeVideo(path: string): Promise<VideoMeta> {
  const info = JSON.parse((await run("ffprobe", ["-v", "error", ...SAFE_INPUT, "-print_format", "json", "-show_format", "-show_streams", path])).toString());
  const stream = info.streams?.find((s: any) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...stream?.tags, ...info.format?.tags })) tags[k.toLowerCase()] = String(v);

  const rotation = Math.abs(Number(stream?.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ?? stream?.tags?.rotate ?? 0)) % 180;
  const [w, h] = rotation === 90 ? [stream?.height, stream?.width] : [stream?.width, stream?.height];
  const duration = Number(info.format?.duration ?? stream?.duration);

  // Apple writes the local time in its own tag; creation_time is UTC. "+44.1700+028.6500+010/" is ISO 6709.
  const loc = (tags["com.apple.quicktime.location.iso6709"] || tags["location"] || "").match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/);
  const coords = loc ? validCoords(Number(loc[1]), Number(loc[2])) : null;
  const created = parseWallClock(tags["com.apple.quicktime.creationdate"]) || parseWallClock(tags["creation_time"]);
  return {
    width: w || null, height: h || null,
    duration: Number.isFinite(duration) ? duration : null,
    takenAt: created && created > "1971" ? created : null, // unset clocks report 1904 or 1970
    latitude: coords?.[0] ?? null, longitude: coords?.[1] ?? null,
    camera: tags["com.apple.quicktime.model"] || null,
  };
}

export function videoFrame(path: string, duration: number | null): Promise<Buffer> {
  const at = Math.min(1, (duration ?? 0) / 3);
  return run("ffmpeg", ["-v", "error", ...SAFE_INPUT, "-ss", String(at), "-i", path, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"]);
}
