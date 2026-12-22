// NEXUSWAVE-SERVER - status of the audio chain (simulator).
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

export interface ChainNode {
  node_id: string;
  level_dbfs: number;
  clock_drift_ppm: number;
  rtp: { received: number; lost: number; reordered: number };
  peak_limiter: { enabled: boolean; active: boolean };
  rds: { pi: string; ps: string };
  updated_ms: number;
}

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

/**
 * Two simulated nodes of the chain: an audio processor with the peak limiter off (the default) and an IP to MPX node
 * with the limiter on that acts on the loud passages. Values are a pure function of time. Nothing here was measured.
 */
export const simulatedChain: ChainSource = (nowMs) => {
  const seconds = nowMs / 1000;
  const packets = Math.floor(nowMs / PACKET_MS);
  const loud = Math.sin(seconds / 9) > 0.6;
  const processor: ChainNode = {
    node_id: "audio-dsp-sim",
    level_dbfs: round(-18 + 3 * Math.sin(seconds / 7), 1),
    clock_drift_ppm: round(4 * Math.sin(seconds / 60), 2),
    rtp: { received: packets, lost: Math.floor(packets / 5000), reordered: Math.floor(packets / 20000) },
    peak_limiter: { enabled: false, active: false },
    rds: { pi: "C201", ps: "NEXUS" },
    updated_ms: nowMs,
  };
  const mpx: ChainNode = {
    node_id: "ip-mpx-sim",
    level_dbfs: round(loud ? -1.5 : -9 + 2 * Math.sin(seconds / 5), 1),
    clock_drift_ppm: round(12 * Math.sin(seconds / 45 + 1), 2),
    rtp: { received: packets, lost: Math.floor(packets / 2500), reordered: Math.floor(packets / 10000) },
    peak_limiter: { enabled: true, active: loud },
    rds: { pi: "C201", ps: "" },
    updated_ms: nowMs,
  };
  return { simulated: true, nodes: [processor, mpx] };
};
