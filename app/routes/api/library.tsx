import { peopleIn } from "~/.server/ai/people";
import { fail, idList, readJson, requireUser } from "~/.server/api";
import { query, queryOne } from "~/.server/db";
import { inList } from "~/.server/db/dialect";
import { ASSET_COLUMNS, getBucketAssets, getBuckets, getMemories, toAsset, toDetails } from "~/.server/library";

/** Read side of the photo library: /api/library/buckets, /bucket, /memories, /asset, and POST /assets for a list of ids */
export async function loader({ request, params }: { request: Request; params: { what: string } }) {
  const what = params.what;
  const user = await requireUser(request);
  const q = new URL(request.url).searchParams;

  switch (what) {
    case "buckets":
      return Response.json(await getBuckets(user.id, q));
    case "bucket": {
      const month = q.get("month") || "";
      if (!/^\d{4}-\d{2}$/.test(month)) return fail("Invalid month");
      return Response.json(await getBucketAssets(user.id, q, month));
    }
    case "memories": {
      const day = q.get("day") || "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail("Invalid day");
      return Response.json(await getMemories(user.id, day));
    }
    case "asset": {
      const row = await queryOne<any>("SELECT * FROM uploads WHERE id = ? AND user_id = ?", [q.get("id") || "", user.id]);
      if (!row) return fail("Not found", 404);
      const albums = await query<any>("SELECT a.id, a.name FROM album_uploads au JOIN albums a ON a.id = au.album_id WHERE au.upload_id = ? ORDER BY a.name", [row.id]);
      return Response.json(toDetails(row, albums, await peopleIn(user.id, row.id)));
    }
  }
  return fail("Not found", 404);
}

export async function action({ request, params }: { request: Request; params: { what: string } }) {
  const user = await requireUser(request);
  if (params.what !== "assets" || request.method !== "POST") return fail("Not found", 404);
  const ids = idList((await readJson(request)).ids, 1000);
  if (ids.length === 0) return Response.json([]);
  return Response.json(
    (await query(
      `SELECT ${ASSET_COLUMNS} FROM uploads u WHERE u.user_id = ? AND u.deleted_at IS NULL AND u.id IN ${inList(ids)} ORDER BY u.taken_at DESC, u.id`,
      [user.id, ...ids]
    )).map(toAsset)
  );
}
