import { readFile } from "fs/promises";
import sharp from "sharp";
import { queryOne } from "~/.server/db";
import { findLogoFile } from "~/.server/logo";
import { DEFAULT_LOGO } from "~/lib/brand";

const BACKGROUND = "#0b0b0c";
const cache = new Map<string, { png: Buffer; until: number }>();

async function siteLogo(url: string): Promise<Buffer | null> {
  try {
    if (url.startsWith("/api/logo")) {
      const file = findLogoFile();
      return file ? await readFile(file.path) : null;
    }
    if (!/^https?:\/\//.test(url)) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok || Number(res.headers.get("content-length") ?? 0) > 5_000_000) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch { return null; }
}

/** Home-screen icon: the site's own logo on the app background. A plain picture symbol stands in when there is no logo to load. */
export async function loader({ params }: { params: { size: string } }) {
  const size = [180, 192, 512].includes(Number(params.size)) ? Number(params.size) : 192;
  const sys = await queryOne<any>("SELECT logo_url, primary_color FROM system_settings LIMIT 1");
  const logoUrl = sys?.logo_url?.trim() || DEFAULT_LOGO;
  const key = `${size}:${logoUrl}:${sys?.primary_color}`;

  let hit = cache.get(key);
  if (!hit || hit.until < Date.now()) {
    const inner = Math.round(size * 0.62); // stays inside the circle Android may crop to
    const logo = await siteLogo(logoUrl);
    let png: Buffer | null = null;
    if (logo) {
      try {
        const mark = await sharp(logo, { density: 300 }).resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
        png = await sharp({ create: { width: size, height: size, channels: 4, background: BACKGROUND } }).composite([{ input: mark, gravity: "center" }]).png().toBuffer();
      } catch {}
    }
    const fromLogo = !!png;
    if (!png) {
      const color = /^#[0-9a-f]{6}$/i.test(sys?.primary_color ?? "") ? sys.primary_color : "#f97316";
      png = await sharp(Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${BACKGROUND}"/><rect x="24" y="28" width="52" height="44" rx="6" fill="none" stroke="${color}" stroke-width="6"/><circle cx="40" cy="42" r="4.5" fill="${color}"/><path d="M27 66l15-13 9 8 11-12 12 13" fill="none" stroke="${color}" stroke-width="6" stroke-linejoin="round"/></svg>`
      ), { density: 600 }).resize(size, size).png().toBuffer();
    }
    if (cache.size > 20) cache.clear();
    hit = { png, until: Date.now() + (fromLogo ? 86_400_000 : 600_000) };
    cache.set(key, hit);
  }
  return new Response(new Uint8Array(hit.png), { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" } });
}
