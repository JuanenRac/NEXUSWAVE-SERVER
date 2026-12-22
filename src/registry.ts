// NEXUSWAVE-SERVER - nodes known to the server, in memory; the entry point keeps a copy in the data folder.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Envelope } from "./contracts";

export interface NodeState {
  node_id: string;
  last_seen_ms: number;
  last_message: string;
  online: boolean;
}

export interface NodeRecord {
  node_id: string;
  last_seen_ms: number;
  last_message: string;
}

/** The records of a stored list or of a backup, or null when it is not one. */
export function parseNodes(value: unknown): NodeRecord[] | null {
  if (!Array.isArray(value)) return null;
  const nodes: NodeRecord[] = [];
  for (const item of value) {
    const { node_id, last_seen_ms, last_message } = (item ?? {}) as Record<string, unknown>;
    if (typeof node_id !== "string" || !NODE_ID.test(node_id) || typeof last_message !== "string" || last_message.length > 64) return null;
    if (typeof last_seen_ms !== "number" || !Number.isSafeInteger(last_seen_ms) || last_seen_ms < 0) return null;
    nodes.push({ node_id, last_seen_ms, last_message });
  }
  return nodes;
}

const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

export class NodeRegistry {
  private readonly nodes = new Map<string, { last_seen_ms: number; last_message: string }>();

  constructor(private readonly offlineAfterMs = 30_000, private readonly limit = 256) {}

  record(message: Envelope, nowMs: number): boolean {
    if (!this.nodes.has(message.source) && this.nodes.size >= this.limit) return false;
    this.nodes.set(message.source, { last_seen_ms: nowMs, last_message: message.msg_type });
    return true;
  }

  snapshot(): NodeRecord[] {
    return [...this.nodes].map(([node_id, state]) => ({ node_id, ...state }));
  }

  /** Puts the stored records in place of the known ones, up to the limit. */
  replace(records: NodeRecord[]): void {
    this.nodes.clear();
    for (const { node_id, last_seen_ms, last_message } of records.slice(0, this.limit)) this.nodes.set(node_id, { last_seen_ms, last_message });
  }

  list(nowMs: number): NodeState[] {
    return [...this.nodes].map(([node_id, state]) => ({ node_id, ...state, online: nowMs - state.last_seen_ms <= this.offlineAfterMs }));
  }
}
