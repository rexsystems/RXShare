import { cleanText, fail, idList, readJson, requireUser } from "~/.server/api";
import { smartStatus, wakeIndexer } from "~/.server/ai/indexer";
import { ensureModels, modelsAvailable } from "~/.server/ai/models";
import { findPerson, forgetPeople, getPeople, mergePeople, notThisPerson } from "~/.server/ai/people";
import { visionSupported } from "~/.server/ai/vision";
import { isAdmin } from "~/.server/auth";
import { execute, query, queryOne } from "~/.server/db";
import { inList } from "~/.server/db/dialect";

export async function loader({ request }: { request: Request }) {
  const user = await requireUser(request, "photo_library");
  const status = await smartStatus(user.id);
  return Response.json({ status, people: status.on && status.findPeople ? await getPeople(user.id, new URL(request.url).searchParams.get("hidden") === "1") : [] });
}

export async function action({ request }: { request: Request }) {
  const user = await requireUser(request, "photo_library");
  const body = await readJson(request);

  if (request.method === "PATCH") {
    const person = await findPerson(user.id, body.id);
    if (!person) return fail("Person not found", 404);
    if (body.name !== undefined) {
      const name = cleanText(body.name, 80);
      const same = name ? (await query<any>("SELECT id, name FROM people WHERE user_id = ? AND id != ? AND name IS NOT NULL", [user.id, person.id])).find((p) => p.name.toLowerCase() === name.toLowerCase()) : null;
      if (same && !body.keepApart) return Response.json({ error: `You already have ${same.name}`, same }, { status: 409 });
      await execute("UPDATE people SET name = ? WHERE id = ? AND user_id = ?", [name, person.id, user.id]);
    }
    if (typeof body.hidden === "boolean") await execute("UPDATE people SET is_hidden = ? WHERE id = ? AND user_id = ?", [body.hidden ? 1 : 0, person.id, user.id]);
    if (body.coverOf !== undefined) {
      const face = await queryOne<any>("SELECT id FROM faces WHERE upload_id = ? AND person_id = ? AND user_id = ? LIMIT 1", [String(body.coverOf), person.id, user.id]);
      if (!face) return fail("They are not in that photo", 404);
      await execute("UPDATE people SET cover_face_id = ? WHERE id = ? AND user_id = ?", [face.id, person.id, user.id]);
    }
    return Response.json({ ok: true });
  }

  if (request.method !== "POST") return fail("Method not allowed", 405);
  switch (body.action) {
    // For the whole server: downloads the models and reads everybody's photos for search
    case "enable":
    case "disable": {
      if (!await isAdmin(user.id)) return fail("Only an admin can change this", 403);
      if (body.action === "enable" && !visionSupported()) return fail("This system cannot run the models");
      if (body.action === "enable" && !modelsAvailable()) return fail("The models are not installed");
      await execute("UPDATE system_settings SET smart_search = ?", [body.action === "enable" ? 1 : 0]);
      if (body.action === "enable") { void ensureModels(); wakeIndexer(); }
      return Response.json({ ok: true });
    }
    // For one's own photos: looks for faces, or forgets everything about them
    case "find": {
      await execute("UPDATE user_settings SET find_people = ? WHERE user_id = ?", [body.on ? 1 : 0, user.id]);
      if (body.on) wakeIndexer(); else await forgetPeople(user.id);
      return Response.json({ ok: true });
    }
    case "merge": {
      const others = idList(body.ids, 200);
      const mine = await query<any>(`SELECT id FROM people WHERE user_id = ? AND id IN ${inList([String(body.into ?? ""), ...others])}`, [user.id, String(body.into ?? ""), ...others]);
      if (others.length === 0 || !mine.some((p) => p.id === body.into)) return fail("Person not found", 404);
      await mergePeople(user.id, body.into, others.filter((id) => mine.some((p) => p.id === id)));
      return Response.json({ ok: true });
    }
    case "not_them": {
      const uploads = idList(body.uploads);
      if (uploads.length === 0) return fail("No photos selected");
      return Response.json({ ok: true, count: await notThisPerson(user.id, String(body.id ?? ""), uploads) });
    }
  }
  return fail("Unknown action");
}
