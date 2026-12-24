// NEXUSWAVE-SERVER - history of the readings of the nodes: telemetry and chain status, one series per node, kind and metric.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// A point keeps the lowest, the mean and the highest reading of one step. Points older than the retention are dropped. With a
// data folder the closed points are appended to one file, rewritten only when most of it is out of date.

import { appendFile, readFile, rename, stat, writeFile } from "node:fs/promises";
import type { ChainNode } from "../chain";
import type { Envelope } from "../contracts";

export const KINDS = ["mpx", "source", "processing", "chain", "transmitter"] as const;
export type Kind = (typeof KINDS)[number];

export interface HistoryOptions {
  /** How long a reading is kept; 0: nothing is kept. */
  retentionHours?: number;
  /** What one point covers. */
  stepS?: number;
  /** Most points of all series together; the oldest of the longest series goes first. */
  maxPoints?: number;
  /** Null: the history lives in memory only. */
  file?: string | null;
}

interface Bucket {
  t: number;
  min: number;
  sum: number;
  max: number;
  n: number;
  sim: boolean;
  saved: boolean;
}

interface Series {
  node_id: string;
  kind: Kind;
  metric: string;
  buckets: Bucket[];
}

export interface Point {
  t_ms: number;
  min: number;
  mean: number;
  max: number;
  count: number;
  simulated: boolean;
}

export const MAX_SERIES = 256;
export const DEFAULT_SPAN_MS = 3_600_000;
export const DEFAULT_MAX_POINTS = 300;

const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const METRIC = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_METRICS = 32;
const TELEMETRY: Record<string, Kind> = { "audio.mpx.status": "mpx", "audio.source.status": "source", "audio.processing.status": "processing", "transmitter.status": "transmitter" };
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const keyOf = (node: string, kind: string, metric: string): string => `${node}/${kind}/${metric}`;

/** The first position whose time is not before t. */
function position(buckets: Bucket[], t: number): number {
  let low = 0;
  let high = buckets.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (buckets[middle].t < t) low = middle + 1;
    else high = middle;
  }
  return low;
}

export class History {
  retentionHours: number;
  readonly stepS: number;
  readonly maxPoints: number;
  private readonly file: string | null;
  private readonly series = new Map<string, Series>();
  private total = 0;
  private lines = 0;
  /** The file holds points that are no longer kept: the next write replaces it. */
  private stale = false;
  private work: Promise<unknown> = Promise.resolve();

  constructor({ retentionHours = 24, stepS = 10, maxPoints = 1_000_000, file = null }: HistoryOptions = {}) {
    this.retentionHours = retentionHours;
    this.stepS = stepS;
    this.maxPoints = maxPoints;
    this.file = file;
  }

  get seriesCount(): number {
    return this.series.size;
  }

  /** Bytes of the file of the history; 0 without one. */
  async size(): Promise<number> {
    if (this.file === null) return 0;
    try {
      return (await stat(this.file)).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
  }

  /** Another retention: what is older goes now, and from the file at once. */
  setRetention(hours: number, nowMs: number): Promise<void> {
    const shorter = hours < this.retentionHours;
    this.retentionHours = hours;
    if (!shorter) return Promise.resolve();
    this.stale = true;
    return this.flush(nowMs);
  }

  /** Takes a telemetry message of a node; anything else, or one that does not agree with its source, is left. */
  addMessage(message: Envelope, nowMs: number): void {
    const kind = TELEMETRY[message.msg_type];
    const { node_id, metrics, simulated } = message.payload;
    if (kind === undefined || node_id !== message.source || !isObject(metrics)) return;
    const entries = Object.entries(metrics);
    if (entries.length > MAX_METRICS) return;
    for (const [metric, value] of entries) this.add(message.source, kind, metric, value, simulated === true, nowMs);
  }

  /** Takes the chain status of one node. */
  addChain(node: ChainNode, simulated: boolean, nowMs: number): void {
    const values: Record<string, number> = {
      level_dbfs: node.level_dbfs,
      clock_drift_ppm: node.clock_drift_ppm,
      rtp_received: node.rtp.received,
      rtp_lost: node.rtp.lost,
      rtp_reordered: node.rtp.reordered,
      limiter_active: node.peak_limiter.active ? 1 : 0,
    };
    for (const [metric, value] of Object.entries(values)) this.add(node.node_id, "chain", metric, value, simulated, nowMs);
  }

  add(nodeId: string, kind: Kind, metric: string, value: unknown, simulated: boolean, nowMs: number): void {
    if (this.retentionHours === 0 || !NODE_ID.test(nodeId) || !METRIC.test(metric)) return;
    if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e15) return;
    const found = this.seriesOf(nodeId, kind, metric);
    if (found === null) return;
    const t = Math.floor(nowMs / (this.stepS * 1000)) * this.stepS * 1000;
    const { buckets } = found;
    const at = position(buckets, t);
    const known = buckets[at];
    if (known !== undefined && known.t === t) {
      known.min = Math.min(known.min, value);
      known.max = Math.max(known.max, value);
      known.sum += value;
      known.n += 1;
      known.sim ||= simulated;
      known.saved = false;
      return;
    }
    buckets.splice(at, 0, { t, min: value, sum: value, max: value, n: 1, sim: simulated, saved: false });
    this.total += 1;
    this.expire(found, nowMs);
    while (this.total > this.maxPoints) this.shorten();
  }

  private seriesOf(node_id: string, kind: Kind, metric: string): Series | null {
    const key = keyOf(node_id, kind, metric);
    let found = this.series.get(key);
    if (found === undefined) {
      if (this.series.size >= MAX_SERIES) return null;
      found = { node_id, kind, metric, buckets: [] };
      this.series.set(key, found);
    }
    return found;
  }

  private expire(series: Series, nowMs: number): void {
    const old = position(series.buckets, nowMs - this.retentionHours * 3_600_000);
    if (old > 0) {
      series.buckets.splice(0, old);
      this.total -= old;
    }
  }

  private shorten(): void {
    let longest: Series | null = null;
    for (const item of this.series.values()) if (longest === null || item.buckets.length > longest.buckets.length) longest = item;
    if (longest === null || longest.buckets.length === 0) return;
    longest.buckets.shift();
    this.total -= 1;
  }

  /** Drops what is older than the retention, and the series that are left empty. */
  private prune(nowMs: number): void {
    if (this.retentionHours === 0) {
      this.series.clear();
      this.total = 0;
    }
    for (const [key, item] of this.series) {
      this.expire(item, nowMs);
      if (item.buckets.length === 0) this.series.delete(key);
    }
  }

  index(nowMs: number) {
    this.prune(nowMs);
    const series = [...this.series]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, item]) => ({
        node_id: item.node_id,
        kind: item.kind,
        metric: item.metric,
        points: item.buckets.length,
        first_ms: item.buckets[0].t,
        last_ms: item.buckets[item.buckets.length - 1].t,
        simulated: item.buckets.some((bucket) => bucket.sim),
      }));
    return { retention_hours: this.retentionHours, step_s: this.stepS, series };
  }

  /** The points of one node between two moments, at most `maxPoints` for each series; null when nothing is kept of it. */
  query(nodeId: string, fromMs: number, toMs: number, maxPoints: number, nowMs: number) {
    this.prune(nowMs);
    const own = [...this.series].filter(([, item]) => item.node_id === nodeId).sort(([a], [b]) => (a < b ? -1 : 1));
    if (own.length === 0) return null;
    const base = this.stepS * 1000;
    // One point less than asked: the steps are aligned to the clock, so a range can begin in the middle of one.
    const step = Math.max(1, Math.ceil((toMs - fromMs) / ((maxPoints - 1) * base))) * base;
    const series = own.map(([, item]) => {
      const points: Point[] = [];
      let sum = 0;
      for (let i = position(item.buckets, fromMs - base + 1); i < item.buckets.length && item.buckets[i].t <= toMs; i += 1) {
        const bucket = item.buckets[i];
        const t = Math.floor(bucket.t / step) * step;
        const last = points[points.length - 1];
        if (last !== undefined && last.t_ms === t) {
          sum += bucket.sum;
          last.min = Math.min(last.min, bucket.min);
          last.max = Math.max(last.max, bucket.max);
          last.count += bucket.n;
          last.mean = sum / last.count;
          last.simulated ||= bucket.sim;
        } else {
          sum = bucket.sum;
          points.push({ t_ms: t, min: bucket.min, mean: bucket.sum / bucket.n, max: bucket.max, count: bucket.n, simulated: bucket.sim });
        }
      }
      return { kind: item.kind, metric: item.metric, simulated: points.some((point) => point.simulated), points };
    });
    return { node_id: nodeId, from_ms: fromMs, to_ms: toMs, step_ms: step, series };
  }

  /** Reads the file; a line that a power cut left unfinished is left out. A later line of the same point replaces it. */
  async load(nowMs: number): Promise<void> {
    if (this.file === null || this.retentionHours === 0) return;
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const oldest = nowMs - this.retentionHours * 3_600_000;
    for (const line of text.split("\n")) {
      if (line === "") continue;
      this.lines += 1;
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (!Array.isArray(row) || row.length !== 9) continue;
      const [node, kind, metric, t, min, sum, max, n, sim] = row as unknown[];
      if (typeof node !== "string" || !NODE_ID.test(node) || !(KINDS as readonly unknown[]).includes(kind)) continue;
      if (typeof metric !== "string" || !METRIC.test(metric) || (sim !== 0 && sim !== 1)) continue;
      if (![t, min, sum, max, n].every((value) => typeof value === "number" && Number.isFinite(value))) continue;
      if ((t as number) < oldest || !Number.isInteger(n) || (n as number) < 1) continue;
      const found = this.seriesOf(node, kind as Kind, metric);
      if (found === null) continue;
      const bucket = { t: t as number, min: min as number, sum: sum as number, max: max as number, n: n as number, sim: sim === 1, saved: true };
      const at = position(found.buckets, bucket.t);
      const same = found.buckets[at]?.t === bucket.t;
      found.buckets.splice(at, same ? 1 : 0, bucket);
      if (!same) this.total += 1;
      while (this.total > this.maxPoints) this.shorten();
    }
    // A last line without its end would join the next one written.
    if (text !== "" && !text.endsWith("\n")) await appendFile(this.file, "\n");
  }

  /** Writes the points that are closed, or all of them with `all` (before the process ends). Writes run one after another. */
  flush(nowMs: number, all = false): Promise<void> {
    const work = this.work.then(() => this.write(nowMs, all));
    this.work = work.catch(() => {});
    return work;
  }

  private async write(nowMs: number, all: boolean): Promise<void> {
    if (this.file === null || (this.retentionHours === 0 && !this.stale)) return;
    this.prune(nowMs);
    const rewrite = this.stale || this.lines > 2 * this.total + 1000;
    const rows: string[] = [];
    const written: Bucket[] = [];
    for (const item of this.series.values()) {
      for (const bucket of item.buckets) {
        const closed = all || bucket.t + this.stepS * 1000 <= nowMs;
        if (rewrite ? !closed && !bucket.saved : !closed || bucket.saved) continue;
        rows.push(JSON.stringify([item.node_id, item.kind, item.metric, bucket.t, bucket.min, bucket.sum, bucket.max, bucket.n, bucket.sim ? 1 : 0]));
        written.push(bucket);
      }
    }
    const text = rows.map((row) => `${row}\n`).join("");
    // Marked before writing: a reading that arrives meanwhile clears the mark and is written the next time.
    for (const bucket of written) bucket.saved = true;
    try {
      if (rewrite) {
        const next = `${this.file}.next`;
        await writeFile(next, text, { mode: 0o600, flush: true });
        await rename(next, this.file);
        this.lines = rows.length;
        this.stale = false;
      } else if (text !== "") {
        await appendFile(this.file, text, { mode: 0o600 });
        this.lines += rows.length;
      }
    } catch (error) {
      for (const bucket of written) bucket.saved = false;
      throw error;
    }
  }
}
