import { fail, idList, readJson, requireUser } from "~/.server/api";
import { query, queryOne } from "~/.server/db";
import { ASSET_COLUMNS, getBucketAssets, getBuckets, getMemories, toAsset, toDetails } from "~/.server/library";

/** Read side of the photo library: /api/library/buckets, /bucket, /memories, /asset, and POST /assets for a list of ids */
export async function loader({ request, params }: { request: Request; params: { what: string } }) {
  const what = params.what;
  const user = await requireUser(request);
  const q = new URL(request.url).searchParams;

  switch (what) {
    case "buckets":
      return Response.json(getBuckets(user.id, q));
    case "bucket": {
      const month = q.get("month") || "";
      if (!/^\d{4}-\d{2}$/.test(month)) return fail("Invalid month");
      return Response.json(getBucketAssets(user.id, q, month));
    }
    case "memories": {
      const day = q.get("day") || "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail("Invalid day");
      return Response.json(getMemories(user.id, day));
    }
    case "asset": {
      const row = queryOne<any>("SELECT * FROM uploads WHERE id = ? AND user_id = ?", [q.get("id") || "", user.id]);
      if (!row) return fail("Not found", 404);
      const albums = query<any>("SELECT a.id, a.name FROM album_uploads au JOIN albums a ON a.id = au.album_id WHERE au.upload_id = ? ORDER BY a.name", [row.id]);
      return Response.json(toDetails(row, albums));
    }
  }
  return fail("Not found", 404);
}

export async function action({ request, params }: { request: Request; params: { what: string } }) {
  const user = await requireUser(request);
  if (params.what !== "assets" || request.method !== "POST") return fail("Not found", 404);
  const ids = idList((await readJson(request)).ids, 1000);
  return Response.json(
    query(
      `SELECT ${ASSET_COLUMNS} FROM uploads u WHERE u.user_id = ? AND u.deleted_at IS NULL AND u.id IN (SELECT value FROM json_each(?)) ORDER BY u.taken_at DESC, u.id`,
      [user.id, JSON.stringify(ids)]
    ).map(toAsset)
  );
}
