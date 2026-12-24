// NEXUSWAVE-SERVER - orders to nodes over MQTT, with the answer of the node and time limits.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { randomUUID } from "node:crypto";
import { SCHEMA_VERSION, type Envelope } from "../contracts";

/** The orders of the route of orders. Those of RF_ON switch a transmitter on and are sent only with an explicit confirmation. */
export const COMMAND_NAMES = ["identify", "restart", "transmitter.start", "transmitter.stop"] as const;
/** The order of the RDS settings has its own route, which checks the text before it is sent. */
export const RDS_APPLY = "rds.apply";
/** The order of the power setpoint, with its own route and the power timetable. It never switches a transmitter on. */
export const POWER_SET = "transmitter.power.set";
export type CommandName = (typeof COMMAND_NAMES)[number] | typeof RDS_APPLY | typeof POWER_SET;
export const RF_ON: readonly CommandName[] = ["transmitter.start"];
/** Orders that restart equipment: an operator may not give them. */
export const TECHNICIAN_ONLY: readonly CommandName[] = ["restart"];

export const SERVER_SOURCE = "nexuswave-server";
export const DEFAULT_TIMEOUT_MS = 30_000;
export const MIN_TIMEOUT_MS = 1000;
export const MAX_TIMEOUT_MS = 600_000;
export const MAX_WAITING = 64;
export const MAX_KEPT = 200;

export type CommandStatus = "sent" | "acknowledged" | "done" | "rejected" | "failed" | "timed_out";

export interface CommandState {
  request_id: string;
  node_id: string;
  name: CommandName;
  status: CommandStatus;
  sent_ms: number;
  updated_ms: number;
  expires_ms: number;
  actor: string;
  reason?: string;
}

/** Publishes one message; false when there is no broker to take it. */
export type Publisher = (topic: string, payload: string) => boolean;

export const commandTopic = (nodeId: string): string => `nexuswave/${nodeId}/node/command`;

const waiting = (status: CommandStatus): boolean => status === "sent" || status === "acknowledged";

/** Nothing here opens a connection or starts a timer: time limits are applied from the moment given to each call. */
export class CommandCenter {
  private readonly commands = new Map<string, CommandState>();

  constructor(private readonly publish: Publisher, private readonly ackTimeoutMs = 5000, private readonly id: () => string = randomUUID) {}

  /** Marks the orders whose time ran out: no ACK or NACK in time, or acknowledged and never finished. */
  private sweep(nowMs: number): void {
    for (const command of this.commands.values()) {
      const late =
        (command.status === "sent" && nowMs - command.sent_ms >= this.ackTimeoutMs) || (waiting(command.status) && nowMs >= command.expires_ms);
      if (!late) continue;
      command.reason = command.status === "sent" ? "no_answer" : "not_finished";
      command.status = "timed_out";
      command.updated_ms = nowMs;
    }
  }

  send(nodeId: string, name: CommandName, args: Record<string, unknown> | undefined, timeoutMs: number, actor: string, nowMs: number):
    CommandState | "no_broker" | "busy" {
    this.sweep(nowMs);
    if ([...this.commands.values()].filter((command) => waiting(command.status)).length >= MAX_WAITING) return "busy";
    const request_id = this.id();
    const expires_ms = nowMs + timeoutMs;
    const message: Envelope = {
      schema_version: SCHEMA_VERSION,
      msg_type: "node.command",
      msg_id: request_id,
      timestamp_ms: nowMs,
      source: SERVER_SOURCE,
      destination: nodeId,
      expires_ms,
      payload: { request_id, name, expires_ms, ...(args === undefined ? {} : { arguments: args }) },
    };
    if (!this.publish(commandTopic(nodeId), JSON.stringify(message))) return "no_broker";
    const command: CommandState = { request_id, node_id: nodeId, name, status: "sent", sent_ms: nowMs, updated_ms: nowMs, expires_ms, actor };
    this.commands.set(request_id, command);
    for (const [key, old] of this.commands) {
      if (this.commands.size <= MAX_KEPT) break;
      if (!waiting(old.status)) this.commands.delete(key);
    }
    return { ...command };
  }

  /** Takes a node.command.result of the node the order was for; true when it changed the order. */
  reply(message: Envelope, nowMs: number): boolean {
    if (message.msg_type !== "node.command.result" || message.result === undefined || message.correlation_id === undefined) return false;
    this.sweep(nowMs);
    const command = this.commands.get(message.correlation_id);
    if (command === undefined || command.node_id !== message.source || !waiting(command.status)) return false;
    // Once acknowledged, only the end of the work is news.
    if (command.status === "acknowledged" && (message.result === "ack" || message.result === "nack")) return false;
    command.status = { ack: "acknowledged", nack: "rejected", done: "done", failed: "failed" }[message.result] as CommandStatus;
    command.updated_ms = nowMs;
    const reason = message.payload.reason;
    if (typeof reason === "string") command.reason = reason.slice(0, 256);
    return true;
  }

  /** Newest first. */
  list(nowMs: number): CommandState[] {
    this.sweep(nowMs);
    return [...this.commands.values()].reverse().map((command) => ({ ...command }));
  }
}
