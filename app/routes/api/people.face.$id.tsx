import sharp from "sharp";
import { requireUser } from "~/.server/api";
import { queryOne } from "~/.server/db";
import { getStorage } from "~/.server/storage";

const made = new Map<string, Buffer>();

/** One face, cut out of its photo. Only for the owner. */
export async function loader({ request, params }: { request: Request; params: { id: string } }) {
  const user = await requireUser(request);
  const face = await queryOne<any>(
    "SELECT f.x, f.y, f.w, f.h, u.display_path, u.thumbnail_path FROM faces f JOIN uploads u ON u.id = f.upload_id WHERE f.id = ? AND f.user_id = ?", [params.id, user.id]);
  if (!face) return new Response("Not Found", { status: 404 });

  let image = made.get(params.id);
  if (!image) {
    try {
      const picture = sharp(await (await getStorage()).read(face.display_path || face.thumbnail_path));
      const { width = 1, height = 1 } = await picture.metadata();
      // A square with some room around the head, moved back inside the photo where it sticks out
      const side = Math.max(1, Math.floor(Math.min(Math.max(face.w * width, face.h * height) * 1.6, width, height)));
      const place = (middle: number, size: number) => Math.round(Math.min(Math.max(middle * size - side / 2, 0), size - side));
      image = await picture.extract({ left: place(face.x + face.w / 2, width), top: place(face.y + face.h * 0.45, height), width: side, height: side })
        .resize(224, 224).webp({ quality: 80 }).toBuffer();
    } catch { return new Response("Not Found", { status: 404 }); }
    if (made.size >= 400) made.delete(made.keys().next().value!);
    made.set(params.id, image);
  }
  return new Response(new Uint8Array(image), { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=86400", Vary: "Cookie", "X-Content-Type-Options": "nosniff" } });
}
