import { queryOne } from "~/.server/db";

/** Lets phones and desktops install the site as an app, and adds it to Android's share sheet. */
export async function loader() {
  let name = "RXShare";
  try { name = (await queryOne<any>("SELECT site_name FROM system_settings LIMIT 1"))?.site_name || name; } catch {}
  const icon = (size: number, purpose: string) => ({ src: `/api/app-icon/${size}`, sizes: `${size}x${size}`, type: "image/png", purpose });
  return new Response(
    JSON.stringify({
      id: "/", name, short_name: name.slice(0, 12), start_url: "/", scope: "/", display: "standalone",
      background_color: "#0b0b0c", theme_color: "#0b0b0c",
      icons: [icon(192, "any"), icon(512, "any"), icon(512, "maskable")],
      share_target: {
        action: "/share-target", method: "POST", enctype: "multipart/form-data",
        params: { files: [{ name: "files", accept: ["image/*", "video/*"] }] },
      },
    }),
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } }
  );
}
