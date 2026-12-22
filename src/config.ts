// NEXUSWAVE-SERVER - settings from the environment.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

export interface Config {
  host: string;
  port: number;
  ingestToken: string | null;
  mqttUrl: string | null;
  simulateChain: boolean;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

export function loadConfig(env: Record<string, string | undefined>): Config {
  const host = env.NEXUSWAVE_HOST || "127.0.0.1";
  const port = Number(env.NEXUSWAVE_PORT || "18090");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("NEXUSWAVE_PORT is not a port");
  const ingestToken = env.NEXUSWAVE_INGEST_TOKEN || null;
  if (ingestToken !== null && ingestToken.length < 24) throw new Error("NEXUSWAVE_INGEST_TOKEN needs 24 characters or more");
  // Reading has no login yet, so the server only listens beyond this machine when that is asked for on purpose.
  if (!LOOPBACK.has(host) && env.NEXUSWAVE_ALLOW_OPEN_READ !== "1") {
    throw new Error("NEXUSWAVE_HOST is not loopback: set NEXUSWAVE_ALLOW_OPEN_READ=1 to accept that reading has no login yet");
  }
  return { host, port, ingestToken, mqttUrl: env.NEXUSWAVE_MQTT_URL || null, simulateChain: env.NEXUSWAVE_SIMULATE_CHAIN === "1" };
}
