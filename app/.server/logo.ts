import { existsSync } from "fs";
import { join } from "path";

export const logoDir = join(process.cwd(), "data");
export const allowedExts = [".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico"];

/** The logo uploaded by the admin, if there is one */
export function findLogoFile(): { path: string; ext: string } | null {
  for (const ext of allowedExts) {
    const path = join(logoDir, `logo${ext}`);
    if (existsSync(path)) return { path, ext };
  }
  return null;
}
