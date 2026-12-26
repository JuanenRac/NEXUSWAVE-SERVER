// NEXUSWAVE-SERVER - the readings of the audio that arrives over the network, and the warning of one path down.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Envelope } from "../contracts";
import type { AlarmStore } from "../monitoring/alarms";
import type { DataDir } from "../storage";

export const NETWORK_SETTINGS_FILE = "network-settings.json";
export const PATH_DOWN_CODE = "network_path_down";
/** The metrics of audio.mpx.status that are about the network (NEXUSWAVE-CORE, docs/CONTRACTS.md). */
export const NETWORK_METRICS = ["sync_error_us", "path_a_up", "path_b_up", "path_a_missed", "path_b_missed", "path_differential_ms"] as const;
export type NetworkMetric = (typeof NETWORK_METRICS)[number];
/** A node whose readings are older than this is not listed. */
export const NETWORK_STALE_MS = 30_000;
const MAX_NODES = 256;

export interface NetworkNode {
  node_id: string;
  updated_ms: number;
  simulated: boolean;
  /** One of the two paths brings nothing. */
  path_down: boolean;
  /** Only the metrics the node reported: a missing one does not apply. */
  metrics: Partial<Record<NetworkMetric, number>>;
}

export interface NetworkSettings {
  /** Raise the alarm network_path_down while a path is down. */
  path_alarm: boolean;
}

export function parseNetworkSettings(value: unknown): NetworkSettings | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { path_alarm, ...rest } = value as Record<string, unknown>;
  return typeof path_alarm === "boolean" && Object.keys(rest).length === 0 ? { path_alarm } : null;
}

const silentPaths = (metrics: NetworkNode["metrics"]): string[] => [
  ...(metrics.path_a_up === 0 ? ["A"] : []),
  ...(metrics.path_b_up === 0 ? ["B"] : []),
];

export class NetworkPaths {
  private settings: NetworkSettings = { path_alarm: true };
  private readonly nodes = new Map<string, NetworkNode>();

  constructor(
    private readonly alarms: AlarmStore,
    private readonly folder: DataDir | null = null,
  ) {}

  async restore(): Promise<void> {
    const saved = this.folder === null ? null : await this.folder.read(NETWORK_SETTINGS_FILE);
    if (saved === null) return;
    const settings = parseNetworkSettings(saved);
    if (settings === null) throw new Error(`${this.folder?.file(NETWORK_SETTINGS_FILE)} does not hold the network settings`);
    this.settings = settings;
  }

  get state(): NetworkSettings {
    return { ...this.settings };
  }

  async change(settings: NetworkSettings, nowMs: number): Promise<void> {
    await this.folder?.write(NETWORK_SETTINGS_FILE, settings);
    this.settings = { ...settings };
    if (settings.path_alarm) {
      for (const node of this.nodes.values()) this.warn(node, nowMs);
    } else {
      for (const alarm of this.alarms.list().active) {
        if (alarm.code === PATH_DOWN_CODE) this.clear(alarm.node_id, nowMs);
      }
    }
  }

  /** Looks again at what is raised for a node, after one of its own alarms arrived. */
  refresh(node_id: string, nowMs: number): void {
    const node = this.nodes.get(node_id);
    if (node !== undefined && nowMs - node.updated_ms <= NETWORK_STALE_MS) this.warn(node, nowMs);
  }

  /** Takes the audio.mpx.status of a node; anything else is left. */
  addMessage(message: Envelope, nowMs: number): void {
    const { node_id, metrics, simulated } = message.payload;
    if (message.msg_type !== "audio.mpx.status" || node_id !== message.source) return;
    if (typeof metrics !== "object" || metrics === null || Array.isArray(metrics)) return;
    const picked: NetworkNode["metrics"] = {};
    for (const name of NETWORK_METRICS) {
      const value = (metrics as Record<string, unknown>)[name];
      if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e15) picked[name] = value;
    }
    if (Object.keys(picked).length === 0) {
      // The node no longer takes its audio from the network, or has one path only: nothing is left to warn about.
      if (this.nodes.delete(message.source)) this.clear(message.source, nowMs);
      return;
    }
    if (!this.nodes.has(message.source) && this.nodes.size >= MAX_NODES) return;
    const node = { node_id: message.source, updated_ms: nowMs, simulated: simulated === true, path_down: silentPaths(picked).length > 0, metrics: picked };
    this.nodes.set(message.source, node);
    this.warn(node, nowMs);
  }

  private warn(node: NetworkNode, nowMs: number): void {
    // A node that raises the alarm of a path itself has said it: one warning for one path.
    const silent = silentPaths(node.metrics).filter((path) => !this.alarms.has(node.node_id, `audio_path_${path.toLowerCase()}_down`));
    if (silent.length === 0) return this.clear(node.node_id, nowMs);
    if (!this.settings.path_alarm) return;
    const text = `no packets on path ${silent.join(" and ")}${node.simulated ? " [simulated]" : ""}`;
    this.alarms.apply({ node_id: node.node_id, code: PATH_DOWN_CODE, severity: "warning", active: true, message: text }, nowMs);
  }

  private clear(node_id: string, nowMs: number): void {
    this.alarms.apply({ node_id, code: PATH_DOWN_CODE, severity: "warning", active: false }, nowMs);
  }

  list(nowMs: number): NetworkNode[] {
    return [...this.nodes.values()]
      .filter((node) => nowMs - node.updated_ms <= NETWORK_STALE_MS)
      .map((node) => ({ ...node, metrics: { ...node.metrics } }));
  }

  /** The switch goes in the backup of the API with the other settings. */
  backup() {
    return {
      key: "network",
      read: (): unknown => (this.settings.path_alarm ? null : this.state),
      parse: (value: unknown): unknown => parseNetworkSettings(value),
      write: (parsed: unknown): Promise<void> => this.change(parsed as NetworkSettings, Date.now()),
    };
  }
}
