// NEXUSWAVE-SERVER - pairing a phone by QR and being found on the network: the two switches and the one-use codes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { randomBytes, X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { DataDir } from "../storage";

export const PAIRING_SETTINGS_FILE = "pairing-settings.json";
/** How long a code of a QR lives, and how many live at once (one more drops the oldest). */
export const PAIRING_CODE_TTL_MS = 5 * 60_000;
export const PAIRING_CODES_MAX = 20;
const CODE = /^[A-Za-z0-9_-]{16,64}$/;

export interface PairingSwitches {
  /** An administrator may make a QR that sets up the app of a phone. */
  pairing: boolean;
  /** The server answers the apps that look for it on the local network. */
  discovery: boolean;
}

export interface PairingOptions {
  folder?: DataDir | null;
  /** What is in place until a person chooses; both off from the factory. */
  defaults?: PairingSwitches;
  /** The public certificate the apps meet at the HTTPS port; null: none is known. */
  certFile?: string | null;
  discoveryPort?: number;
  /** The HTTPS port the apps connect to. */
  publicPort?: number;
}

export interface PairingCode {
  code: string;
  expiresAtMs: number;
  origin: string;
  certFingerprint: string | null;
}

export interface PairingSettings extends PairingSwitches {
  kept: boolean;
  cert_fingerprint: string | null;
  discovery_port: number;
  public_port: number;
}

/** SHA-256 of the certificate in the file (the first one of a chain: the one the server presents), 64 lower-case hex; null when there is none. */
export async function certificateFingerprint(file: string | null): Promise<string | null> {
  if (file === null) return null;
  try {
    const text = await readFile(file, "utf8");
    if (/PRIVATE KEY/.test(text)) return null;
    return new X509Certificate(text).fingerprint256.replace(/:/g, "").toLowerCase();
  } catch {
    return null;
  }
}

/** `https://host[:port]` of an address as a phone is to use it, or null when it is anything else. */
export function cleanOrigin(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 200 || !/^[!-~]+$/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname || url.search || url.hash) return null;
    return url.pathname === "/" ? url.origin : null;
  } catch {
    return null;
  }
}

/** The switches when the value is one of them or both and nothing else; null otherwise. */
export function parseSwitches(value: unknown): Partial<PairingSwitches> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0) return null;
  return entries.every(([key, item]) => (key === "pairing" || key === "discovery") && typeof item === "boolean")
    ? (value as Partial<PairingSwitches>)
    : null;
}

export class PairingControl {
  private switches: PairingSwitches;
  private readonly folder: DataDir | null;
  private readonly certFile: string | null;
  readonly discoveryPort: number;
  readonly publicPort: number;
  /** Codes are in memory only: a restart forgets them, which only makes a QR go stale. */
  private readonly codes = new Map<string, { origin: string; certFingerprint: string | null; endsAt: number }>();
  private readonly listeners: ((switches: PairingSwitches) => void)[] = [];

  constructor(options: PairingOptions = {}) {
    this.folder = options.folder ?? null;
    this.switches = { pairing: false, discovery: false, ...options.defaults };
    this.certFile = options.certFile ?? null;
    this.discoveryPort = options.discoveryPort ?? 18545;
    this.publicPort = options.publicPort ?? 18543;
  }

  get state(): PairingSwitches {
    return { ...this.switches };
  }

  /** Called at once with what is in place and again at each change. */
  watch(listener: (switches: PairingSwitches) => void): void {
    this.listeners.push(listener);
    listener(this.state);
  }

  /** Puts in place what a person chose before; a file that does not follow the rules is an error. */
  async restore(): Promise<void> {
    if (this.folder === null) return;
    const saved = await this.folder.read(PAIRING_SETTINGS_FILE);
    if (saved === null) return;
    const switches = parseSwitches(saved);
    if (switches === null) throw new Error(`${this.folder.file(PAIRING_SETTINGS_FILE)} does not hold the pairing switches`);
    this.apply({ ...this.switches, ...switches });
  }

  async change(switches: Partial<PairingSwitches>): Promise<void> {
    const next = { ...this.switches, ...switches };
    await this.folder?.write(PAIRING_SETTINGS_FILE, next);
    this.apply(next);
  }

  private apply(next: PairingSwitches): void {
    this.switches = next;
    if (!next.pairing) this.codes.clear();
    for (const listener of this.listeners) listener(this.state);
  }

  fingerprint(): Promise<string | null> {
    return certificateFingerprint(this.certFile);
  }

  async settings(): Promise<PairingSettings> {
    return {
      ...this.state,
      kept: this.folder !== null,
      cert_fingerprint: await this.fingerprint(),
      discovery_port: this.discoveryPort,
      public_port: this.publicPort,
    };
  }

  private prune(nowMs: number): void {
    for (const [code, entry] of this.codes) if (entry.endsAt <= nowMs) this.codes.delete(code);
  }

  /** A new code for this address; null while pairing is off. */
  async make(origin: string, nowMs: number): Promise<PairingCode | null> {
    const certFingerprint = await this.fingerprint();
    if (!this.switches.pairing) return null;
    this.prune(nowMs);
    while (this.codes.size >= PAIRING_CODES_MAX) this.codes.delete(this.codes.keys().next().value as string);
    const code = randomBytes(24).toString("base64url");
    const expiresAtMs = nowMs + PAIRING_CODE_TTL_MS;
    this.codes.set(code, { origin, certFingerprint, endsAt: expiresAtMs });
    return { code, expiresAtMs, origin, certFingerprint };
  }

  /** The facts a code opens, once. */
  take(code: string, nowMs: number): { origin: string; certFingerprint: string | null } | null {
    this.prune(nowMs);
    const entry = CODE.test(code) ? this.codes.get(code) : undefined;
    if (entry === undefined || !this.switches.pairing) return null;
    this.codes.delete(code);
    return { origin: entry.origin, certFingerprint: entry.certFingerprint };
  }

  /** The switches go in the backup of the API with the other settings. */
  backup() {
    return {
      key: "pairing",
      read: (): unknown => this.state,
      parse: (value: unknown): unknown => parseSwitches(value),
      write: (parsed: unknown): Promise<void> => this.change(parsed as Partial<PairingSwitches>),
    };
  }
}
