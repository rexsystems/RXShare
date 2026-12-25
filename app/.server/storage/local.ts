import { join, dirname, resolve, relative } from "path";
import { access, copyFile, mkdir, readFile, rename, stat, unlink, writeFile } from "fs/promises";
import { createReadStream } from "fs";
import type { StorageAdapter } from "./adapter";
import { decryptBuffer, encryptBuffer, encryptFile, getDecryptedSize, isEncryptionEnabled, openEncrypted, toWeb } from "../encryption";

const uploadsDir = process.env.UPLOADS_DIR || join(process.cwd(), "data", "uploads");

function safePath(filePath: string): string {
  const full = resolve(uploadsDir, filePath);
  // Ensure resolved path is still inside uploadsDir
  const rel = relative(uploadsDir, full);
  if (rel.startsWith("..") || resolve(uploadsDir, rel) !== full) {
    throw new Error("Invalid file path");
  }
  return full;
}

export function createLocalStorage(): StorageAdapter {
  return {
    async save(filePath: string, data: Buffer) {
      const full = safePath(filePath);
      await mkdir(dirname(full), { recursive: true });
      const toWrite = encryptBuffer(data);
      await writeFile(full, toWrite);
    },
    async saveFile(filePath: string, source: string) {
      const full = safePath(filePath);
      await mkdir(dirname(full), { recursive: true });
      if (isEncryptionEnabled()) { await encryptFile(source, full); return; }
      try { await rename(source, full); }
      catch (err: any) {
        if (err.code !== "EXDEV") throw err;
        await copyFile(source, full); // the uploads folder is on another disk
      }
    },
    async read(filePath: string) {
      const raw = await readFile(safePath(filePath));
      return decryptBuffer(raw);
    },
    async readStream(filePath: string) {
      const full = safePath(filePath);
      const { size } = await stat(full);
      if (!isEncryptionEnabled()) return { stream: toWeb(createReadStream(full)), size };
      const plain = getDecryptedSize(size);
      return openEncrypted({ size, range: async (start, end) => createReadStream(full, { start, end }) }, 0, plain - 1);
    },
    async readRangeStream(filePath: string, start: number, end: number) {
      const full = safePath(filePath);
      const { size } = await stat(full);
      if (!isEncryptionEnabled()) return { stream: toWeb(createReadStream(full, { start, end })), size: end - start + 1, totalSize: size };
      const { stream, size: length, totalSize } = await openEncrypted({ size, range: async (s, e) => createReadStream(full, { start: s, end: e }) }, start, end);
      return { stream, size: length, totalSize };
    },
    async getSize(filePath: string) {
      const full = safePath(filePath);
      const info = await stat(full);
      return getDecryptedSize(info.size);
    },
    async delete(filePath: string) {
      try { await unlink(safePath(filePath)); } catch {}
    },
    async exists(filePath: string) {
      try { await access(safePath(filePath)); return true; } catch { return false; }
    },
    getUrl(filePath: string) {
      return `/api/files/${filePath}`;
    },
    localPath(filePath: string) {
      return isEncryptionEnabled() ? null : safePath(filePath);
    },
  };
}
