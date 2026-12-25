import { fail, idList, readJson, requireUser } from "~/.server/api";
import { execute } from "~/.server/db";
import { duplicateKey } from "~/.server/library";

/** "Keep all" on the Duplicates page: remembers a group so it is not suggested again. */
export async function action({ request }: { request: Request }) {
  if (request.method !== "POST") return fail("Method not allowed", 405);
  const user = await requireUser(request, "photo_library");
  const ids = idList((await readJson(request)).ids, 500);
  if (ids.length < 2) return fail("Not a group");
  await execute("INSERT OR IGNORE INTO kept_duplicates (user_id, group_key) VALUES (?, ?)", [user.id, duplicateKey(ids)]);
  return Response.json({ ok: true });
}
