// NEXUSWAVE-SERVER - the signed update packages: what is checked before anything is unpacked.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";

export const COMPONENTS = ["server", "studio"] as const;
export type Component = (typeof COMPONENTS)[number];
export const isComponent = (value: unknown): value is Component => COMPONENTS.includes(value as Component);

export const SCHEMA = "nexuswave-update/1";
export const VERSION = /^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$/;
export const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;
const MAX_FILES = 5000;
const REQUIRED: Record<Component, string[]> = {
  server: ["dist/server.mjs", "package.json", "package-lock.json"],
  studio: ["dist/index.html"],
};
const TOP = /^(dist|nginx)\/|^(package\.json|package-lock\.json|LICENSE)$/;

/** A package or a request that must not be acted on; `code` is a short name Studio has a sentence for. */
export class Rejected extends Error {
  constructor(readonly code: string, readonly status = 422) {
    super(code);
  }
}

export interface Signature {
  component: Component;
  version: string;
  sha256: string;
  signature: string;
}

export const signedMessage = (component: Component, version: string, sha256: string): Buffer =>
  Buffer.from(`nexuswave-pkg/1|${component}|${version}|${sha256}`, "ascii");

/** The .sig.json file that travels beside a package. */
export function parseSignature(text: string): Signature {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Rejected("bad_signature_file");
  }
  const item = (data ?? {}) as Record<string, unknown>;
  if (
    item.schema !== SCHEMA || !isComponent(item.component) || typeof item.version !== "string" || !VERSION.test(item.version) ||
    typeof item.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(item.sha256) || typeof item.signature !== "string" || !/^[0-9a-f]{128}$/.test(item.signature)
  ) {
    throw new Rejected("bad_signature_file");
  }
  return { component: item.component, version: item.version, sha256: item.sha256, signature: item.signature };
}

/** The public key of the machine settings (64 hexadecimal digits); null when it is not set or is not one. */
export function publicKeyFrom(hex: string | undefined): KeyObject | null {
  if (hex === undefined || !/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  try {
    return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(hex, "hex").toString("base64url") }, format: "jwk" });
  } catch {
    return null;
  }
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export interface Entry {
  name: string;
  data: Buffer;
}

/** The plain files of a .tgz. Links, devices, long-name headers and names that leave the folder are refused. */
export function readPackage(archive: Buffer): Entry[] {
  let tar: Buffer;
  try {
    tar = gunzipSync(archive, { maxOutputLength: MAX_UNPACKED_BYTES });
  } catch {
    throw new Rejected("bad_package");
  }
  const entries: Entry[] = [];
  const seen = new Set<string>();
  const text = (from: number, length: number): string => {
    const field = tar.subarray(from, from + length);
    const end = field.indexOf(0);
    return field.subarray(0, end < 0 ? length : end).toString("utf8");
  };
  for (let at = 0; at + 512 <= tar.length; ) {
    if (tar.subarray(at, at + 512).every((byte) => byte === 0)) break;
    const prefix = tar.subarray(at + 257, at + 263).toString("latin1") === "ustar\0" ? text(at + 345, 155) : "";
    const name = (prefix === "" ? "" : `${prefix}/`) + text(at, 100);
    const type = String.fromCharCode(tar[at + 156]);
    const sizeText = text(at + 124, 12).trim();
    if (!/^[0-7]{1,11}$/.test(sizeText)) throw new Rejected("bad_package");
    const size = Number.parseInt(sizeText, 8);
    const start = at + 512;
    at = start + Math.ceil(size / 512) * 512;
    if (type === "5") continue;
    if ((type !== "0" && type !== "\0") || start + size > tar.length) throw new Rejected("bad_package");
    const parts = name.split("/");
    if (!TOP.test(name) || /[\\:]/.test(name) || parts.some((part) => part === "" || part === "." || part === "..") || seen.has(name)) {
      throw new Rejected("bad_package");
    }
    seen.add(name);
    if (seen.size > MAX_FILES) throw new Rejected("bad_package");
    entries.push({ name, data: tar.subarray(start, start + size) });
  }
  return entries;
}

/** Hash, signature and content of a package, in that order: nothing of the archive is read before the signature holds. */
export async function verifyPackage(path: string, signature: Signature, key: KeyObject | null): Promise<Entry[]> {
  if (key === null) throw new Rejected("no_key");
  if ((await sha256File(path)) !== signature.sha256) throw new Rejected("hash_mismatch");
  const message = signedMessage(signature.component, signature.version, signature.sha256);
  if (!verify(null, message, key, Buffer.from(signature.signature, "hex"))) throw new Rejected("bad_signature");
  const entries = readPackage(await readFile(path));
  const names = new Set(entries.map((entry) => entry.name));
  if (!REQUIRED[signature.component].every((name) => names.has(name))) throw new Rejected("wrong_content");
  if (signature.component === "server") {
    let declared: unknown;
    try {
      declared = (JSON.parse(entries.find((entry) => entry.name === "package.json")!.data.toString("utf8")) as { version?: unknown }).version;
    } catch {
      declared = null;
    }
    if (declared !== signature.version) throw new Rejected("wrong_content");
  }
  return entries;
}

export async function writeEntries(entries: Entry[], folder: string): Promise<void> {
  for (const entry of entries) {
    const target = join(folder, ...entry.name.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, entry.data, { mode: 0o644 });
  }
}
