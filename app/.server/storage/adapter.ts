import "~/.server/config";

export interface StorageAdapter {
  save(filePath: string, data: Buffer): Promise<void>;
  /** Stores a complete local file without loading it into memory. The source may be moved, or left for the caller to remove. */
  saveFile(filePath: string, source: string): Promise<void>;
  read(filePath: string): Promise<Buffer>;
  readStream(filePath: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number }>;
  readRangeStream(filePath: string, start: number, end: number): Promise<{ stream: ReadableStream<Uint8Array>; size: number; totalSize: number }>;
  getSize(filePath: string): Promise<number>;
  delete(filePath: string): Promise<void>;
  exists(filePath: string): Promise<boolean>;
  getUrl(filePath: string, request?: Request): string;
  /** Absolute path of a plain, unencrypted file on this machine, or null when it has to go through read() */
  localPath?(filePath: string): string | null;
}

export type StorageType = "local" | "s3";

export function getStorageType(): StorageType {
  const t = (process.env.STORAGE_TYPE || "local").toLowerCase();
  if (t === "s3") return "s3";
  return "local";
}
