// NEXUSWAVE-SERVER - nodes known to the server, in memory.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Envelope } from "./contracts";

export interface NodeState {
  node_id: string;
  last_seen_ms: number;
  last_message: string;
  online: boolean;
}

export class NodeRegistry {
  private readonly nodes = new Map<string, { last_seen_ms: number; last_message: string }>();

  constructor(private readonly offlineAfterMs = 30_000, private readonly limit = 256) {}

  record(message: Envelope, nowMs: number): boolean {
    if (!this.nodes.has(message.source) && this.nodes.size >= this.limit) return false;
    this.nodes.set(message.source, { last_seen_ms: nowMs, last_message: message.msg_type });
    return true;
  }

  list(nowMs: number): NodeState[] {
    return [...this.nodes].map(([node_id, state]) => ({ node_id, ...state, online: nowMs - state.last_seen_ms <= this.offlineAfterMs }));
  }
}
