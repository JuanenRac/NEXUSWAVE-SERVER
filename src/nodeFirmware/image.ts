// NEXUSWAVE-SERVER - a signed image of a node: what is checked before a byte of it is sent to a node.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// The same file and the same message NEXUSWAVE-FIRMWARE signs and checks; the node checks all of it again by itself.

import { createHash, verify, type KeyObject } from "node:crypto";
import { Rejected } from "../maintenance/package";

export const IMAGE_SCHEMA = "nexuswave-fw-update/1";
/** The application slot of a node is smaller than this; anything larger is not an image. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** The node reads the signature from one header of the request. */
export const MAX_SIGNATURE_TEXT = 1024;

export interface ImageSignature {
  schema: typeof IMAGE_SCHEMA;
  component: string;
  board: string;
  version: string;
  size: number;
  sha256: string;
  signature: string;
}

export const imageMessage = (image: Omit<ImageSignature, "schema" | "signature">): Buffer =>
  Buffer.from(`nexuswave-fw/1|${image.component}|${image.board}|${image.version}|${image.size}|${image.sha256}`, "ascii");

export function parseImageSignature(text: string): ImageSignature {
  let data: unknown;
  try {
    data = text.length > MAX_SIGNATURE_TEXT ? null : JSON.parse(text);
  } catch {
    data = null;
  }
  const item = (data ?? {}) as Record<string, unknown>;
  const fits = (value: unknown, pattern: RegExp): value is string => typeof value === "string" && pattern.test(value);
  if (
    item.schema !== IMAGE_SCHEMA ||
    !fits(item.component, /^nexuswave-[a-z-]{1,40}$/) ||
    !fits(item.board, /^[a-z0-9]{1,32}$/) ||
    !fits(item.version, /^[0-9]{1,6}(\.[0-9]{1,6}){2,3}$/) ||
    !Number.isSafeInteger(item.size) || (item.size as number) < 1 || (item.size as number) > MAX_IMAGE_BYTES ||
    !fits(item.sha256, /^[0-9a-f]{64}$/) ||
    !fits(item.signature, /^[0-9a-f]{128}$/)
  ) {
    throw new Rejected("bad_signature_file");
  }
  const { component, board, version, size, sha256, signature } = item as unknown as ImageSignature;
  return { schema: IMAGE_SCHEMA, component, board, version, size, sha256, signature };
}

/** Size, hash and signature. Without a key on the server nothing is accepted. */
export function verifyImage(image: Buffer, signature: ImageSignature, key: KeyObject | null): void {
  if (key === null) throw new Rejected("no_key");
  // What comes with a request is checked for what it is: an array or a text also has a length.
  if (typeof image !== "object" || Array.isArray(image) || !Buffer.isBuffer(image)) throw new Rejected("hash_mismatch");
  if (image.length !== signature.size || createHash("sha256").update(image).digest("hex") !== signature.sha256) {
    throw new Rejected("hash_mismatch");
  }
  if (!verify(null, imageMessage(signature), key, Buffer.from(signature.signature, "hex"))) throw new Rejected("bad_signature");
}
