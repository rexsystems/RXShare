import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { createReadStream, createWriteStream } from "fs";
import { open, rm } from "fs/promises";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";

const IV_LENGTH = 12; // 12 bytes for AES-GCM
const AUTH_TAG_LENGTH = 16; // 16 bytes for GCM auth tag
export const ENCRYPTION_HEADER_LENGTH = IV_LENGTH + AUTH_TAG_LENGTH; // 28 bytes prepended to encrypted files

let cachedKey: Buffer | null = null;

/**
 * Returns the encryption key from ENCRYPTION_KEY env var (64-char hex string = 32 bytes).
 * Returns null if ENCRYPTION_KEY is not set (encryption disabled).
 */
export function getEncryptionKey(): Buffer | null {
  if (cachedKey) return cachedKey;

  const hex = process.env.ENCRYPTION_KEY;
  if (!hex) {
    return null;
  }

  if (hex.length !== 64 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error("ENCRYPTION_KEY must be a 64-character hex string (32 bytes). Generate with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"");
  }

  cachedKey = Buffer.from(hex, "hex");
  return cachedKey;
}

/**
 * Returns true if encryption is enabled (ENCRYPTION_KEY is set).
 */
export function isEncryptionEnabled(): boolean {
  return getEncryptionKey() !== null;
}

/**
 * Encrypts a buffer using AES-256-GCM.
 * Returns a buffer with format: [12-byte IV][16-byte AuthTag][ciphertext]
 */
export function encryptBuffer(data: Buffer): Buffer {
  const key = getEncryptionKey();
  if (!key) return data;

  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Prepend IV + AuthTag to ciphertext
  return Buffer.concat([iv, authTag, encrypted]);
}

/**
 * Decrypts a buffer that was encrypted with encryptBuffer().
 * Expects format: [12-byte IV][16-byte AuthTag][ciphertext]
 * If decryption fails (e.g. legacy unencrypted file), returns the original data.
 */
export function decryptBuffer(data: Buffer): Buffer {
  const key = getEncryptionKey();
  if (!key) return data;

  // Too small to be an encrypted file — must be legacy unencrypted
  if (data.length < ENCRYPTION_HEADER_LENGTH) {
    return data;
  }

  try {
    const iv = data.subarray(0, IV_LENGTH);
    const authTag = data.subarray(IV_LENGTH, ENCRYPTION_HEADER_LENGTH);
    const ciphertext = data.subarray(ENCRYPTION_HEADER_LENGTH);

    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    // Decryption failed — likely a legacy unencrypted file
    return data;
  }
}

/**
 * Returns the decrypted content size for a given on-disk (encrypted) size.
 * If encryption is disabled, returns the size as-is.
 * Subtracts the 28-byte header (IV + AuthTag) from encrypted files.
 */
export function getDecryptedSize(onDiskSize: number): number {
  const key = getEncryptionKey();
  if (!key) return onDiskSize;

  // If file is smaller than the header, it's not encrypted (legacy)
  if (onDiskSize < ENCRYPTION_HEADER_LENGTH) {
    return onDiskSize;
  }

  return onDiskSize - ENCRYPTION_HEADER_LENGTH;
}

export const toWeb = (stream: Readable) => Readable.toWeb(stream) as ReadableStream<Uint8Array>;

/** encryptBuffer() for files of any size. The auth tag is only known at the end, so its place is filled in afterwards. */
export async function encryptFile(source: string, target: string): Promise<void> {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey()!, iv);
  try {
    const out = createWriteStream(target);
    out.write(Buffer.concat([iv, Buffer.alloc(AUTH_TAG_LENGTH)]));
    await pipeline(createReadStream(source, { highWaterMark: 1 << 20 }), cipher, out);
    const file = await open(target, "r+");
    try { await file.write(cipher.getAuthTag(), 0, AUTH_TAG_LENGTH, IV_LENGTH); } finally { await file.close(); }
  } catch (err) { await rm(target, { force: true }); throw err; }
}

/** Skips the first bytes of a stream and ends it after a given length */
function window(skip: number, length: number): Transform {
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      const from = Math.min(skip, chunk.length);
      skip -= from;
      const part = chunk.subarray(from, from + length);
      length -= part.length;
      done(null, part);
    },
  });
}

const collect = async (stream: Readable) => { const parts: Buffer[] = []; for await (const c of stream) parts.push(c as Buffer); return Buffer.concat(parts); };

/** First bytes of formats people keep in large files: MP4/MOV, MKV/WebM, ZIP, RIFF, JPEG, PNG, PDF, GIF, OGG, MP3, 7z, RAR, gzip */
const KNOWN_START = /^(?:....ftyp|\x1a\x45\xdf\xa3|PK\x03\x04|RIFF|\xff\xd8\xff|\x89PNG|%PDF|GIF8|OggS|ID3|7z\xbc\xaf|Rar!|\x1f\x8b)/s;

/**
 * Reads part of an encrypted file without decrypting all of it. GCM is counter mode underneath, so decryption can start
 * at any 16-byte block; that is what makes seeking in a long video possible. The auth tag covers the whole file and
 * cannot be checked for a part, so small files, which are cheap to read whole, still go through the checked path.
 */
export async function openEncrypted(
  file: { size: number; range: (start: number, end: number) => Promise<Readable> }, start: number, end: number
): Promise<{ stream: ReadableStream<Uint8Array>; size: number; totalSize: number }> {
  if (file.size <= 8 * 1024 * 1024) {
    const plain = file.size ? decryptBuffer(await collect(await file.range(0, file.size - 1))) : Buffer.alloc(0);
    // Uploaded before encryption was switched on: the stored bytes are the file, 28 more than getDecryptedSize() assumed
    const part = plain.subarray(start, end + 1);
    return { stream: toWeb(Readable.from([part])), size: part.length, totalSize: plain.length };
  }

  const head = await collect(await file.range(0, ENCRYPTION_HEADER_LENGTH + 15));
  if (KNOWN_START.test(head.toString("latin1"))) {
    return { stream: toWeb(await file.range(start, end)), size: end - start + 1, totalSize: file.size };
  }
  const block = Math.floor(start / 16);
  const counter = Buffer.alloc(16);
  head.copy(counter, 0, 0, IV_LENGTH);
  counter.writeUInt32BE((block + 2) >>> 0, IV_LENGTH); // GCM keeps counter 1 for the tag; the data starts at 2
  const body = await file.range(ENCRYPTION_HEADER_LENGTH + block * 16, ENCRYPTION_HEADER_LENGTH + end);
  const out = window(start - block * 16, end - start + 1);
  void pipeline(body, createDecipheriv("aes-256-ctr", getEncryptionKey()!, counter), out).catch(() => {}); // a visitor closing the page ends up here
  return { stream: toWeb(out), size: end - start + 1, totalSize: file.size - ENCRYPTION_HEADER_LENGTH };
}
