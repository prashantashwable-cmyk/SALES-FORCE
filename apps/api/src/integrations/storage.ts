import { createReadStream } from 'node:fs';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { hmac, safeEqual, sha256 } from '../auth/crypto';

/**
 * Private local-disk storage. Files live outside any web root and are only served through
 * the authenticated /api/documents/:id/download route using a short-lived signed URL.
 * For production, replace with an S3-compatible adapter implementing the same functions.
 */
const root = () => path.resolve(config.storageDir);

export async function putFile(buffer: Buffer, originalName: string) {
  const d = new Date();
  const ext = path.extname(originalName).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
  const key = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}${ext}`;
  const full = path.join(root(), key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, buffer, { flag: 'wx', mode: 0o600 });
  return { storageKey: key, sha256: sha256(buffer), size: buffer.length };
}

export function openFile(storageKey: string) {
  const full = path.join(root(), storageKey);
  if (!full.startsWith(root() + path.sep)) throw new Error('Invalid storage key');
  return createReadStream(full);
}

export async function fileExists(storageKey: string) {
  try { await stat(path.join(root(), storageKey)); return true; } catch { return false; }
}

/** Signed, user-bound, expiring download token. */
export function signDownload(documentId: string, userId: string, ttlSeconds = 300) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = hmac(`${documentId}.${userId}.${exp}`);
  return { exp, sig, url: `/api/documents/${documentId}/download?exp=${exp}&sig=${sig}` };
}

export function verifyDownload(documentId: string, userId: string, exp: number, sig: string) {
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  return safeEqual(hmac(`${documentId}.${userId}.${exp}`), sig);
}

const ALLOWED: Record<string, (b: Buffer) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
  'image/png': (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  'image/webp': (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP',
  'image/heic': () => true,
  'application/pdf': (b) => b.subarray(0, 4).toString() === '%PDF',
  'text/csv': () => true,
  'text/plain': () => true,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': (b) => b[0] === 0x50 && b[1] === 0x4b,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': (b) => b[0] === 0x50 && b[1] === 0x4b,
  'application/msword': () => true,
  'application/vnd.ms-excel': () => true,
};

export function validateUpload(mime: string, buffer: Buffer): string | null {
  const check = ALLOWED[mime];
  if (!check) return `File type ${mime} is not allowed`;
  if (buffer.length === 0) return 'File is empty';
  if (buffer.length > config.maxUploadBytes) return `File exceeds ${Math.round(config.maxUploadBytes / 1048576)} MB limit`;
  if (!check(buffer)) return 'File content does not match its declared type';
  return null;
}
