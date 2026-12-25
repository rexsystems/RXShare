import { getSession } from "~/.server/session";
import { isAdmin } from "~/.server/auth";
import { query } from "~/.server/db";

export async function loader({ request }: { request: Request }) {
  const session = await getSession(request);
  if (!session || !await isAdmin(session.user.id)) return Response.json({ error: "Forbidden" }, { status: 403 });

  const url = new URL(request.url);
  const range = url.searchParams.get("range") || "month"; // day, week, month, lifetime

  // Calculate date filter
  let dateFilter = "";
  let days = 30;
  switch (range) {
    case "day": days = 1; break;
    case "week": days = 7; break;
    case "month": days = 30; break;
    case "lifetime": days = 0; break;
  }
  // A date we computed ourselves, so it is safe to put into the query
  if (days) dateFilter = `AND created_at >= '${new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)}'`;

  const uploadsPerDay = await query<any>(
    `SELECT SUBSTR(created_at, 1, 10) as date, COUNT(*) as count, SUM(file_size) as size FROM uploads WHERE 1=1 ${dateFilter} GROUP BY SUBSTR(created_at, 1, 10) ORDER BY date`
  );

  const topUploaders = await query<any>(
    `SELECT u.username, COUNT(up.id) as count, SUM(up.file_size) as size FROM uploads up JOIN users u ON up.user_id = u.id WHERE 1=1 ${dateFilter.replace('created_at', 'up.created_at')} GROUP BY up.user_id, u.username ORDER BY count DESC LIMIT 5`
  );

  const typeDistribution = await query<any>(
    `SELECT mime_type, COUNT(*) as count FROM uploads WHERE 1=1 ${dateFilter} GROUP BY mime_type`
  );

  const totals = await query<any>(
    `SELECT COALESCE(SUM(views), 0) as total_views, COALESCE(SUM(downloads), 0) as total_downloads FROM uploads WHERE 1=1 ${dateFilter}`
  );

  // Total counts (always lifetime for the stat cards)
  const lifetimeTotals = await query<any>(
    "SELECT COALESCE(SUM(views), 0) as total_views, COALESCE(SUM(downloads), 0) as total_downloads, COUNT(*) as total_uploads FROM uploads"
  );

  return Response.json({
    uploadsPerDay,
    topUploaders,
    typeDistribution,
    totalViews: totals[0]?.total_views ?? 0,
    totalDownloads: totals[0]?.total_downloads ?? 0,
    lifetimeViews: lifetimeTotals[0]?.total_views ?? 0,
    lifetimeDownloads: lifetimeTotals[0]?.total_downloads ?? 0,
    lifetimeUploads: lifetimeTotals[0]?.total_uploads ?? 0,
    range,
    days,
  });
}
