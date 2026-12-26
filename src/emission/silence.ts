// NEXUSWAVE-SERVER - the silences the nodes report, with their start and end. It only records what a node says: its alarms of
// silence and the silence mark of the meters of its chain. What a simulated node says is marked as simulated.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { ChainNode } from "../chain";
import type { Alarm } from "../monitoring/alarms";
import { SIMULATED_MARK } from "../monitoring/texts";
import type { DataDir } from "../storage";

export const SILENCE_FILE = "silence.json";
export const MAX_SILENCES = 2000;
const HEARTBEAT_MS = 300_000;
/** The alarm codes of a silence on air. A silent primary source with its backup playing is not one. */
const SILENCE_CODE = /^(sim_)?(level_silence|silence|both_silent)$/;

export interface Silence {
  sequence: number;
  node_id: string;
  start_ms: number;
  end_ms?: number;
  /** The server stopped, the log was switched off or the node went quiet: `end_ms` is the last time it was known. */
  interrupted: boolean;
  simulated: boolean;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function isSilence(value: unknown): value is Silence {
  return (
    isObject(value) && Number.isInteger(value.sequence) && typeof value.node_id === "string" && Number.isInteger(value.start_ms) &&
    (value.end_ms === undefined || Number.isInteger(value.end_ms)) && typeof value.interrupted === "boolean" && typeof value.simulated === "boolean"
  );
}

export class SilenceLog {
  /** On unless somebody switched it off. */
  enabled = true;
  private entries: Silence[] = [];
  /** By node: the period going on and what says that it is silent. */
  private readonly open = new Map<string, { entry: Silence; sources: Set<string> }>();
  private sequence = 0;
  private version = 0;
  private written = 0;
  private writtenMs = 0;

  constructor(private readonly folder: DataDir | null = null) {}

  async load(): Promise<void> {
    if (this.folder === null) return;
    const saved = await this.folder.read(SILENCE_FILE);
    if (saved === null) return;
    const { saved_ms, enabled, entries } = saved as { saved_ms?: unknown; enabled?: unknown; entries?: unknown };
    if (!Number.isInteger(saved_ms) || typeof enabled !== "boolean" || !Array.isArray(entries) || !entries.every(isSilence)) {
      throw new Error(`${this.folder.file(SILENCE_FILE)} is not a silence log`);
    }
    this.enabled = enabled;
    this.entries = entries.slice(-MAX_SILENCES).map((entry) => (entry.end_ms === undefined
      ? { ...entry, end_ms: Math.max(entry.start_ms, saved_ms as number), interrupted: true }
      : entry));
    this.sequence = this.entries.at(-1)?.sequence ?? 0;
  }

  async setEnabled(enabled: boolean, nowMs: number): Promise<void> {
    if (!enabled) for (const nodeId of [...this.open.keys()]) this.end(nodeId, nowMs, true);
    this.enabled = enabled;
    this.version += 1;
    await this.save(nowMs);
  }

  alarm(alarm: Alarm, nowMs: number): void {
    if (!SILENCE_CODE.test(alarm.code)) return;
    this.say(alarm.node_id, `alarm:${alarm.code}`, alarm.active, alarm.code.startsWith("sim_") || (alarm.message?.endsWith(SIMULATED_MARK) ?? false), nowMs);
  }

  /** The nodes of the chain as they are now. */
  chain(nodes: ChainNode[], nowMs: number): void {
    const heard = new Set<string>();
    for (const node of nodes) {
      const input = node.meters?.input;
      if (input === undefined) continue;
      heard.add(node.node_id);
      this.say(node.node_id, "chain", input.silence, node.simulated === true, nowMs);
    }
    // A node that stops reporting does not end its silence by itself: it is not known any more.
    for (const [nodeId, period] of [...this.open]) {
      if (!period.sources.has("chain") || heard.has(nodeId)) continue;
      period.sources.delete("chain");
      if (period.sources.size === 0) this.end(nodeId, nowMs, true);
    }
  }

  private say(nodeId: string, source: string, silent: boolean, simulated: boolean, nowMs: number): void {
    const period = this.open.get(nodeId);
    if (!silent) {
      if (period?.sources.delete(source) && period.sources.size === 0) this.end(nodeId, nowMs, false);
      return;
    }
    if (!this.enabled) return;
    if (period !== undefined) {
      period.sources.add(source);
      if (simulated && !period.entry.simulated) {
        period.entry.simulated = true;
        this.version += 1;
      }
      return;
    }
    this.sequence += 1;
    const entry: Silence = { sequence: this.sequence, node_id: nodeId, start_ms: nowMs, interrupted: false, simulated };
    this.open.set(nodeId, { entry, sources: new Set([source]) });
    this.entries.push(entry);
    if (this.entries.length > MAX_SILENCES) this.entries.shift();
    this.version += 1;
  }

  private end(nodeId: string, nowMs: number, interrupted: boolean): void {
    const period = this.open.get(nodeId);
    if (period === undefined) return;
    period.entry.end_ms = Math.max(period.entry.start_ms, nowMs);
    period.entry.interrupted = interrupted;
    this.open.delete(nodeId);
    this.version += 1;
  }

  /** The silences that touch a range of time, newest first. */
  query(fromMs: number, toMs: number, limit: number): Silence[] {
    const found: Silence[] = [];
    for (let i = this.entries.length - 1; i >= 0 && found.length < limit; i -= 1) {
      const entry = this.entries[i];
      if (entry.start_ms <= toMs && (entry.end_ms ?? Number.MAX_SAFE_INTEGER) >= fromMs) found.push({ ...entry });
    }
    return found;
  }

  async save(nowMs: number, closing = false): Promise<void> {
    if (this.folder === null) return;
    const beat = this.open.size > 0 && (closing || nowMs - this.writtenMs >= HEARTBEAT_MS);
    if (this.version === this.written && !beat) return;
    const version = this.version;
    await this.folder.write(SILENCE_FILE, { saved_ms: nowMs, enabled: this.enabled, entries: this.entries });
    this.written = version;
    this.writtenMs = nowMs;
  }
}
