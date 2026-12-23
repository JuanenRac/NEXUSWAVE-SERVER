// NEXUSWAVE-SERVER - main and backup chain: health of each leg, switch rules, manual override and event log.
// A port of `nexuswave_core.redundancy` of NEXUSWAVE-CORE, which is the reference: the same rules, names and settings. Its only
// output is which leg is selected. It sends nothing and has no order to any transmitter: a switchover never switches RF on.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

const DAY_MS = 86_400_000;

export const LEGS = ["main", "backup"] as const;
export type LegName = (typeof LEGS)[number];
export const isLeg = (value: unknown): value is LegName => (LEGS as readonly unknown[]).includes(value);

export const CHAIN_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

export type Health = "ok" | "degraded" | "failed" | "unknown";
export type Lock = "flapping" | "split_brain";
export type EventKind = "leg_health" | "switch" | "override_set" | "override_released" | "locked" | "unlocked" | "no_usable_standby";

/** name -> [lowest, highest] accepted value */
const LIMITS = {
  stale_after_ms: [100, DAY_MS],
  silence_dbfs: [-120, 0],
  silence_hysteresis_db: [0, 30],
  silence_after_ms: [100, DAY_MS],
  switch_hold_off_ms: [100, DAY_MS],
  recover_after_ms: [100, DAY_MS],
  return_hold_off_ms: [100, DAY_MS],
  min_dwell_ms: [0, DAY_MS],
  max_automatic_switches: [1, 100],
  flap_window_ms: [1000, DAY_MS],
  split_after_ms: [100, DAY_MS],
  max_events: [10, 100_000],
} as const;
const DECIBELS = new Set<string>(["silence_dbfs", "silence_hysteresis_db"]);

export type RedundancyConfig = Record<keyof typeof LIMITS, number> & { automatic_return: boolean };

export const DEFAULTS: Readonly<RedundancyConfig> = {
  stale_after_ms: 3000,
  silence_dbfs: -50,
  silence_hysteresis_db: 3,
  silence_after_ms: 5000,
  switch_hold_off_ms: 2000,
  recover_after_ms: 5000,
  return_hold_off_ms: 30_000,
  min_dwell_ms: 10_000,
  automatic_return: false,
  max_automatic_switches: 3,
  flap_window_ms: 600_000,
  split_after_ms: 3000,
  max_events: 500,
};

/** The settings of a JSON value over the defaults; unknown names and values out of range are refused so a typo is not silent. */
export function redundancyConfig(data: unknown = {}): RedundancyConfig {
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("the configuration must be a JSON object");
  const unknown = Object.keys(data).filter((name) => !Object.hasOwn(DEFAULTS, name)).sort();
  if (unknown.length > 0) throw new Error(`unknown setting: ${unknown.join(", ")}`);
  const config = { ...DEFAULTS, ...(data as Partial<RedundancyConfig>) };
  if (typeof config.automatic_return !== "boolean") throw new Error("automatic_return is true or false");
  for (const [name, [low, high]] of Object.entries(LIMITS)) {
    const value: unknown = config[name as keyof typeof LIMITS];
    const right = DECIBELS.has(name) ? Number.isFinite(value) : Number.isInteger(value);
    if (!right || (value as number) < low || (value as number) > high) {
      throw new Error(`${name} must be a number from ${low} to ${high}: ${JSON.stringify(value)}`);
    }
  }
  if (config.return_hold_off_ms < config.recover_after_ms) throw new Error("return_hold_off_ms must not be shorter than recover_after_ms");
  return config;
}

/** What is known about one leg. `observed_ms` is the time the data was produced, not the time it was read. */
export interface LegObservation {
  observed_ms: number;
  link?: "up" | "degraded" | "lost" | "unknown";
  status?: "ok" | "degraded" | "fault" | "unknown";
  level_dbfs?: number | null;
  on_air?: boolean;
}

export interface LegStatus {
  leg: LegName;
  health: Health;
  usable: boolean;
  reasons: string[];
}

export interface RedundancyStatus {
  chain_id: string;
  active: LegName;
  mode: "automatic" | "manual";
  locks: Lock[];
  term: number;
  time_ms: number;
  last_switch_ms?: number;
  legs: LegStatus[];
}

export interface RedundancyEvent {
  chain_id: string;
  sequence: number;
  time_ms: number;
  kind: EventKind;
  reason: string;
  leg?: LegName;
  by?: string;
}

interface Leg {
  observation: LegObservation | null;
  health: Health;
  reasons: string[];
  silentSince: number | null;
  /** Kept until the leg has been good for recover_after_ms. */
  failedSince: number | null;
  goodSince: number | null;
}

const newLeg = (): Leg => ({ observation: null, health: "unknown", reasons: [], silentSince: null, failedSince: null, goodSince: null });
const usable = (leg: Leg): boolean => (leg.health === "ok" || leg.health === "degraded") && leg.failedSince === null;

function checkLeg(leg: unknown): void {
  if (!isLeg(leg)) throw new Error(`unknown leg ${JSON.stringify(leg)}`);
}

function checkOperator(by: string): void {
  if (typeof by !== "string" || by === "") throw new Error("an override names who asks for it");
}

/**
 * Selects the main or the backup leg of one chain. Call `observe` and `peerReport` with what arrives and `evaluate` on a regular
 * period shorter than the hold-off times. The clock is passed in by the caller.
 */
export class RedundancyController {
  active: LegName;
  manual = false;
  term = 0;
  lastSwitchMs: number | null = null;

  private readonly startedMs: number;
  private nowMs: number;
  private readonly legs: Record<LegName, Leg> = { main: newLeg(), backup: newLeg() };
  private readonly held = new Set<Lock>();
  private autoSwitches: number[] = [];
  private readonly peers = new Map<string, { active: LegName; observedMs: number }>();
  private splitSince: number | null = null;
  private standbyReported = false;
  private readonly log: RedundancyEvent[] = [];
  private sequence = 0;

  constructor(
    readonly chainId: string,
    nowMs: number,
    readonly config: RedundancyConfig = redundancyConfig(),
    active: LegName = "main",
    readonly controllerId: string = "controller",
  ) {
    if (!CHAIN_ID.test(chainId)) throw new Error(`not a chain identifier: ${JSON.stringify(chainId)}`);
    checkLeg(active);
    this.active = active;
    this.startedMs = nowMs;
    this.nowMs = nowMs;
  }

  get locks(): Lock[] {
    return [...this.held].sort();
  }

  /** Records data about a leg. Data that is not newer than what is held is ignored and returns false. */
  observe(leg: LegName, observation: LegObservation, nowMs: number): boolean {
    checkLeg(leg);
    if (!Number.isInteger(observation.observed_ms) || observation.observed_ms < 0) throw new Error("observed_ms is a time in milliseconds");
    if (Number.isNaN(observation.level_dbfs)) throw new Error("level_dbfs is not a number");
    if (observation.observed_ms > nowMs) throw new Error("an observation cannot come from the future");
    this.advance(nowMs);
    const state = this.legs[leg];
    if (state.observation !== null && observation.observed_ms <= state.observation.observed_ms) return false;
    state.observation = { ...observation };
    const level = observation.level_dbfs ?? null;
    if (level !== null) {
      if (level < this.config.silence_dbfs) state.silentSince ??= observation.observed_ms;
      else if (level >= this.config.silence_dbfs + this.config.silence_hysteresis_db) state.silentSince = null;
    }
    this.update(leg, nowMs);
    return true;
  }

  /** Records which leg another controller of the same chain says is selected. */
  peerReport(controllerId: string, active: LegName, observedMs: number, nowMs: number): void {
    checkLeg(active);
    if (observedMs > nowMs) throw new Error("a report cannot come from the future");
    this.advance(nowMs);
    const held = this.peers.get(controllerId);
    if (controllerId !== this.controllerId && (held === undefined || observedMs > held.observedMs)) {
      this.peers.set(controllerId, { active, observedMs });
    }
  }

  /** Applies the rules at a time and returns the selected leg. */
  evaluate(nowMs: number): LegName {
    this.advance(nowMs);
    for (const leg of LEGS) this.update(leg, nowMs);
    const conflict = this.conflict(nowMs);
    if (conflict === null) {
      this.splitSince = null;
    } else {
      this.splitSince ??= nowMs;
      if (nowMs - this.splitSince >= this.config.split_after_ms) this.lock("split_brain", conflict, nowMs);
    }
    // While another controller or the legs disagree nothing is switched by itself, even before the lock is set.
    if (conflict === null && !this.manual && this.held.size === 0) this.applyRules(nowMs);
    return this.active;
  }

  /** Manual override: selects a leg, healthy or not, and stops automatic switching until `release`. */
  select(leg: LegName, by: string, nowMs: number): void {
    checkLeg(leg);
    checkOperator(by);
    this.advance(nowMs);
    for (const name of LEGS) this.update(name, nowMs);
    this.manual = true;
    this.record(nowMs, "override_set", this.legs[leg].health, leg, by);
    if (leg !== this.active) this.switchTo(leg, "manual", nowMs, by);
  }

  /** Ends the manual override. The selected leg stays; the waiting times start again. */
  release(by: string, nowMs: number): void {
    checkOperator(by);
    this.advance(nowMs);
    if (!this.manual) return;
    this.manual = false;
    for (const leg of LEGS) {
      this.legs[leg].goodSince = null;
      if (this.legs[leg].failedSince !== null) this.legs[leg].failedSince = nowMs;
    }
    this.record(nowMs, "override_released", "operator", undefined, by);
  }

  /** An operator clears the locks. A conflict that is still there locks again. */
  unlock(by: string, nowMs: number): void {
    checkOperator(by);
    this.advance(nowMs);
    if (this.held.size === 0) return;
    const cleared = this.locks.join(",");
    this.held.clear();
    this.autoSwitches = [];
    this.peers.clear();
    this.splitSince = null;
    this.record(nowMs, "unlocked", cleared, undefined, by);
  }

  /** A redundancy_status value. */
  status(nowMs: number): RedundancyStatus {
    this.advance(nowMs);
    return {
      chain_id: this.chainId,
      active: this.active,
      mode: this.manual ? "manual" : "automatic",
      locks: this.locks,
      term: this.term,
      time_ms: nowMs,
      legs: LEGS.map((name) => ({ leg: name, health: this.legs[name].health, usable: usable(this.legs[name]), reasons: [...this.legs[name].reasons] })),
      ...(this.lastSwitchMs === null ? {} : { last_switch_ms: this.lastSwitchMs }),
    };
  }

  /** The kept redundancy_event values with a sequence number above `after`, oldest first. */
  events(after = 0): RedundancyEvent[] {
    return this.log.filter((event) => event.sequence > after).map((event) => ({ ...event }));
  }

  private advance(nowMs: number): void {
    if (nowMs < this.nowMs) throw new Error("the clock cannot go backwards");
    this.nowMs = nowMs;
  }

  private raw(leg: Leg, nowMs: number): [Health, string[]] {
    const seen = leg.observation;
    if (seen === null) {
      return [nowMs - this.startedMs >= this.config.stale_after_ms ? "failed" : "unknown", ["no_data"]];
    }
    if (nowMs - seen.observed_ms >= this.config.stale_after_ms) return ["failed", ["stale"]];
    const link = seen.link ?? "up";
    const status = seen.status ?? "ok";
    const failures: string[] = [];
    if (link === "lost") failures.push("link_lost");
    if (status === "fault") failures.push("fault");
    if (leg.silentSince !== null && nowMs - leg.silentSince >= this.config.silence_after_ms) failures.push("silence");
    if (failures.length > 0) return ["failed", failures];
    if (link === "unknown" || status === "unknown") return ["unknown", ["not_reported"]];
    const warnings: string[] = [];
    if (link === "degraded") warnings.push("link_degraded");
    if (status === "degraded") warnings.push("status_degraded");
    if (leg.silentSince !== null) warnings.push("low_level");
    return [warnings.length > 0 ? "degraded" : "ok", warnings];
  }

  private update(name: LegName, nowMs: number): void {
    const leg = this.legs[name];
    const [seen, reasons] = this.raw(leg, nowMs);
    // Losing sight of a failed leg is no sign that it recovered.
    const health: Health = seen === "unknown" && leg.failedSince !== null ? "failed" : seen;
    if (health === "failed") {
      leg.goodSince = null;
      leg.failedSince ??= nowMs;
    } else if (health === "unknown") {
      leg.goodSince = null;
    } else {
      leg.goodSince ??= nowMs;
      if (leg.failedSince !== null && nowMs - leg.goodSince >= this.config.recover_after_ms) leg.failedSince = null;
    }
    if (health !== leg.health) this.record(nowMs, "leg_health", [health, ...reasons].join(","), name);
    leg.health = health;
    leg.reasons = reasons;
  }

  private conflict(nowMs: number): string | null {
    const since = this.lastSwitchMs ?? -1;
    for (const peer of this.peers.values()) {
      // A report older than our last switch cannot know about it. A disagreement is kept after the peer goes silent: only a
      // newer report that agrees, or an operator, ends it.
      if (peer.observedMs > since && peer.active !== this.active) return "peer_disagrees";
    }
    const onAir = LEGS.filter((name) => {
      const seen = this.legs[name].observation;
      return seen !== null && seen.on_air === true && seen.observed_ms > since && nowMs - seen.observed_ms < this.config.stale_after_ms;
    });
    return onAir.length === LEGS.length ? "both_on_air" : null;
  }

  private applyRules(nowMs: number): void {
    const config = this.config;
    const other: LegName = this.active === "main" ? "backup" : "main";
    const current = this.legs[this.active];
    const standby = this.legs[other];
    const failing = current.health === "failed" && current.failedSince !== null && nowMs - current.failedSince >= config.switch_hold_off_ms;
    const returning = config.automatic_return && other === "main" && standby.goodSince !== null && nowMs - standby.goodSince >= config.return_hold_off_ms;
    if (!failing) this.standbyReported = false;
    if (failing && !usable(standby)) {
      if (!this.standbyReported) {
        this.record(nowMs, "no_usable_standby", current.reasons.join(","), other);
        this.standbyReported = true;
      }
      return;
    }
    if (!usable(standby) || !(failing || returning)) return;
    if (this.lastSwitchMs !== null && nowMs - this.lastSwitchMs < config.min_dwell_ms) return;
    this.autoSwitches = this.autoSwitches.filter((at) => nowMs - at < config.flap_window_ms);
    if (this.autoSwitches.length >= config.max_automatic_switches) {
      this.lock("flapping", "too_many_switches", nowMs);
      return;
    }
    this.autoSwitches.push(nowMs);
    this.switchTo(other, failing ? current.reasons.join(",") : "main_recovered", nowMs);
  }

  private switchTo(leg: LegName, reason: string, nowMs: number, by?: string): void {
    this.active = leg;
    this.term += 1;
    this.lastSwitchMs = nowMs;
    this.standbyReported = false;
    this.record(nowMs, "switch", reason, leg, by);
  }

  private lock(lock: Lock, reason: string, nowMs: number): void {
    if (this.held.has(lock)) return;
    this.held.add(lock);
    this.record(nowMs, "locked", `${lock},${reason}`);
  }

  private record(nowMs: number, kind: EventKind, reason: string, leg?: LegName, by?: string): void {
    this.sequence += 1;
    this.log.push({
      chain_id: this.chainId, sequence: this.sequence, time_ms: nowMs, kind, reason,
      ...(leg === undefined ? {} : { leg }),
      ...(by === undefined ? {} : { by }),
    });
    if (this.log.length > this.config.max_events) this.log.shift();
  }
}
