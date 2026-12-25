import { checkAccess } from "~/.server/access";
import { queryOne, execute } from "~/.server/db";
import { safeContentType, serveFile } from "~/.server/serve";

export async function loader({ params, request }: { params: { fileName: string }; request: Request }) {
  const upload = await queryOne<any>("SELECT * FROM uploads WHERE file_name = ?", [params.fileName]);
  const access = await checkAccess(upload, request);
  if (!access.ok) return new Response(access.reason === "password" ? "Password required" : access.reason === "expired" ? "This link has expired" : "Not Found", { status: access.status });

  // A player asking for the next chunk is not a new download
  if (!request.headers.get("Range")) await execute("UPDATE uploads SET downloads = downloads + 1 WHERE id = ?", [upload.id]);

  return serveFile(request, upload.file_path, {
    contentType: safeContentType(upload.mime_type),
    fileName: upload.original_name,
    cache: access.publicCache ? "public" : "none",
  });
}
