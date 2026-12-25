import { createReadStream } from "fs";
import { rm, stat } from "fs/promises";
import type { Readable } from "stream";
import { Upload } from "@aws-sdk/lib-storage";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import type { StorageAdapter } from "./adapter";
import { decryptBuffer, encryptBuffer, encryptFile, getDecryptedSize, isEncryptionEnabled, openEncrypted, toWeb } from "../encryption";

function getClient() {
  return new S3Client({
    region: process.env.S3_REGION || "us-east-1",
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: !!process.env.S3_ENDPOINT,
    // Newer SDKs add checksum trailers by default, which R2, older MinIO and others reject
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY || "",
      secretAccessKey: process.env.S3_SECRET_KEY || "",
    },
  });
}

const MB = 1024 * 1024;
const bucket = () => process.env.S3_BUCKET || "rxshare";

export function createS3Storage(): StorageAdapter {
  const client = getClient();
  const objectSize = async (key: string) => (await client.send(new HeadObjectCommand({ Bucket: bucket(), Key: key }))).ContentLength ?? 0;
  const objectRange = async (key: string, start: number, end: number) =>
    (await client.send(new GetObjectCommand({ Bucket: bucket(), Key: key, Range: `bytes=${start}-${end}` }))).Body as Readable;
  return {
    async save(filePath: string, data: Buffer) {
      const toUpload = encryptBuffer(data);
      await client.send(new PutObjectCommand({ Bucket: bucket(), Key: filePath, Body: toUpload }));
    },
    async saveFile(filePath: string, source: string) {
      const encrypted = isEncryptionEnabled() ? `${source}.enc` : null;
      try {
        if (encrypted) await encryptFile(source, encrypted);
        const { size } = await stat(encrypted ?? source);
        const object = { Bucket: bucket(), Key: filePath, Body: createReadStream(encrypted ?? source) };
        if (size < 64 * MB) await client.send(new PutObjectCommand({ ...object, ContentLength: size }));
        // One request may carry 5 GB at most, and a failed part is cheaper to repeat than a whole video
        else await new Upload({ client, params: object, queueSize: 3, partSize: Math.max(16 * MB, Math.ceil(size / 9000)) }).done();
      } finally {
        if (encrypted) await rm(encrypted, { force: true });
      }
    },
    async read(filePath: string) {
      const res = await client.send(new GetObjectCommand({ Bucket: bucket(), Key: filePath }));
      const raw = Buffer.from(await res.Body!.transformToByteArray());
      return decryptBuffer(raw);
    },
    async readStream(filePath: string) {
      if (isEncryptionEnabled()) {
        const size = await objectSize(filePath);
        return openEncrypted({ size, range: (s, e) => objectRange(filePath, s, e) }, 0, getDecryptedSize(size) - 1);
      }
      const res = await client.send(new GetObjectCommand({ Bucket: bucket(), Key: filePath }));
      return { stream: res.Body!.transformToWebStream() as ReadableStream<Uint8Array>, size: res.ContentLength ?? 0 };
    },
    async readRangeStream(filePath: string, start: number, end: number) {
      const size = await objectSize(filePath);
      if (isEncryptionEnabled()) return openEncrypted({ size, range: (s, e) => objectRange(filePath, s, e) }, start, end);
      return { stream: toWeb(await objectRange(filePath, start, end)), size: end - start + 1, totalSize: size };
    },
    async getSize(filePath: string) {
      const res = await client.send(new HeadObjectCommand({ Bucket: bucket(), Key: filePath }));
      const onDiskSize = res.ContentLength ?? 0;
      return getDecryptedSize(onDiskSize);
    },
    async delete(filePath: string) {
      try { await client.send(new DeleteObjectCommand({ Bucket: bucket(), Key: filePath })); } catch {}
    },
    async exists(filePath: string) {
      try { await client.send(new HeadObjectCommand({ Bucket: bucket(), Key: filePath })); return true; } catch { return false; }
    },
    getUrl(filePath: string) {
      return `/api/files/${filePath}`;
    },
  };
}
