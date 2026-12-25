import { execute, query, queryOne } from "~/.server/db";
import { getStorage } from "~/.server/storage";
import type { SmartSearchStatus } from "~/lib/photos";
import { ensureModels, modelsAvailable, modelsState } from "./models";
import { addFaces, forgetFaces } from "./people";
import { addVector } from "./search";
import { toBytes } from "./vectors";
import { lookAt, visionSupported } from "./vision";

/** Raise one of these when its model changes; every photo is then read again */
export const VECTOR_VERSION = 1;
const FACES_VERSION = 1;

export const smartSearchOn = async () => visionSupported() && !!(await queryOne<any>("SELECT smart_search FROM system_settings LIMIT 1"))?.smart_search;

const NEEDS_VECTOR = `(v.version IS NULL OR v.version < ${VECTOR_VERSION})`;
const NEEDS_FACES = `(s.find_people = 1 AND u.faces_version < ${FACES_VERSION})`;
const FROM = `FROM uploads u JOIN user_settings s ON s.user_id = u.user_id LEFT JOIN photo_vectors v ON v.upload_id = u.id
  WHERE u.media_kind IS NOT NULL AND u.thumbnail_path IS NOT NULL AND u.deleted_at IS NULL`;

/** Photos of one account that still have to be read */
export async function remaining(userId: string): Promise<{ vectors: number; faces: number }> {
  const row = await queryOne<any>(
    `SELECT COALESCE(SUM(CASE WHEN ${NEEDS_VECTOR} THEN 1 ELSE 0 END), 0) AS vectors, COALESCE(SUM(CASE WHEN ${NEEDS_FACES} THEN 1 ELSE 0 END), 0) AS faces ${FROM} AND u.user_id = ?`, [userId]);
  return { vectors: Number(row?.vectors ?? 0), faces: Number(row?.faces ?? 0) };
}

/** For the People page */
export async function smartStatus(userId: string): Promise<SmartSearchStatus> {
  const on = await smartSearchOn();
  const settings = await queryOne<any>("SELECT find_people FROM user_settings WHERE user_id = ?", [userId]);
  return { supported: visionSupported(), available: modelsAvailable(), on, findPeople: !!settings?.find_people, models: modelsState(), remaining: on ? await remaining(userId) : { vectors: 0, faces: 0 } };
}

async function readPhoto(photo: any): Promise<void> {
  const want = { clip: !!photo.needs_vector, faces: !!photo.needs_faces };
  let seen: Awaited<ReturnType<typeof lookAt>> = { vector: null, faces: null };
  try {
    // The screen-size version is already upright and in a format everything can read; videos have their still
    seen = await lookAt(await (await getStorage()).read(photo.display_path || photo.thumbnail_path), want);
  } catch (err: any) {
    // Marked as read all the same, or one broken picture would be tried again forever
    console.warn(`[rxshare] Smart search could not read ${photo.original_name}: ${err?.message}`);
  }
  if (want.clip) {
    await execute("DELETE FROM photo_vectors WHERE upload_id = ?", [photo.id]);
    await execute("INSERT INTO photo_vectors (upload_id, user_id, version, vector) VALUES (?, ?, ?, ?)", [photo.id, photo.user_id, VECTOR_VERSION, seen.vector ? toBytes(seen.vector) : null]);
    if (seen.vector) addVector(photo.user_id, photo.id, seen.vector);
  }
  if (want.faces) {
    await addFaces(photo.user_id, photo.id, seen.faces ?? []);
    await execute("UPDATE uploads SET faces_version = ? WHERE id = ?", [FACES_VERSION, photo.id]);
  }
}

let running = false;
let again = false;
/** Reads photos that are new or were never read, newest first, one at a time. Does nothing while the feature is off. */
export function wakeIndexer(): void {
  if (running) { again = true; return; }
  running = true;
  void (async () => {
    do {
      again = false;
      if (!await smartSearchOn() || !await ensureModels()) return;
      for (;;) {
        const photos = await query<any>(
          `SELECT u.id, u.user_id, u.original_name, u.display_path, u.thumbnail_path, CASE WHEN ${NEEDS_VECTOR} THEN 1 ELSE 0 END AS needs_vector, CASE WHEN ${NEEDS_FACES} THEN 1 ELSE 0 END AS needs_faces
           ${FROM} AND (${NEEDS_VECTOR} OR ${NEEDS_FACES}) ORDER BY u.created_at DESC LIMIT 50`);
        if (photos.length === 0 || !await smartSearchOn()) break;
        for (const photo of photos) {
          try { await readPhoto(photo); }
          catch {
            // Deleted meanwhile, or the people changed underneath: look again with a fresh view, and give up on a second failure
            forgetFaces(photo.user_id);
            if (await queryOne("SELECT id FROM uploads WHERE id = ?", [photo.id])) await readPhoto(photo);
          }
          await new Promise((r) => setTimeout(r, 10)); // leave room for visitors
        }
      }
    } while (again);
  })().catch((err) => console.warn("[rxshare] Smart search stopped reading photos:", err?.message)).finally(() => { running = false; });
}
