// NEXUSWAVE-SERVER - status of the audio chain (simulator).
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

export interface ChannelLevel {
  peak_dbfs: number;
  rms_dbfs: number;
}

/** Readings for level meters. A part the node does not have is left out. */
export interface ChainMeters {
  window_ms: number;
  input?: { left: ChannelLevel; right: ChannelLevel; silence: boolean; clipped_samples: number };
  mpx?: { deviation_khz?: number; pilot_percent?: number; rds_percent?: number; clipped_samples?: number };
}

export interface ChainNode {
  node_id: string;
  level_dbfs: number;
  clock_drift_ppm: number;
  rtp: { received: number; lost: number; reordered: number };
  peak_limiter: { enabled: boolean; active: boolean };
  rds: { pi: string; ps: string };
  updated_ms: number;
  /** True when the values were computed by a program and not measured. Absent: not stated. */
  simulated?: boolean;
  meters?: ChainMeters;
}

/** The node with the fields of the contract before the meters: what a client that did not ask for them receives. */
export const withoutMeters = ({ simulated: _simulated, meters: _meters, ...node }: ChainNode): ChainNode => node;

export interface ChainStatus {
  simulated: boolean;
  nodes: ChainNode[];
}

/** Gives the status of the chain at a moment; the moment is a parameter so that tests are deterministic. */
export type ChainSource = (nowMs: number) => ChainStatus;

/** Used when nothing feeds the chain: the server does not invent nodes. */
export const noChain: ChainSource = () => ({ simulated: false, nodes: [] });

const PACKET_MS = 20;
const round = (value: number, decimals: number): number => Number(value.toFixed(decimals));
const SIM_WINDOW_MS = 500;
const channel = (rms: number, crest: number): ChannelLevel => ({ peak_dbfs: round(Math.min(0, rms + crest), 1), rms_dbfs: round(rms, 1) });

/** Made up programme levels for the meters of the simulation, around the alignment level of -18 dBFS; a pure function of time. */
const simulatedInput = (seconds: number): NonNullable<ChainMeters["input"]> => ({
  left: channel(-19 + 3 * Math.sin(seconds * 2.1) + 1.5 * Math.sin(seconds * 5.3), 9 + 2 * Math.sin(seconds * 3.7)),
  right: channel(-19.5 + 3 * Math.sin(seconds * 2.4 + 1) + 1.5 * Math.sin(seconds * 4.7), 9 + 2 * Math.sin(seconds * 3.1)),
  silence: false,
  clipped_samples: 0,
});

/**
 * Two simulated nodes of the chain: an audio processor with the peak limiter off (the default) and an IP to MPX node
 * with the limiter on that acts on the loud passages. Values are a pure function of time. Nothing here was measured.
 * The RTP counters count from startMs, the moment the simulated stream began, not from the epoch of the clock.
 */
export const simulatedChainFrom = (startMs: number): ChainSource => (nowMs) => {
  const seconds = nowMs / 1000;
  const packets = Math.max(0, Math.floor((nowMs - startMs) / PACKET_MS));
  const loud = Math.sin(seconds / 9) > 0.6;
  const processor: ChainNode = {
    node_id: "audio-dsp-sim",
    level_dbfs: round(-18 + 3 * Math.sin(seconds / 7), 1),
    clock_drift_ppm: round(4 * Math.sin(seconds / 60), 2),
    rtp: { received: packets, lost: Math.floor(packets / 5000), reordered: Math.floor(packets / 20000) },
    peak_limiter: { enabled: false, active: false },
    rds: { pi: "C201", ps: "NEXUS" },
    updated_ms: nowMs,
    simulated: true,
    meters: { window_ms: SIM_WINDOW_MS, input: simulatedInput(seconds) },
  };
  const mpx: ChainNode = {
    node_id: "ip-mpx-sim",
    level_dbfs: round(loud ? -1.5 : -9 + 2 * Math.sin(seconds / 5), 1),
    clock_drift_ppm: round(12 * Math.sin(seconds / 45 + 1), 2),
    rtp: { received: packets, lost: Math.floor(packets / 2500), reordered: Math.floor(packets / 10000) },
    peak_limiter: { enabled: true, active: loud },
    rds: { pi: "C201", ps: "" },
    updated_ms: nowMs,
    simulated: true,
    meters: {
      window_ms: SIM_WINDOW_MS,
      input: simulatedInput(seconds + 3),
      mpx: {
        deviation_khz: round(loud ? 72 : 48 + 14 * Math.sin(seconds * 1.7), 1),
        pilot_percent: round(9 + 0.05 * Math.sin(seconds), 2),
        rds_percent: round(2.6 + 0.05 * Math.sin(seconds / 2), 2),
        clipped_samples: 0,
      },
    },
  };
  return { simulated: true, nodes: [processor, mpx] };
};

/** The simulation with its stream begun at moment 0, for the tests and the checks of the contract. */
export const simulatedChain: ChainSource = simulatedChainFrom(0);

/** Topic filter of the status that each node publishes (QoS 1, retained), as in the AsyncAPI file of the contract. */
export const CHAIN_TOPIC_FILTER = "nexuswave/+/chain";
export const CHAIN_QOS = 1;
/** A node whose status is older than this is dropped from the answer (the default of the contract is 10 s). */
export const CHAIN_STALE_MS = 10_000;
/** How far ahead of the server the clock of a node may be before its status is refused. */
export const CHAIN_MAX_SKEW_MS = 5000;

const CHAIN_TOPIC = /^nexuswave\/([a-z0-9][a-z0-9-]{0,62})\/chain$/;
const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_PAYLOAD_BYTES = 4096;
const MAX_NODES = 256;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, keys: string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every((key) => key in value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const hasKeys = (value: Record<string, unknown>, required: string[], optional: string[]): boolean =>
  required.every((key) => key in value) && Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
const isDbfs = (value: unknown): value is number => typeof value === "number" && value >= -120 && value <= 0;
const isChannel = (value: unknown): value is Record<string, unknown> =>
  isObject(value) && hasOnly(value, ["peak_dbfs", "rms_dbfs"]) && isDbfs(value.peak_dbfs) && isDbfs(value.rms_dbfs);

/** The meters when the value follows ChainMeters of the contract, or null. */
function parseMeters(value: unknown): ChainMeters | null {
  if (!isObject(value) || !hasKeys(value, ["window_ms"], ["input", "mpx"])) return null;
  const { window_ms, input, mpx } = value;
  if (!isCount(window_ms) || window_ms < 1 || window_ms > 60_000) return null;
  if (input !== undefined) {
    if (!isObject(input) || !hasOnly(input, ["left", "right", "silence", "clipped_samples"])) return null;
    if (!isChannel(input.left) || !isChannel(input.right) || typeof input.silence !== "boolean" || !isCount(input.clipped_samples)) return null;
  }
  if (mpx !== undefined) {
    if (!isObject(mpx) || !hasKeys(mpx, [], ["deviation_khz", "pilot_percent", "rds_percent", "clipped_samples"])) return null;
    for (const [key, item] of Object.entries(mpx)) {
      if (key === "clipped_samples" ? !isCount(item) : typeof item !== "number" || !Number.isFinite(item) || item < 0) return null;
    }
  }
  return value as unknown as ChainMeters;
}

/** The node when the value follows ChainNode of the contract (closed objects, ranges, patterns), or null. */
export function parseChainNode(value: unknown): ChainNode | null {
  const required = ["node_id", "level_dbfs", "clock_drift_ppm", "rtp", "peak_limiter", "rds", "updated_ms"];
  if (!isObject(value) || !hasKeys(value, required, ["simulated", "meters"])) return null;
  const { node_id, level_dbfs, clock_drift_ppm, rtp, peak_limiter, rds, updated_ms, simulated, meters } = value;
  if (simulated !== undefined && typeof simulated !== "boolean") return null;
  const readings = meters === undefined ? undefined : parseMeters(meters);
  if (readings === null) return null;
  if (typeof node_id !== "string" || !NODE_ID.test(node_id)) return null;
  if (typeof level_dbfs !== "number" || !Number.isFinite(level_dbfs) || level_dbfs > 0) return null;
  if (typeof clock_drift_ppm !== "number" || !Number.isFinite(clock_drift_ppm)) return null;
  if (!isObject(rtp) || !hasOnly(rtp, ["received", "lost", "reordered"])) return null;
  if (!isCount(rtp.received) || !isCount(rtp.lost) || !isCount(rtp.reordered)) return null;
  if (!isObject(peak_limiter) || !hasOnly(peak_limiter, ["enabled", "active"])) return null;
  if (typeof peak_limiter.enabled !== "boolean" || typeof peak_limiter.active !== "boolean") return null;
  if (peak_limiter.active && !peak_limiter.enabled) return null;
  if (!isObject(rds) || !hasOnly(rds, ["pi", "ps"])) return null;
  if (typeof rds.pi !== "string" || !/^[0-9A-F]{4}$/.test(rds.pi) || typeof rds.ps !== "string" || rds.ps.length > 8) return null;
  if (!isCount(updated_ms)) return null;
  return {
    node_id,
    level_dbfs,
    clock_drift_ppm,
    rtp: { received: rtp.received, lost: rtp.lost, reordered: rtp.reordered },
    peak_limiter: { enabled: peak_limiter.enabled, active: peak_limiter.active },
    rds: { pi: rds.pi, ps: rds.ps },
    updated_ms,
    ...(simulated === undefined ? {} : { simulated }),
    ...(readings === undefined ? {} : { meters: readings }),
  };
}

/**
 * The status of the chain as the nodes publish it over MQTT: the last valid message of each node. A message is taken only when
 * its topic is nexuswave/<node>/chain, its payload follows ChainNode and its node_id is the one of the topic; an empty retained
 * payload (the way a broker clears a retained message) removes the node. A status dated later than maxSkewMs after the moment it
 * arrives is refused; one dated ahead within that margin is stored with the moment of arrival, so that it expires like any other.
 * The answer leaves out nodes older than staleMs and is marked as simulated when any of them says so. The moment is a parameter so that tests are deterministic; nothing here opens a connection.
 */
export class ChainFeed {
  /** `reportedMs` is the time the node wrote, which orders its messages; `node.updated_ms` is never later than the arrival. */
  private readonly nodes = new Map<string, { node: ChainNode; reportedMs: number }>();

  constructor(private readonly staleMs: number = CHAIN_STALE_MS, private readonly maxSkewMs: number = CHAIN_MAX_SKEW_MS) {}

  /** True when the topic is the chain topic of a node (the message is for this feed, whatever its payload). */
  accepts(topic: string): boolean {
    return CHAIN_TOPIC.test(topic);
  }

  /** Takes one message; returns true when it changed what the feed knows. */
  handle(topic: string, payload: Uint8Array, nowMs: number = Date.now()): boolean {
    const match = CHAIN_TOPIC.exec(topic);
    if (match === null) return false;
    const id = match[1];
    if (payload.length === 0) return this.nodes.delete(id);
    if (payload.length > MAX_PAYLOAD_BYTES) return false;
    let value: unknown;
    try {
      value = JSON.parse(Buffer.from(payload).toString("utf8"));
    } catch {
      return false;
    }
    const node = parseChainNode(value);
    if (node === null || node.node_id !== id) return false;
    const latest = nowMs + this.maxSkewMs;
    if (node.updated_ms > latest) return false;
    const known = this.nodes.get(id);
    // An older status that arrives late does not replace a newer one, unless the newer one is now ahead of a clock set back.
    if (known !== undefined && node.updated_ms < known.reportedMs && known.reportedMs <= latest) return false;
    if (known === undefined && this.nodes.size >= MAX_NODES) return false;
    this.nodes.set(id, { node: { ...node, updated_ms: Math.min(node.updated_ms, nowMs) }, reportedMs: node.updated_ms });
    return true;
  }

  /** The source for GET /api/v1/chain. */
  readonly source: ChainSource = (nowMs) => {
    const nodes = [...this.nodes.values()]
      // A status that is ahead again because the clock of the server was set back is left out too.
      .filter(({ node, reportedMs }) => nowMs - node.updated_ms <= this.staleMs && reportedMs - nowMs <= this.maxSkewMs)
      .map(({ node }) => node)
      .sort((a, b) => (a.node_id < b.node_id ? -1 : a.node_id > b.node_id ? 1 : 0));
    return { simulated: nodes.some((node) => node.simulated === true), nodes };
  };
}

/** What the feed needs of an MQTT client; the client of the mqtt package has it, and a test gives a double. */
export interface ChainMqttClient {
  subscribe(topic: string, options: { qos: 0 | 1 | 2 }): unknown;
  on(event: "message", listener: (topic: string, payload: Uint8Array) => void): unknown;
}

/** Subscribes to the chain topic with the QoS of the contract and feeds every message to the feed. */
export function connectChainFeed(client: ChainMqttClient, feed: ChainFeed, onChange: () => void = () => {}): void {
  client.subscribe(CHAIN_TOPIC_FILTER, { qos: CHAIN_QOS });
  client.on("message", (topic, payload) => {
    if (feed.handle(topic, payload)) onChange();
  });
}
