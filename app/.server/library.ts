import crypto from "crypto";
import { query, queryOne } from "~/.server/db";
import { photosShowing } from "~/.server/ai/search";
import { foldText, inList, likeFold, likeTerm } from "~/.server/db/dialect";
import { isWebImage } from "~/.server/media/mime";
import type { AlbumSummary, Asset, AssetDetails, Bucket, ShareSummary } from "~/lib/photos";

export const ASSET_COLUMNS = "u.id, u.original_name, u.media_kind, u.width, u.height, u.taken_at, u.thumbnail_path, u.display_path, u.thumbhash, u.duration, u.is_favorite, u.mime_type, u.city";

const SHAPE = "u.width * 1.0 / u.height";
const RATIO = `CASE WHEN u.width > 0 AND u.height > 0 THEN CASE WHEN ${SHAPE} < 0.45 THEN 0.45 WHEN ${SHAPE} > 3.2 THEN 3.2 ELSE ${SHAPE} END ELSE 1 END`;

export function toAsset(r: any): Asset {
  return {
    id: r.id,
    name: r.original_name,
    kind: r.media_kind === "image" || r.media_kind === "video" ? r.media_kind : "file",
    ratio: r.width > 0 && r.height > 0 ? Math.round((r.width / r.height) * 1000) / 1000 : 1,
    width: r.width,
    place: r.city,
    takenAt: r.taken_at,
    thumb: !!r.thumbnail_path,
    display: !!r.display_path,
    zoomable: !!r.display_path && isWebImage(r.mime_type) && Math.max(r.width, r.height) > 2048,
    hash: r.thumbhash,
    duration: r.duration,
    favorite: !!r.is_favorite,
  };
}

export function toDetails(r: any, albums: { id: string; name: string }[], people?: AssetDetails["people"]): AssetDetails {
  return {
    id: r.id, name: r.original_name, description: r.description, mime: r.mime_type, size: r.file_size,
    width: r.width, height: r.height, duration: r.duration, takenAt: r.taken_at, uploadedAt: r.created_at,
    camera: r.camera, lens: r.lens, fNumber: r.f_number, exposure: r.exposure, iso: r.iso, focalLength: r.focal_length,
    latitude: r.latitude, longitude: r.longitude, city: r.city, country: r.country,
    isPublic: !!r.is_public, fileName: r.file_name, albums, people,
  };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The date a word stands for, as a condition: "august", "2025", "2025-08" */
function dateCondition(word: string): [sql: string, value: string][] {
  const out: [string, string][] = [];
  const month = word.length >= 3 ? MONTHS.findIndex((m) => m.startsWith(word)) : -1;
  if (month >= 0) out.push(["SUBSTR(u.taken_at, 6, 2) = ?", String(month + 1).padStart(2, "0")]);
  if (/^\d{4}(-\d{2}){0,2}$/.test(word)) out.push(["u.taken_at LIKE ?", `${word}%`]);
  return out;
}

/**
 * Places, cameras, albums and people of this account: a search for one of these means exactly that, not a look-alike
 * picture. Whole words only, or the start of one from four letters on, so "cat" is not taken for Catania.
 */
async function isKnownName(userId: string, words: string[]): Promise<boolean> {
  if (words.length === 0) return false;
  const rows = [
    ...await query<any>("SELECT DISTINCT city AS a, country AS b, camera AS c FROM uploads WHERE user_id = ? AND (city IS NOT NULL OR camera IS NOT NULL)", [userId]),
    ...await query<any>("SELECT name AS a FROM albums WHERE user_id = ?", [userId]),
    ...await query<any>("SELECT name AS a FROM people WHERE user_id = ? AND name IS NOT NULL", [userId]),
  ];
  const names = new Set(rows.flatMap((r) => [r.a, r.b, r.c]).flatMap((n) => foldText(n)?.split(/[^\p{L}\p{N}]+/u) ?? []));
  return words.map((w) => foldText(w)!).every((w) => names.has(w) || (w.length >= 4 && [...names].some((n) => n.startsWith(w))));
}

const recent = new Map<string, { ids: Promise<string[]>; until: number }>();
/** What a search finds by looking at the pictures. Kept for a minute, because the timeline asks again for every month. */
function picturesFor(userId: string, words: string[]): Promise<string[]> {
  const subject = words.filter((w) => dateCondition(w).length === 0);
  const key = JSON.stringify([userId, subject]);
  const known = recent.get(key);
  if (known && known.until > Date.now()) return known.ids;
  const ids = isKnownName(userId, subject).then((name) => (name || subject.length === 0 ? [] : photosShowing(userId, subject.join(" "))));
  if (recent.size > 200) recent.clear();
  recent.set(key, { ids, until: Date.now() + 60_000 });
  return ids;
}

const searchWords = (params: URLSearchParams) => (params.get("q") || "").trim().toLowerCase().slice(0, 200).split(/\s+/).filter(Boolean).slice(0, 8);

/** True when a search found photos by what they show, so the page can say so */
export const foundByPicture = async (userId: string, params: URLSearchParams) => {
  const words = searchWords(params);
  return words.length > 0 && (await picturesFor(userId, words)).length > 0;
};

/**
 * Turns the query string of a library page into SQL. Every word of a search has to match something: the name,
 * description, place, camera, an album, a person, or the date ("august 2026", "iphone roma"). With smart search on,
 * photos that show what the words describe count as well.
 */
export async function libraryWhere(userId: string, params: URLSearchParams): Promise<{ from: string; where: string; args: any[] }> {
  const view = params.get("view") || "timeline";
  let from = "uploads u";
  const cond = ["u.user_id = ?"];
  const args: any[] = [userId];

  if (view === "trash") cond.push("u.deleted_at IS NOT NULL");
  else cond.push("u.deleted_at IS NULL", "u.media_kind IS NOT NULL");

  if (view === "timeline") cond.push("u.is_archived = 0");
  if (view === "archive") cond.push("u.is_archived = 1");
  if (view === "favorites") cond.push("u.is_favorite = 1");
  if (view === "album") {
    from = "album_uploads au JOIN uploads u ON u.id = au.upload_id";
    cond.push("au.album_id = ?");
    args.push(params.get("album") || "");
  }

  const type = params.get("type");
  if (type === "image" || type === "video") { cond.push("u.media_kind = ?"); args.push(type); }

  if (view === "person") {
    cond.push("EXISTS (SELECT 1 FROM faces f WHERE f.upload_id = u.id AND f.person_id = ?)");
    args.push(params.get("person") || "");
  }

  const words = searchWords(params);
  if (words.length) {
    const byText: string[] = [];
    const textArgs: any[] = [];
    for (const word of words) {
      const like = likeTerm(word);
      const any = ["original_name", "description", "city", "country", "camera"].map((c) => likeFold(`u.${c}`));
      const values: any[] = [like, like, like, like, like];
      any.push(`EXISTS (SELECT 1 FROM album_uploads xa JOIN albums a ON a.id = xa.album_id WHERE xa.upload_id = u.id AND ${likeFold("a.name")})`);
      any.push(`EXISTS (SELECT 1 FROM faces xf JOIN people p ON p.id = xf.person_id WHERE xf.upload_id = u.id AND ${likeFold("p.name")})`);
      values.push(like, like);
      for (const [sql, value] of dateCondition(word)) { any.push(sql); values.push(value); }
      byText.push(`(${any.join(" OR ")})`);
      textArgs.push(...values);
    }
    const pictures = await picturesFor(userId, words);
    if (pictures.length) {
      const dates = words.map(dateCondition).filter((d) => d.length);
      const when = dates.map((d) => ` AND (${d.map(([sql]) => sql).join(" OR ")})`).join("");
      cond.push(`((${byText.join(" AND ")}) OR (u.id IN ${inList(pictures)}${when}))`);
      args.push(...textArgs, ...pictures, ...dates.flat().map(([, value]) => value));
    } else {
      cond.push(...byText);
      args.push(...textArgs);
    }
  }
  return { from, where: cond.join(" AND "), args };
}

export async function getBuckets(userId: string, params: URLSearchParams): Promise<Bucket[]> {
  const { from, where, args } = await libraryWhere(userId, params);
  return await query<Bucket>(
    `SELECT SUBSTR(u.taken_at, 1, 7) AS month, COUNT(*) AS count, ROUND(SUM(${RATIO}), 2) AS ratios, COUNT(DISTINCT SUBSTR(u.taken_at, 1, 10)) AS days
     FROM ${from} WHERE ${where} GROUP BY 1 ORDER BY 1 DESC`,
    args
  );
}

export async function getBucketAssets(userId: string, params: URLSearchParams, month: string): Promise<Asset[]> {
  const { from, where, args } = await libraryWhere(userId, params);
  return (await query(
    `SELECT ${ASSET_COLUMNS} FROM ${from} WHERE ${where} AND u.taken_at >= ? AND u.taken_at < ? ORDER BY u.taken_at DESC, u.id`,
    [...args, month, `${month}~`] // "~" sorts after every digit and dash, so this is a prefix match the index can use
  )).map(toAsset);
}

export async function getAlbums(userId: string): Promise<AlbumSummary[]> {
  const rows = await query<any>(
    `SELECT a.id, a.name, a.description, a.cover_id, COUNT(u.id) AS count, MIN(u.taken_at) AS first, MAX(u.taken_at) AS last,
       EXISTS (SELECT 1 FROM share_links s WHERE s.album_id = a.id AND (s.expires_at IS NULL OR s.expires_at > ?)) AS shared
     FROM albums a LEFT JOIN album_uploads au ON au.album_id = a.id LEFT JOIN uploads u ON u.id = au.upload_id AND u.deleted_at IS NULL
     WHERE a.user_id = ? GROUP BY a.id ORDER BY COALESCE(MAX(u.taken_at), a.created_at) DESC`,
    [new Date().toISOString(), userId]
  );
  return Promise.all(rows.map(async (a) => {
    const cover = await albumCover(a.id, a.cover_id);
    return { id: a.id, name: a.name, description: a.description, count: a.count, coverId: cover?.id ?? null, coverHash: cover?.thumbhash ?? null, from: a.first, to: a.last, shared: !!a.shared };
  }));
}

/** The chosen cover while it is still in the album, otherwise the newest photo with a thumbnail */
export async function albumCover(albumId: string, chosen: string | null): Promise<{ id: string; thumbhash: string | null } | undefined> {
  return await queryOne(
    `SELECT u.id, u.thumbhash FROM album_uploads au JOIN uploads u ON u.id = au.upload_id
     WHERE au.album_id = ? AND u.deleted_at IS NULL AND u.thumbnail_path IS NOT NULL ORDER BY u.id = ? DESC, u.taken_at DESC LIMIT 1`,
    [albumId, chosen]
  );
}

export async function getShares(userId: string): Promise<ShareSummary[]> {
  const rows = await query<any>(
    `SELECT s.*, a.name AS album_name, a.cover_id,
       CASE WHEN s.album_id IS NULL
         THEN (SELECT COUNT(*) FROM share_link_uploads su JOIN uploads u ON u.id = su.upload_id WHERE su.share_link_id = s.id AND u.deleted_at IS NULL)
         ELSE (SELECT COUNT(*) FROM album_uploads au JOIN uploads u ON u.id = au.upload_id WHERE au.album_id = s.album_id AND u.deleted_at IS NULL) END AS count
     FROM share_links s LEFT JOIN albums a ON a.id = s.album_id WHERE s.user_id = ? ORDER BY s.created_at DESC`,
    [userId]
  );
  return Promise.all(rows.map(async (s) => {
    const cover = s.album_id
      ? await albumCover(s.album_id, s.cover_id)
      : await queryOne<any>("SELECT u.id FROM share_link_uploads su JOIN uploads u ON u.id = su.upload_id WHERE su.share_link_id = ? AND u.deleted_at IS NULL AND u.thumbnail_path IS NOT NULL ORDER BY u.taken_at DESC LIMIT 1", [s.id]);
    return {
      id: s.id, code: s.code, title: s.album_name || s.title || "Selected photos", albumId: s.album_id, count: s.count, coverId: cover?.id ?? null,
      hasPassword: !!s.password_hash, expiresAt: s.expires_at, allowDownload: !!s.allow_download, views: s.views, createdAt: s.created_at,
    };
  }));
}

/** "On this day": the same calendar day in earlier years, newest year first */
export async function getMemories(userId: string, day: string): Promise<{ year: number; assets: Asset[] }[]> {
  const rows = await query<any>(
    `SELECT ${ASSET_COLUMNS} FROM uploads u
     WHERE u.user_id = ? AND u.media_kind IS NOT NULL AND u.thumbnail_path IS NOT NULL AND u.deleted_at IS NULL AND u.is_archived = 0
       AND SUBSTR(u.taken_at, 6, 5) = ? AND u.taken_at < ? ORDER BY u.taken_at`,
    [userId, day.slice(5), day.slice(0, 4)]
  );
  const years = new Map<number, Asset[]>();
  for (const r of rows) {
    const y = Number(r.taken_at.slice(0, 4));
    if (!years.has(y)) years.set(y, []);
    years.get(y)!.push(toAsset(r));
  }
  return [...years].sort((a, b) => b[0] - a[0]).map(([year, assets]) => ({ year, assets }));
}

/** Names a group of look-alikes by its members, so "keep all" is forgotten once the group changes */
export const duplicateKey = (ids: string[]) => crypto.createHash("sha1").update([...ids].sort().join(",")).digest("hex");

export interface DuplicateItem extends Asset { size: number; width: number | null; height: number | null }
export interface DuplicateGroup { key: string; items: DuplicateItem[] }

const popcount = (n: number) => { n -= (n >>> 1) & 0x55555555; n = (n & 0x33333333) + ((n >>> 2) & 0x33333333); return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

/**
 * Photos that look the same: fingerprints at most 6 of 64 bits apart, with the same shape. Resized and recompressed
 * copies stay within that; different photos are usually 13 or more apart. With at most 6 bits changed, at least one of
 * the eight bytes is untouched, so only photos that share a byte in the same position need comparing.
 */
export async function getDuplicates(userId: string): Promise<DuplicateGroup[]> {
  const rows = await query<any>(
    `SELECT ${ASSET_COLUMNS}, u.phash, u.file_size FROM uploads u
     WHERE u.user_id = ? AND u.phash IS NOT NULL AND u.deleted_at IS NULL ORDER BY u.taken_at DESC, u.id`,
    [userId]
  );
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const hashes = rows.map((r) => [parseInt(r.phash.slice(0, 8), 16) | 0, parseInt(r.phash.slice(8), 16) | 0]);
  for (let band = 0; band < 8; band++) {
    const groups = new Map<string, number[]>();
    rows.forEach((r, i) => {
      const k = r.phash.slice(band * 2, band * 2 + 2);
      const g = groups.get(k);
      if (g) g.push(i); else groups.set(k, [i]);
    });
    for (const g of groups.values()) {
      for (let a = 0; a < g.length; a++) for (let b = a + 1; b < g.length; b++) {
        const [i, j] = [g[a], g[b]];
        if (find(i) === find(j)) continue;
        if (popcount(hashes[i][0] ^ hashes[j][0]) + popcount(hashes[i][1] ^ hashes[j][1]) > 6) continue;
        const [ri, rj] = [rows[i].width / rows[i].height, rows[j].width / rows[j].height];
        if (Math.abs(ri - rj) / ri < 0.03) parent[find(j)] = find(i);
      }
    }
  }
  const groups = new Map<number, any[]>();
  rows.forEach((r, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(r);
  });
  const kept = new Set((await query<any>("SELECT group_key FROM kept_duplicates WHERE user_id = ?", [userId])).map((k) => k.group_key));
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => ({
      key: duplicateKey(g.map((r) => r.id)),
      // Best first: most pixels, then the least compressed file
      items: g
        .map((r) => ({ ...toAsset(r), size: r.file_size, width: r.width, height: r.height }))
        .sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0) || b.size - a.size),
    }))
    .filter((g) => !kept.has(g.key));
}
