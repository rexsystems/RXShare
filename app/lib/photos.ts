/** Shapes and helpers shared by the photo library's server code and its pages. */

export interface Asset {
  id: string;
  name: string;
  kind: "image" | "video" | "file";
  /** width / height */
  ratio: number;
  /** pixels across, when known: small images are not blown up to fill the screen */
  width: number | null;
  place: string | null;
  /** capture time on the camera's clock, no zone: "2026-12-25T10:30:00" */
  takenAt: string;
  thumb: boolean;
  /** a screen-size version exists; without one the viewer uses the original */
  display: boolean;
  /** the original holds more detail than the screen version and browsers can draw it, so zooming in loads it */
  zoomable: boolean;
  hash: string | null;
  duration: number | null;
  favorite: boolean;
}

export interface AssetDetails {
  id: string;
  name: string;
  description: string | null;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  takenAt: string;
  uploadedAt: string;
  camera: string | null;
  lens: string | null;
  fNumber: number | null;
  exposure: number | null;
  iso: number | null;
  focalLength: number | null;
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  country: string | null;
  isPublic: boolean;
  fileName: string;
  albums: { id: string; name: string }[];
  /** faces found in the photo, only for its owner */
  people?: { id: string; name: string | null; faceId: string }[];
}

export interface Person { id: string; name: string | null; count: number; faceId: string; hidden: boolean }

export interface SmartSearchStatus {
  /** this system can run the models */
  supported: boolean;
  /** the models are here, or there is an address to get them from */
  available: boolean;
  /** switched on for the server by an admin */
  on: boolean;
  /** switched on by this user for their own photos */
  findPeople: boolean;
  models: { phase: "missing" | "downloading" | "ready" | "failed"; done: number; total: number; error?: string };
  remaining: { vectors: number; faces: number };
}

/** One month of the timeline. ratios (sum of width/height) and days let the page reserve the right space before loading it. */
export interface Bucket { month: string; count: number; ratios: number; days: number }

export interface AlbumSummary {
  id: string;
  name: string;
  description: string | null;
  count: number;
  coverId: string | null;
  coverHash: string | null;
  from: string | null;
  to: string | null;
  shared: boolean;
}

export interface ShareSummary {
  id: string;
  code: string;
  title: string;
  albumId: string | null;
  count: number;
  coverId: string | null;
  hasPassword: boolean;
  expiresAt: string | null;
  allowDownload: boolean;
  views: number;
  createdAt: string;
}

export type LibraryView = "timeline" | "favorites" | "archive" | "trash" | "album" | "search" | "person";
export type MediaVariant = "thumb" | "display" | "original";

export function mediaUrl(id: string, variant: MediaVariant, opts: { share?: string | null; download?: boolean } = {}): string {
  const q = new URLSearchParams();
  if (opts.share) q.set("share", opts.share);
  if (opts.download) q.set("download", "1");
  const s = q.toString();
  return `/api/media/${id}/${variant}${s ? `?${s}` : ""}`;
}

export const faceUrl = (id: string) => `/api/people/face/${id}`;

// Capture times have no zone, so they are read and printed as UTC to come out exactly as stored.
const wall = (t: string) => new Date(`${t.slice(0, 19)}Z`);
// Node and browsers disagree on which thin or non-breaking spaces go in a date, which trips React when it takes over the page
const plain = (s: string) => s.replace(/[\u2009\u202f\u00a0]/g, " ");
const fmt = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en", { timeZone: "UTC", ...options });
  return { format: (d: Date) => plain(f.format(d)), formatRange: (a: Date, b: Date) => plain(f.formatRange(a, b)) };
};
const F = {
  dayThisYear: fmt({ weekday: "short", month: "short", day: "numeric" }),
  day: fmt({ weekday: "short", month: "short", day: "numeric", year: "numeric" }),
  month: fmt({ month: "long", year: "numeric" }),
  shortMonth: fmt({ month: "short", year: "numeric" }),
  date: fmt({ month: "short", day: "numeric", year: "numeric" }),
  long: fmt({ weekday: "long", month: "long", day: "numeric", year: "numeric" }),
  time: fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
};

/** Today on this device's calendar, as "2026-12-25" */
export function localDay(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function dayLabel(day: string): string {
  if (day === localDay()) return "Today";
  if (day === localDay(-1)) return "Yesterday";
  return (day.slice(0, 4) === localDay().slice(0, 4) ? F.dayThisYear : F.day).format(wall(`${day}T12:00:00`));
}
export const monthLabel = (month: string) => F.month.format(wall(`${month}-15T12:00:00`));
export const shortMonthLabel = (month: string) => F.shortMonth.format(wall(`${month}-15T12:00:00`));
export const longDate = (t: string) => F.long.format(wall(t));
export const shortDate = (t: string) => F.date.format(wall(t));
export const clockTime = (t: string) => F.time.format(wall(t));

export function dateRange(from: string | null, to: string | null): string {
  if (!from || !to) return "";
  if (from.slice(0, 10) === to.slice(0, 10)) return F.date.format(wall(from));
  return F.date.formatRange(wall(from), wall(to));
}

export function formatDuration(seconds: number | null): string {
  if (!seconds) return "";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

export const countLabel = (n: number, one = "item", many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
