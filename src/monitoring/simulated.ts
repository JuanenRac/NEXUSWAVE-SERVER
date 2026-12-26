// NEXUSWAVE-SERVER - which nodes say that what they report is simulated, so that their alarms carry the mark too.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Envelope } from "../contracts";
import type { Alarm } from "./alarms";
import { markSimulated, splitSimulated } from "./texts";

const MAX_NODES = 256;
/** The capability a node built without hardware reports. */
const CAPABILITY = "simulated_readings";

export class SimulatedNodes {
  private readonly nodes = new Set<string>();

  /** Takes what a message says about its own sender; a message that says nothing about it changes nothing. */
  note(message: Envelope): void {
    const { simulated, capabilities } = message.payload;
    let said: boolean | null = typeof simulated === "boolean" ? simulated : null;
    if (message.msg_type === "node.capabilities.report" && Array.isArray(capabilities)) said = capabilities.includes(CAPABILITY);
    if (said === null) return;
    if (!said) this.nodes.delete(message.source);
    else if (this.nodes.size < MAX_NODES) this.nodes.add(message.source);
  }

  has(nodeId: string): boolean {
    return this.nodes.has(nodeId);
  }

  /** The alarm with the one simulated mark at the end of its message, when it or its node says it is simulated. */
  mark(alarm: Alarm): Alarm {
    const { text, simulated } = splitSimulated(alarm.message ?? "");
    return simulated || this.has(alarm.node_id) ? { ...alarm, message: markSimulated(text) } : alarm;
  }
}
