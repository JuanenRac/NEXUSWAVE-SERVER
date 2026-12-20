// NEXUSWAVE-SERVER - the message envelope of NEXUSWAVE-CORE.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

export const SCHEMA_VERSION = "0.0.1";
export const CHANNELS = [
  "state.heartbeat", "audio.source.status", "audio.processing.status", "audio.mpx.status", "rds.metadata.update",
  "node.config.apply", "node.config.result", "node.alarm.event", "node.capabilities.report", "node.health.report",
  "node.command", "node.command.result",
] as const;

export interface Envelope {
  schema_version: string;
  msg_type: (typeof CHANNELS)[number];
  msg_id: string;
  timestamp_ms: number;
  source: string;
  payload: Record<string, unknown>;
}

const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Returns the message when it follows the contract, or null. */
export function parseEnvelope(value: unknown): Envelope | null {
  if (!isObject(value)) return null;
  const { schema_version, msg_type, msg_id, timestamp_ms, source, payload } = value;
  if (schema_version !== SCHEMA_VERSION || typeof msg_id !== "string" || !isObject(payload)) return null;
  if (typeof msg_type !== "string" || !(CHANNELS as readonly string[]).includes(msg_type)) return null;
  if (typeof timestamp_ms !== "number" || !Number.isInteger(timestamp_ms) || timestamp_ms < 0) return null;
  if (typeof source !== "string" || !NODE_ID.test(source)) return null;
  return value as unknown as Envelope;
}
