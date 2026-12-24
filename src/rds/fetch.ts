// NEXUSWAVE-SERVER - reading a text from outside: an address on the web, the metadata of a stream or a file.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// What comes from outside is data: it is cut to a size, never run, and an address inside the network of the server is
// refused unless the administrator allowed that host.

import { lookup, type LookupAddress } from "node:dns";
import { lstat, readFile } from "node:fs/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { join } from "node:path";
import { FILE_NAME, type Source, type Value } from "./model";

export const MAX_BYTES = 64 * 1024;
const MAX_METAINT = 64 * 1024;
const TIMEOUT_MS = 5000;

export interface SourceLimits {
  /** Hosts the administrator allows although they are inside the network, or reached without TLS. */
  allowedHosts: string[];
  /** The only folder files are read from; null: no file source. */
  folder: string | null;
}

/** Why a source could not be read: a short code, never the address or what it answered. */
export class SourceError extends Error {}

const inside = new BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) {
  inside.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [["::", 96], ["64:ff9b::", 96], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) {
  inside.addSubnet(address, prefix, "ipv6");
}

export const isInside = (address: string): boolean => inside.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

/** Resolves a name and refuses it when any of its addresses is inside, so that the one used is one that was checked. */
const guarded = (hostname: string, options: { all?: boolean }, callback: (error: Error | null, address?: string | LookupAddress[], family?: number) => void): void => {
  lookup(hostname, { all: true }, (error, found) => {
    if (error !== null) return callback(new SourceError("unreachable"));
    if (found.length === 0 || found.some((entry) => isInside(entry.address))) return callback(new SourceError("address_not_allowed"));
    if (options.all) return callback(null, found);
    callback(null, found[0].address, found[0].family);
  });
};

function open(address: string, limits: SourceLimits, headers: Record<string, string>): Promise<IncomingMessage> {
  const url = new URL(address);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const allowed = limits.allowedHosts.includes(host.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && allowed)) return Promise.reject(new SourceError("tls_required"));
  // A literal address is not resolved, so it is judged here.
  if (!allowed && isIP(host) !== 0 && isInside(host)) return Promise.reject(new SourceError("address_not_allowed"));
  const request = url.protocol === "https:" ? https.request : http.request;
  return new Promise((resolve, reject) => {
    const sent = request(url, {
      headers: { "user-agent": "NEXUSWAVE-SERVER", ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      agent: false,
      ...(allowed ? {} : { lookup: guarded as never }),
    });
    sent.on("response", (response) => {
      // A redirection is not followed: it could lead anywhere.
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new SourceError(`status_${response.statusCode}`));
      } else resolve(response);
    });
    sent.on("error", (error) => reject(error instanceof SourceError ? error : new SourceError("unreachable")));
    sent.end();
  });
}

async function body(response: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of response) {
      size += (part as Buffer).length;
      if (size > MAX_BYTES) throw new SourceError("too_large");
      parts.push(part as Buffer);
    }
  } catch (error) {
    throw error instanceof SourceError ? error : new SourceError("unreachable");
  }
  return Buffer.concat(parts).toString("utf8");
}

/** The StreamTitle of the first block of metadata of an Icecast or Shoutcast stream; the audio is thrown away. */
async function streamTitle(response: IncomingMessage): Promise<string> {
  const every = Number(response.headers["icy-metaint"]);
  if (!Number.isInteger(every) || every < 1 || every > MAX_METAINT) {
    response.destroy();
    throw new SourceError("no_metadata");
  }
  let held = Buffer.alloc(0);
  try {
    for await (const part of response) {
      held = Buffer.concat([held, part as Buffer]);
      if (held.length <= every) continue;
      const length = held[every] * 16;
      if (held.length < every + 1 + length) continue;
      const block = held.subarray(every + 1, every + 1 + length).toString("utf8");
      return /StreamTitle='(.*?)';/s.exec(block)?.[1] ?? "";
    }
  } catch {
    throw new SourceError("unreachable");
  } finally {
    response.destroy();
  }
  throw new SourceError("no_metadata");
}

const at = (value: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((found, key) => (typeof found === "object" && found !== null && Object.hasOwn(found, key) ? (found as Record<string, unknown>)[key] : undefined), value);
const plain = (value: unknown): string => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");

/** The first element of that path of names in an XML text (a playout file, or a feed). Entities of the text are only the five of XML. */
function element(text: string, path: string): string {
  let part = text;
  for (const name of path.split(".")) {
    const found = new RegExp(`<${name}(?:\\s[^<>]{0,256})?>([\\s\\S]*?)</${name}>`).exec(part);
    if (found === null) return "";
    part = found[1];
  }
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return part.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1").replace(/&(amp|lt|gt|quot|apos);/g, (_all, name: string) => entities[name]).trim();
}

/** "Artist - Title" is what most players write. */
function split(text: string): Value {
  const found = /^(.+?) - (.+)$/.exec(text);
  return { artist: found?.[1].trim() ?? "", title: found?.[2].trim() ?? "", text };
}

/**
 * What a text says: JSON with `artist`, `title` and `text` (or the field named), XML with the element named, or else its
 * first line.
 */
export function extract(raw: string, field: string | undefined): Value {
  const text = raw.replace(/^\ufeff/, "").trim();
  if (text.startsWith("{") || text.startsWith("[")) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new SourceError("unreadable");
    }
    if (field !== undefined) return split(plain(at(data, field)));
    const artist = plain(at(data, "artist"));
    const title = plain(at(data, "title"));
    return { artist, title, text: plain(at(data, "text")) || [artist, title].filter((part) => part !== "").join(" - ") };
  }
  if (field !== undefined) return split(element(text, field));
  return split(text.split(/\r?\n/, 1)[0]);
}

/** Reads a source that is asked. MQTT and webhooks are given their value instead. */
export async function readSource(source: Source, limits: SourceLimits): Promise<Value> {
  if (source.type === "http") return extract(await body(await open(source.url as string, limits, {})), source.field);
  if (source.type === "icy") return split(await streamTitle(await open(source.url as string, limits, { "icy-metadata": "1" })));
  if (source.type === "file") {
    const name = source.file as string;
    if (limits.folder === null) throw new SourceError("no_folder");
    if (!FILE_NAME.test(name)) throw new SourceError("unreadable");
    const path = join(limits.folder, name);
    const found = await lstat(path).catch(() => null);
    // A link could name a file anywhere else.
    if (found === null || !found.isFile()) throw new SourceError("no_file");
    if (found.size > MAX_BYTES) throw new SourceError("too_large");
    return extract(await readFile(path, "utf8"), source.field);
  }
  throw new SourceError("not_asked");
}
