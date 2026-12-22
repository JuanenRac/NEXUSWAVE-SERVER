// NEXUSWAVE-SERVER - password hashes, sealed secrets and the encrypted backup.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const SCRYPT = { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const derive = (secret: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(secret, salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))));

export interface PasswordHash {
  salt: string;
  hash: string;
}

export async function hashPassword(password: string): Promise<PasswordHash> {
  const salt = randomBytes(16);
  return { salt: salt.toString("base64"), hash: (await derive(password, salt)).toString("base64") };
}

export async function checkPassword(password: string, stored: PasswordHash): Promise<boolean> {
  const wanted = Buffer.from(stored.hash, "base64");
  const found = await derive(password, Buffer.from(stored.salt, "base64"));
  return wanted.length === found.length && timingSafeEqual(wanted, found);
}

export interface Sealed {
  iv: string;
  tag: string;
  data: string;
}

export function seal(key: Buffer, text: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
}

/** Throws when the key is another one or the content was changed. */
export function unseal(key: Buffer, sealed: Sealed): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]).toString("utf8");
}

export const BACKUP_SCHEMA = "nexuswave-backup/1";

export interface BackupFile extends Sealed {
  schema: typeof BACKUP_SCHEMA;
  version: string;
  created: string;
  salt: string;
}

export async function sealBackup(passphrase: string, content: unknown, version: string, created: Date): Promise<BackupFile> {
  const salt = randomBytes(16);
  const sealed = seal(await derive(passphrase, salt), JSON.stringify(content));
  return { schema: BACKUP_SCHEMA, version, created: created.toISOString(), salt: salt.toString("base64"), ...sealed };
}

/** The content of a backup, or null when the file is not one, the passphrase is another or it was changed. */
export async function openBackup(passphrase: string, file: unknown): Promise<unknown> {
  if (typeof file !== "object" || file === null) return null;
  const { schema, salt, iv, tag, data } = file as Record<string, unknown>;
  if (schema !== BACKUP_SCHEMA || typeof salt !== "string" || typeof iv !== "string" || typeof tag !== "string" || typeof data !== "string") return null;
  try {
    return JSON.parse(unseal(await derive(passphrase, Buffer.from(salt, "base64")), { iv, tag, data })) as unknown;
  } catch {
    return null;
  }
}
