// NEXUSWAVE-SERVER - how long the history is kept, chosen while the server runs, and the most the disk and the memory allow.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { statfs } from "node:fs/promises";
import { dirname } from "node:path";
import type { DataDir } from "../storage";
import type { History } from "./store";

export const HISTORY_SETTINGS_FILE = "history-settings.json";
/** A month: nothing longer is offered, however large the disk. */
export const MAX_RETENTION_HOURS = 720;
/** The size of one stored line, a little over what the longest ones take. */
const BYTES_PER_POINT = 100;
/** The file may grow to twice its live points before it is rewritten, and the rewrite makes a copy beside it. */
const COPIES = 3;
/** The share of the free space the history may take. */
const DISK_SHARE = 0.5;
/** Series counted on a server that has few yet: nodes that connect later need room too. */
const MIN_SERIES = 16;

export type Limit = "ceiling" | "disk" | "memory";

export interface HistorySettings {
  retention_hours: number;
  default_hours: number;
  max_hours: number;
  limited_by: Limit;
  step_s: number;
  used_bytes: number;
  bytes_per_hour: number;
  disk_free_bytes: number | null;
  kept: boolean;
}

/** Free bytes of the disk of a folder, or null when the system does not say. */
export async function freeBytes(folder: string): Promise<number | null> {
  try {
    const found = await statfs(folder);
    return found.bavail * found.bsize;
  } catch {
    return null;
  }
}

export class HistoryControl {
  constructor(
    private readonly history: History,
    private readonly folder: DataDir | null = null,
    private readonly defaultHours: number = history.retentionHours,
    private readonly disk: (folder: string) => Promise<number | null> = freeBytes,
  ) {}

  /** Puts in place the hours a person chose before; a file that does not follow the rules is an error. */
  async restore(): Promise<void> {
    if (this.folder === null) return;
    const saved = await this.folder.read(HISTORY_SETTINGS_FILE);
    if (saved === null) return;
    const hours = (saved as { retention_hours?: unknown }).retention_hours;
    if (!Number.isInteger(hours) || (hours as number) < 0 || (hours as number) > MAX_RETENTION_HOURS) {
      throw new Error(`${this.folder.file(HISTORY_SETTINGS_FILE)} does not hold hours from 0 to ${MAX_RETENTION_HOURS}`);
    }
    this.history.retentionHours = hours as number;
  }

  async read(): Promise<HistorySettings> {
    const { history } = this;
    const pointsPerHour = (Math.max(history.seriesCount, MIN_SERIES) * 3600) / history.stepS;
    const used = await history.size();
    const free = this.folder === null ? null : await this.disk(dirname(this.folder.file(HISTORY_SETTINGS_FILE)));
    const limits: [Limit, number][] = [["ceiling", MAX_RETENTION_HOURS], ["memory", history.maxPoints / pointsPerHour]];
    if (free !== null) limits.push(["disk", ((free + used) * DISK_SHARE) / (pointsPerHour * BYTES_PER_POINT * COPIES)]);
    const [limited_by, most] = limits.reduce((lowest, item) => (item[1] < lowest[1] ? item : lowest));
    return {
      retention_hours: history.retentionHours,
      default_hours: this.defaultHours,
      max_hours: Math.floor(most),
      limited_by,
      step_s: history.stepS,
      used_bytes: used,
      bytes_per_hour: Math.round(pointsPerHour * BYTES_PER_POINT),
      disk_free_bytes: free,
      kept: this.folder !== null,
    };
  }

  /** Changes the hours; false when they are more than can be kept. Less time drops the older readings, also from the disk. */
  async change(hours: number, nowMs: number): Promise<boolean> {
    const { max_hours, retention_hours } = await this.read();
    // What is already chosen stays accepted, even if the disk has filled since.
    if (hours > max_hours && hours > retention_hours) return false;
    await this.folder?.write(HISTORY_SETTINGS_FILE, { retention_hours: hours });
    await this.history.setRetention(hours, nowMs);
    return true;
  }
}
