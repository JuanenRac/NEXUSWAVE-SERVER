// NEXUSWAVE-SERVER - the emission log: which source and profile were selected, since when, until when and why. It records the
// selection of the audio automation and nothing else: it sends no order and never switches RF on.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Automation, Reason, Selection } from "../automation/engine";
import type { DataDir } from "../storage";

export const EMISSION_FILE = "emission.json";
export const MAX_ENTRIES = 5000;
/** With a period going on, the file is written this often, so that a power cut loses little of its end. */
export const HEARTBEAT_MS = 300_000;

export interface EmissionEntry {
  sequence: number;
  start_ms: number;
  end_ms?: number;
  source: string;
  source_name: string;
  profile: string;
  profile_name: string;
  reason: Reason;
  by?: string;
  /** The server stopped during the period: `end_ms` is the last time it was written. */
  interrupted: boolean;
  simulated: boolean;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function isEntry(value: unknown): value is EmissionEntry {
  return (
    isObject(value) && Number.isInteger(value.sequence) && Number.isInteger(value.start_ms) &&
    (value.end_ms === undefined || Number.isInteger(value.end_ms)) && typeof value.interrupted === "boolean" &&
    typeof value.simulated === "boolean" &&
    [value.source, value.source_name, value.profile, value.profile_name, value.reason].every((text) => typeof text === "string")
  );
}

export class EmissionLog {
  private entries: EmissionEntry[] = [];
  private open: EmissionEntry | null = null;
  private sequence = 0;
  private version = 0;
  private written = 0;
  private writtenMs = 0;

  constructor(private readonly folder: DataDir | null = null) {}

  /** A period that was going on when the file was last written ends then, marked as interrupted. */
  async load(): Promise<void> {
    if (this.folder === null) return;
    const saved = await this.folder.read(EMISSION_FILE);
    if (saved === null) return;
    const { saved_ms, entries } = saved as { saved_ms?: unknown; entries?: unknown };
    if (!Number.isInteger(saved_ms) || !Array.isArray(entries) || !entries.every(isEntry)) {
      throw new Error(`${this.folder.file(EMISSION_FILE)} is not an emission log`);
    }
    this.entries = entries.slice(-MAX_ENTRIES).map((entry) => (entry.end_ms === undefined
      ? { ...entry, end_ms: Math.max(entry.start_ms, saved_ms as number), interrupted: true }
      : entry));
    this.sequence = this.entries.at(-1)?.sequence ?? 0;
    this.version += 1;
  }

  /** Writes down what the automation selects from now on. */
  follow(automation: Automation): void {
    automation.onSelection = (selection, nowMs, by) => {
      const { sources, profiles } = automation.current();
      const named = (list: { id: string; name: string }[], id: string): string => list.find((item) => item.id === id)?.name || id;
      this.record(selection, { source: named(sources, selection.source), profile: named(profiles, selection.profile) }, automation.simulated, nowMs, by);
    };
    automation.state();
  }

  /** A new period when the source, the profile or the reason is another; otherwise the one going on goes on. */
  record(selection: Selection, names: { source: string; profile: string }, simulated: boolean, nowMs: number, by?: string): void {
    const current = this.open;
    if (current !== null && current.source === selection.source && current.profile === selection.profile && current.reason === selection.reason) return;
    if (current !== null) current.end_ms = Math.max(current.start_ms, nowMs);
    this.sequence += 1;
    this.open = {
      sequence: this.sequence, start_ms: nowMs, source: selection.source, source_name: names.source, profile: selection.profile,
      profile_name: names.profile, reason: selection.reason, ...(by === undefined ? {} : { by }), interrupted: false, simulated,
    };
    this.entries.push(this.open);
    if (this.entries.length > MAX_ENTRIES) this.entries.shift();
    this.version += 1;
  }

  /** The periods that touch a range of time, newest first. */
  query(fromMs: number, toMs: number, limit: number): EmissionEntry[] {
    const found: EmissionEntry[] = [];
    for (let i = this.entries.length - 1; i >= 0 && found.length < limit; i -= 1) {
      const entry = this.entries[i];
      if (entry.start_ms <= toMs && (entry.end_ms ?? Number.MAX_SAFE_INTEGER) >= fromMs) found.push({ ...entry });
    }
    return found;
  }

  /** Writes what changed; with a period going on also every few minutes, and at the end with `closing`. */
  async save(nowMs: number, closing = false): Promise<void> {
    if (this.folder === null) return;
    const beat = this.open !== null && (closing || nowMs - this.writtenMs >= HEARTBEAT_MS);
    if (this.version === this.written && !beat) return;
    const version = this.version;
    await this.folder.write(EMISSION_FILE, { saved_ms: nowMs, entries: this.entries });
    this.written = version;
    this.writtenMs = nowMs;
  }
}
