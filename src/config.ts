// NEXUSWAVE-SERVER - settings from the environment.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

export interface Config {
  host: string;
  port: number;
  ingestToken: string | null;
  mqttUrl: string | null;
  simulateChain: boolean;
  chainStaleMs: number;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/** Plain decimal digits only: Number() alone turns a blank into 0 and reads hex and exponent forms (" " is port 0, "0x50" is 80). */
const wholeNumber = (text: string): number => (/^[0-9]{1,15}$/.test(text) ? Number(text) : Number.NaN);

export function loadConfig(env: Record<string, string | undefined>): Config {
  const host = env.NEXUSWAVE_HOST || "127.0.0.1";
  const port = wholeNumber(env.NEXUSWAVE_PORT || "18090");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("NEXUSWAVE_PORT is not a port");
  const ingestToken = env.NEXUSWAVE_INGEST_TOKEN || null;
  if (ingestToken !== null && ingestToken.length < 24) throw new Error("NEXUSWAVE_INGEST_TOKEN needs 24 characters or more");
  // Reading has no login yet, so the server only listens beyond this machine when that is asked for on purpose.
  if (!LOOPBACK.has(host) && env.NEXUSWAVE_ALLOW_OPEN_READ !== "1") {
    throw new Error("NEXUSWAVE_HOST is not loopback: set NEXUSWAVE_ALLOW_OPEN_READ=1 to accept that reading has no login yet");
  }
  const chainStaleMs = wholeNumber(env.NEXUSWAVE_CHAIN_STALE_MS || "10000");
  if (!Number.isInteger(chainStaleMs) || chainStaleMs < 1000 || chainStaleMs > 3_600_000) {
    throw new Error("NEXUSWAVE_CHAIN_STALE_MS is a whole number of milliseconds from 1000 to 3600000");
  }
  return {
    host,
    port,
    ingestToken,
    mqttUrl: env.NEXUSWAVE_MQTT_URL || null,
    simulateChain: env.NEXUSWAVE_SIMULATE_CHAIN === "1",
    chainStaleMs,
  };
}
