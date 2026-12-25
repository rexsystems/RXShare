import { checkAccess } from "~/.server/access";
import { queryOne } from "~/.server/db";
import { serveFile } from "~/.server/serve";

export async function loader({ params, request }: { params: { id: string }; request: Request }) {
  const upload = await queryOne<any>("SELECT * FROM uploads WHERE id = ?", [params.id]);
  const access = await checkAccess(upload, request);
  if (!access.ok || !upload.thumbnail_path) return new Response("Not Found", { status: 404 });
  return serveFile(request, upload.thumbnail_path, { contentType: "image/webp", cache: access.publicCache ? "public" : "none" });
}
