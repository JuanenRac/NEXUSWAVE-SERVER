// NEXUSWAVE-SERVER - the live texts of the RDS nodes: reads the sources, composes the settings and sends what changed.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// Off for every node until somebody turns it on. It sends rds.apply only; it cannot turn a transmitter on.

import type { DataDir } from "../storage";
import { extract, readSource, SourceError, type SourceLimits } from "./fetch";
import { activeSlot, conflicts, nextChange } from "./timetable";
import { clean, clockKnown } from "./templates";
import { compose } from "./compose";
import { emptyProgramme, parseProgramme, type Composed, type Programme, type Source, type Value } from "./model";

const LIVE_FILE = "rds-live.json";
export const MAX_NODES = 32;
/** The shortest time between two orders to a node. */
export const MIN_SEND_MS = 5000;

export interface SourceStatus {
  id: string;
  age_s: number | null;
  error: string | null;
  blocked: boolean;
}

export interface LiveStatus {
  programme: Programme;
  sent_ms: number | null;
  ps: string[] | null;
  radiotext: string | null;
  sources: SourceStatus[];
  /** The RadioText of the list on air: its position, and what it has left. */
  turn: { index: number; left_s: number; left_count: number | null } | null;
  /** False while the clock of the server is not set: what needs the time is left out. */
  clock_ok: boolean;
  slot: string | null;
  next: { at_ms: number; slot: string } | null;
  conflicts: [string, string][];
}

interface Reading {
  value: Value | null;
  /** When the value arrived, and the one in use before it while the delay runs. */
  at: number;
  before: { value: Value | null; at: number } | null;
  asked: number;
  asking: boolean;
  error: string | null;
  blocked: boolean;
}

interface NodeLive {
  programme: Programme;
  readings: Map<string, Reading>;
  sent: string | null;
  sentMs: number | null;
  composed: Composed | null;
}

export interface LiveOptions {
  limits: SourceLimits;
  /** Sends the settings to a node; false when it could not be sent, to be tried again. */
  send: (nodeId: string, settings: string, nowMs: number) => boolean;
  /** Called when the topics to listen to have changed. */
  topics?: (topics: string[]) => void;
  folder?: DataDir | null;
  read?: typeof readSource;
}

const reading = (): Reading => ({ value: null, at: 0, before: null, asked: 0, asking: false, error: null, blocked: false });

export class RdsLive {
  private readonly nodes = new Map<string, NodeLive>();
  private readonly retained = new Map<string, string>();

  constructor(private readonly options: LiveOptions) {}

  async load(): Promise<void> {
    const folder = this.options.folder;
    const saved = folder ? await folder.read(LIVE_FILE) : null;
    if (saved === null) return;
    const entries = typeof saved === "object" && saved !== null ? Object.entries(saved) : [];
    for (const [nodeId, value] of entries) {
      const programme = parseProgramme(value);
      if (programme === null) throw new Error(`${folder?.file(LIVE_FILE)} is not a list of RDS programmes`);
      this.nodes.set(nodeId, this.fresh(programme));
    }
    this.listen();
  }

  private fresh(programme: Programme): NodeLive {
    return { programme, readings: new Map(programme.sources.map((source) => [source.id, reading()])), sent: null, sentMs: null, composed: null };
  }

  topics(): string[] {
    const found = new Set<string>();
    for (const node of this.nodes.values()) {
      for (const source of node.programme.sources) if (source.type === "mqtt") found.add(source.topic as string);
    }
    return [...found];
  }

  private listen(): void {
    this.options.topics?.(this.topics());
  }

  /** False when there is no room for another node. */
  async set(nodeId: string, programme: Programme, nowMs: number): Promise<boolean> {
    if (!this.nodes.has(nodeId) && this.nodes.size >= MAX_NODES) return false;
    const node = this.fresh(programme);
    this.nodes.set(nodeId, node);
    for (const source of programme.sources) {
      const last = source.type === "mqtt" ? this.retained.get(source.topic as string) : undefined;
      if (last !== undefined) this.give(node, source, last, nowMs);
    }
    this.listen();
    await this.options.folder?.write(LIVE_FILE, Object.fromEntries([...this.nodes].map(([id, entry]) => [id, entry.programme])));
    return true;
  }

  private accept(node: NodeLive, source: Source, value: Value, nowMs: number): void {
    const current = node.readings.get(source.id) as Reading;
    const cleaned = clean(value, source, node.programme.off.includes("replace") ? { ...node.programme, replace: [] } : node.programme);
    current.blocked = cleaned === null;
    current.error = null;
    if (cleaned !== null && current.value !== null && JSON.stringify(cleaned) !== JSON.stringify(current.value)) {
      current.before = { value: current.value, at: nowMs };
    }
    current.value = cleaned;
    current.at = nowMs;
  }

  private give(node: NodeLive, source: Source, raw: string, nowMs: number): void {
    try {
      this.accept(node, source, extract(raw, source.field), nowMs);
    } catch (error) {
      (node.readings.get(source.id) as Reading).error = error instanceof SourceError ? error.message : "unreadable";
    }
  }

  /** A message of a topic that was asked for. */
  message(topic: string, data: Buffer, nowMs: number): boolean {
    if (!this.topics().includes(topic)) return false;
    const raw = data.length > 4096 ? "" : data.toString("utf8");
    this.retained.set(topic, raw);
    for (const node of this.nodes.values()) {
      for (const source of node.programme.sources) {
        if (source.type === "mqtt" && source.topic === topic) this.give(node, source, raw, nowMs);
      }
    }
    return true;
  }

  /** The value a webhook brings. False when the node has no such source. */
  push(nodeId: string, sourceId: string, value: Value, nowMs: number): boolean {
    const node = this.nodes.get(nodeId);
    const source = node?.programme.sources.find((entry) => entry.id === sourceId && entry.type === "webhook");
    if (node === undefined || source === undefined) return false;
    this.accept(node, source, value, nowMs);
    return true;
  }

  private ask(node: NodeLive, source: Source, nowMs: number): Promise<void> | null {
    const current = node.readings.get(source.id) as Reading;
    if (source.type === "mqtt" || source.type === "webhook" || current.asking || nowMs - current.asked < source.refresh_s * 1000) return null;
    current.asking = true;
    current.asked = nowMs;
    return (this.options.read ?? readSource)(source, this.options.limits)
      .then((value) => this.accept(node, source, value, nowMs))
      .catch((error: unknown) => {
        current.error = error instanceof SourceError ? error.message : "unreadable";
      })
      .finally(() => (current.asking = false));
  }

  /** The programmes as the encrypted backup carries them, by node. */
  backup() {
    const read = (): Record<string, Programme> | null =>
      this.nodes.size === 0 ? null : Object.fromEntries([...this.nodes].map(([id, entry]) => [id, entry.programme]));
    const parse = (value: unknown): Map<string, Programme> | null => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
      const found = new Map<string, Programme>();
      for (const [nodeId, entry] of Object.entries(value)) {
        const programme = parseProgramme(entry);
        if (programme === null || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(nodeId) || found.size >= MAX_NODES) return null;
        found.set(nodeId, programme);
      }
      return found;
    };
    const write = async (parsed: unknown): Promise<void> => {
      this.nodes.clear();
      for (const [nodeId, programme] of parsed as Map<string, Programme>) this.nodes.set(nodeId, this.fresh(programme));
      this.listen();
      await this.options.folder?.write(LIVE_FILE, read() ?? {});
    };
    return { key: "rds_live", read, parse, write };
  }

  /** Forgets what was sent to a node, or to all of them, so that the next turn sends it again. */
  resend(nodeId?: string): void {
    for (const [id, node] of this.nodes) if (nodeId === undefined || id === nodeId) node.sent = null;
  }

  /** One turn of the clock: asks what is due and sends to each node whose settings changed. */
  tick(nowMs: number): Promise<unknown> {
    const asked: Promise<void>[] = [];
    for (const [nodeId, node] of this.nodes) {
      const { programme } = node;
      if (!programme.enabled) continue;
      for (const source of programme.sources) {
        if (!source.enabled || programme.off.includes("sources")) continue;
        const work = this.ask(node, source, nowMs);
        if (work !== null) asked.push(work);
      }
      // A source not read yet would send the settings without it and then with it: the first turn waits for it.
      if ([...node.readings.values()].some((entry) => entry.asking && entry.at === 0 && entry.error === null)) continue;
      const fresh = programme.sources.flatMap((source) => {
        const current = node.readings.get(source.id) as Reading;
        const waiting = current.before !== null && nowMs - current.before.at < programme.delay_s * 1000;
        const value = waiting ? current.before?.value : nowMs - current.at < programme.delay_s * 1000 ? null : current.value;
        return value && nowMs - current.at <= source.max_age_s * 1000 ? [{ source, value }] : [];
      });
      const composed = compose(programme, fresh, new Date(nowMs), node.composed?.turn?.turn ?? null);
      node.composed = composed;
      if (composed.settings === node.sent || (node.sentMs !== null && nowMs - node.sentMs < MIN_SEND_MS)) continue;
      if (this.options.send(nodeId, composed.settings, nowMs)) {
        node.sent = composed.settings;
        node.sentMs = nowMs;
      }
    }
    return Promise.all(asked);
  }

  status(nodeId: string, nowMs: number): LiveStatus {
    const node = this.nodes.get(nodeId) ?? this.fresh(emptyProgramme());
    const turn = node.composed?.turn;
    return {
      turn: turn ? { index: turn.turn.index, left_s: turn.left_s, left_count: turn.left_count } : null,
      clock_ok: clockKnown(new Date(nowMs)),
      slot: activeSlot(node.programme, new Date(nowMs))?.name ?? null,
      next: nextChange(node.programme, new Date(nowMs)),
      conflicts: conflicts(node.programme.slots),
      programme: node.programme,
      sent_ms: node.sentMs,
      ps: node.composed?.ps ?? null,
      radiotext: node.composed?.radiotext ?? null,
      sources: node.programme.sources.map((source) => {
        const current = node.readings.get(source.id) as Reading;
        return { id: source.id, age_s: current.at === 0 ? null : Math.max(0, Math.floor((nowMs - current.at) / 1000)), error: current.error, blocked: current.blocked };
      }),
    };
  }

  /** What the node would have at another moment, with no source: none can be read in advance. */
  preview(programme: Programme, atMs: number): Composed {
    return compose(programme, [], new Date(atMs));
  }

  /** What a source gives now and what it would become, without keeping or sending anything. */
  async test(source: Source, programme: Programme, nowMs: number): Promise<{ value: Value; composed: Composed }> {
    let value: Value;
    if (source.type === "mqtt") {
      const raw = this.retained.get(source.topic as string);
      if (raw === undefined) throw new SourceError("nothing_yet");
      value = extract(raw, source.field);
    } else if (source.type === "webhook") {
      throw new SourceError("nothing_yet");
    } else {
      value = await (this.options.read ?? readSource)(source, this.options.limits);
    }
    const cleaned = clean(value, source, programme);
    if (cleaned === null) throw new SourceError("blocked");
    const alone: Programme = { ...programme, sources: [source], interrupts: [] };
    return { value: cleaned, composed: compose({ ...alone, enabled: true, off: [], radiotext: [], ps: [], slots: [], override: null }, [{ source, value: cleaned }], new Date(nowMs)) };
  }
}
