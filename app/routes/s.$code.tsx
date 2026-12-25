import { queryOne, execute } from "~/.server/db";

export async function loader({ params }: { params: { code: string } }) {
  const link = await queryOne<any>(
    "SELECT sl.*, u.file_name FROM short_links sl LEFT JOIN uploads u ON sl.upload_id = u.id WHERE sl.code = ?",
    [params.code]
  );
  if (!link) throw new Response("Not Found", { status: 404 });
  await execute("UPDATE short_links SET clicks = clicks + 1 WHERE id = ?", [link.id]);
  
  if (link.external_url) {
    // Re-validate external URL at redirect time to prevent open redirect attacks
    try {
      const parsed = new URL(link.external_url);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        throw new Response("Invalid redirect URL", { status: 400 });
      }
    } catch {
      throw new Response("Invalid redirect URL", { status: 400 });
    }
    return new Response(null, { status: 302, headers: { Location: link.external_url } });
  }
  
  return new Response(null, { status: 302, headers: { Location: `/v/${link.file_name}` } });
}

export default function ShortRedirect() { return null; }
