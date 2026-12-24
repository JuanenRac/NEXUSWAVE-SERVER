// NEXUSWAVE-SERVER - the message envelope of NEXUSWAVE-CORE.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

export const SCHEMA_VERSION = "0.0.1";
export const CHANNELS = [
  "state.heartbeat", "audio.source.status", "audio.processing.status", "audio.mpx.status", "rds.metadata.update",
  "node.config.apply", "node.config.result", "node.alarm.event", "node.capabilities.report", "node.health.report",
  "node.command", "node.command.result", "transmitter.status",
] as const;

export interface Envelope {
  schema_version: string;
  msg_type: (typeof CHANNELS)[number];
  msg_id: string;
  timestamp_ms: number;
  source: string;
  payload: Record<string, unknown>;
  destination?: string;
  correlation_id?: string;
  expires_ms?: number;
  result?: (typeof RESULTS)[number];
}

export const RESULTS = ["ack", "nack", "done", "failed"] as const;
const KEYS = new Set(["schema_version", "msg_type", "msg_id", "timestamp_ms", "source", "payload", "destination", "correlation_id", "expires_ms", "result"]);

const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The largest message the server takes, over HTTP or over MQTT. */
export const MESSAGE_MAX_BYTES = 64 * 1024;

/** The message carried by a payload of bytes (MQTT), or null when it is too large, not JSON or not of the contract. */
export function readEnvelope(data: Uint8Array): Envelope | null {
  if (data.length > MESSAGE_MAX_BYTES) return null;
  try {
    return parseEnvelope(JSON.parse(Buffer.from(data).toString("utf8")));
  } catch {
    return null;
  }
}

/** Returns the message when it follows the contract, or null. */
export function parseEnvelope(value: unknown): Envelope | null {
  if (!isObject(value)) return null;
  const { schema_version, msg_type, msg_id, timestamp_ms, source, payload } = value;
  if (schema_version !== SCHEMA_VERSION || typeof msg_id !== "string" || !isObject(payload)) return null;
  if (typeof msg_type !== "string" || !(CHANNELS as readonly string[]).includes(msg_type)) return null;
  if (typeof timestamp_ms !== "number" || !Number.isInteger(timestamp_ms) || timestamp_ms < 0) return null;
  if (typeof source !== "string" || !NODE_ID.test(source)) return null;
  // The schema of the contract allows no other key and types the four optional ones.
  if (Object.keys(value).some((key) => !KEYS.has(key))) return null;
  if (value.destination !== undefined && (typeof value.destination !== "string" || !NODE_ID.test(value.destination))) return null;
  if (value.correlation_id !== undefined && typeof value.correlation_id !== "string") return null;
  if (value.expires_ms !== undefined && (typeof value.expires_ms !== "number" || !Number.isInteger(value.expires_ms) || value.expires_ms < 0)) return null;
  if (value.result !== undefined && (typeof value.result !== "string" || !(RESULTS as readonly string[]).includes(value.result))) return null;
  return value as unknown as Envelope;
}
