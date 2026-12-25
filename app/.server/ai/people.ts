import { nanoid } from "nanoid";
import { execute, query, queryOne, transaction } from "~/.server/db";
import { inList } from "~/.server/db/dialect";
import type { Person } from "~/lib/photos";
import { fromBytes, toBytes, VectorList } from "./vectors";
import type { FoundFace } from "./vision";

/**
 * Two faces this similar are the same person. On a public test set of 300 labelled pairs, everything between 0.36 and
 * 0.5 told all of them apart; the strict end is used here, because one wrong match can pull two people together.
 */
const SAME = 0.5;
/** Photos somebody has to appear in before they get a place on the People page */
const ENOUGH = 3;

interface Known { list: VectorList; person: (string | null)[]; upload: string[]; fixed: boolean[]; at: Map<string, number> }
/** The faces of the account that is being read. Rebuilt whenever somebody changes who is who. */
let cache: { userId: string; known: Known } | null = null;
export const forgetFaces = (userId: string) => { if (cache?.userId === userId) cache = null; };

async function knownFaces(userId: string): Promise<Known> {
  if (cache?.userId === userId) return cache.known;
  const rows = await query<any>("SELECT id, person_id, upload_id, fixed, vector FROM faces WHERE user_id = ?", [userId]);
  const known: Known = { list: new VectorList(128, Math.max(1024, rows.length)), person: [], upload: [], fixed: [], at: new Map() };
  for (const r of rows) remember(known, r.id, fromBytes(r.vector), r.person_id, r.upload_id, !!r.fixed);
  cache = { userId, known };
  return known;
}

function remember(known: Known, id: string, vector: Int8Array, person: string | null, upload: string, fixed: boolean) {
  known.at.set(id, known.list.length);
  known.list.add(id, vector);
  known.person.push(person);
  known.upload.push(upload);
  known.fixed.push(fixed);
}

/** Stores the faces of one photo and works out who they are */
export async function addFaces(userId: string, uploadId: string, faces: FoundFace[]): Promise<void> {
  await execute("DELETE FROM faces WHERE upload_id = ? AND fixed = 0", [uploadId]);
  if (faces.length === 0) return;
  const known = await knownFaces(userId);
  const taken = new Set<string>(); // one person is not twice in the same photo

  for (const face of faces) {
    const similar = known.list.compare([face.vector]);
    const matches: number[] = [];
    for (let i = 0; i < similar.length; i++) if (similar[i] >= SAME && known.upload[i] !== uploadId && known.at.get(known.list.ids[i]) === i) matches.push(i);
    matches.sort((a, b) => similar[b] - similar[a]);

    // The closest few that already have a person vote on it
    const votes = new Map<string, number>();
    for (const i of matches.filter((m) => known.person[m]).slice(0, 7)) votes.set(known.person[i]!, (votes.get(known.person[i]!) ?? 0) + similar[i]);
    let person = [...votes].filter(([id]) => !taken.has(id)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    if (!person) {
      const loose = matches.filter((m) => !known.person[m] && !known.fixed[m]);
      if (new Set(loose.map((m) => known.upload[m])).size >= ENOUGH - 1) {
        person = nanoid();
        await execute("INSERT INTO people (id, user_id, created_at) VALUES (?, ?, ?)", [person, userId, new Date().toISOString()]);
        const ids = loose.map((m) => known.list.ids[m]);
        for (let i = 0; i < ids.length; i += 500) {
          const part = ids.slice(i, i + 500);
          await execute(`UPDATE faces SET person_id = ? WHERE id IN ${inList(part)}`, [person, ...part]);
        }
        for (const m of loose) known.person[m] = person;
      }
    }
    if (person) taken.add(person);
    const id = nanoid();
    await execute("INSERT INTO faces (id, user_id, upload_id, person_id, x, y, w, h, score, vector) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, userId, uploadId, person, face.x, face.y, face.w, face.h, face.score, toBytes(face.vector)]);
    remember(known, id, face.vector, person, uploadId, false);
  }
}

const LIVE = "u.deleted_at IS NULL AND u.is_archived = 0";

/** Everybody with enough photos or a name: named people first, then those who appear most */
export async function getPeople(userId: string, hidden = false): Promise<Person[]> {
  const rows = await query<any>(
    `SELECT p.id, p.name, p.cover_face_id, p.is_hidden, COUNT(DISTINCT f.upload_id) AS count
     FROM people p JOIN faces f ON f.person_id = p.id JOIN uploads u ON u.id = f.upload_id AND ${LIVE}
     WHERE p.user_id = ? AND p.is_hidden = ? GROUP BY p.id, p.name, p.cover_face_id, p.is_hidden`,
    [userId, hidden ? 1 : 0]
  );
  const people = rows.filter((r) => r.name || r.count >= ENOUGH);
  people.sort((a, b) => Number(!!b.name) - Number(!!a.name) || b.count - a.count || (a.id < b.id ? -1 : 1));
  // Without a chosen picture: the largest, clearest face
  const best = new Map<string, { id: string; rank: number }>();
  if (people.length) {
    for (const f of await query<any>(
      `SELECT f.id, f.person_id, f.w * f.h * f.score * f.score AS quality FROM faces f JOIN uploads u ON u.id = f.upload_id AND ${LIVE} WHERE f.user_id = ? AND f.person_id IS NOT NULL`, [userId]
    )) if (f.quality > (best.get(f.person_id)?.rank ?? -1)) best.set(f.person_id, { id: f.id, rank: f.quality });
  }
  const covers = new Set((await query<any>("SELECT p.cover_face_id FROM people p JOIN faces f ON f.id = p.cover_face_id AND f.person_id = p.id WHERE p.user_id = ?", [userId])).map((r) => r.cover_face_id));
  return people.map((r) => ({ id: r.id, name: r.name, count: r.count, faceId: covers.has(r.cover_face_id) ? r.cover_face_id : best.get(r.id)?.id ?? "", hidden: !!r.is_hidden }));
}

/** Who is in one photo */
export const peopleIn = async (userId: string, uploadId: string) =>
  (await query<any>(
    `SELECT f.id AS face_id, p.id, p.name FROM faces f JOIN people p ON p.id = f.person_id WHERE f.upload_id = ? AND f.user_id = ? AND p.is_hidden = 0 ORDER BY f.x`, [uploadId, userId]
  )).map((r) => ({ id: r.id as string, name: r.name as string | null, faceId: r.face_id as string }));

export const findPerson = (userId: string, id: unknown) => queryOne<{ id: string; name: string | null; is_hidden: number }>("SELECT id, name, is_hidden FROM people WHERE id = ? AND user_id = ?", [String(id ?? ""), userId]);

/** All faces of the others move to the first one */
export async function mergePeople(userId: string, into: string, others: string[]): Promise<void> {
  const from = others.filter((id) => id !== into);
  if (from.length === 0) return;
  const named = await query<any>(`SELECT name FROM people WHERE user_id = ? AND name IS NOT NULL AND id IN ${inList([into, ...from])} ORDER BY id = ? DESC`, [userId, into, ...from, into]);
  await transaction([
    [`UPDATE faces SET person_id = ?, fixed = 1 WHERE user_id = ? AND person_id IN ${inList(from)}`, [into, userId, ...from]],
    ["UPDATE people SET name = ? WHERE id = ? AND user_id = ?", [named[0]?.name ?? null, into, userId]],
    [`DELETE FROM people WHERE user_id = ? AND id IN ${inList(from)}`, [userId, ...from]],
  ]);
  forgetFaces(userId);
}

/** "This is not them": the faces in these photos stay out of the group for good */
export async function notThisPerson(userId: string, personId: string, uploadIds: string[]): Promise<number> {
  const { changes } = await execute(`UPDATE faces SET person_id = NULL, fixed = 1 WHERE user_id = ? AND person_id = ? AND upload_id IN ${inList(uploadIds)}`, [userId, personId, ...uploadIds]);
  await execute("DELETE FROM people WHERE id = ? AND user_id = ? AND NOT EXISTS (SELECT 1 FROM faces WHERE person_id = ?)", [personId, userId, personId]);
  forgetFaces(userId);
  return changes;
}

/** Turning it off removes everything that was derived from faces */
export async function forgetPeople(userId: string): Promise<void> {
  await transaction([
    ["DELETE FROM faces WHERE user_id = ?", [userId]],
    ["DELETE FROM people WHERE user_id = ?", [userId]],
    ["UPDATE uploads SET faces_version = 0 WHERE user_id = ?", [userId]],
  ]);
  forgetFaces(userId);
}
