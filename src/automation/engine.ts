// NEXUSWAVE-SERVER - the audio automation: which source and profile the schedule, the silence fallback or a person select, and the
// history of it. Its only output is that selection. It sends nothing and has no order to any node: RF is never switched on.
// Only a simulation exists: the levels of the sources come from no equipment.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { steadyClock } from "../redundancy/source";
import { activeEntry, INITIAL_SCHEDULE, localTime, parseSchedule, type Choice, type Schedule } from "./schedule";

export const MAX_EVENTS = 500;
export const MAX_OVERRIDE_MINUTES = 10_080;
/** In each cycle of the simulation every source but the fallback one is silent from the first moment to the second. */
export const SIM_CYCLE_MS = 600_000;
export const SIM_SILENT_FROM_MS = 120_000;
export const SIM_SILENT_TO_MS = 150_000;

export type Reason = "default" | "schedule" | "silence" | "manual";
export type EventKind =
  | "change" | "override_set" | "override_released" | "override_expired" | "silence_fallback" | "silence_recovered" | "schedule_saved";

export interface Override extends Choice {
  by: string;
  since_ms: number;
  until_ms?: number;
}

export interface Selection extends Choice {
  reason: Reason;
  entry_id?: string;
}

export interface AutomationEvent extends Selection {
  sequence: number;
  time_ms: number;
  kind: EventKind;
  by?: string;
}

export interface AutomationState extends Selection {
  available: true;
  simulated: boolean;
  time_ms: number;
  local_time: string;
  time_zone: string;
  mode: "automatic" | "manual";
  silence_fallback: boolean;
  override?: Override;
}

/** What is kept in the data folder. */
export interface Saved {
  schedule: Schedule;
  override: Override | null;
  events: AutomationEvent[];
}

/** The level of a source in dBFS, or null when nothing reports it. */
export type LevelSource = (source: string, schedule: Schedule, nowMs: number) => number | null;

export class Automation {
  private schedule: Schedule = structuredClone(INITIAL_SCHEDULE);
  private override: Override | null = null;
  private log: AutomationEvent[] = [];
  private sequence = 0;
  private watched: string | null = null;
  private silentSince: number | null = null;
  private goodSince: number | null = null;
  private fallback = false;
  private last: Selection | null = null;
  /** Grows when something that is kept changes. */
  version = 0;
  /** Told what is selected each time the rules are applied, with who did it when a person did. */
  onSelection: (selection: Selection, nowMs: number, by?: string) => void = () => {};

  constructor(
    readonly simulated: boolean,
    private readonly level: LevelSource = () => null,
    readonly now: () => number = steadyClock(),
  ) {}

  /** Takes back what was kept; a file that does not follow the rules is an error, not an empty schedule. */
  restore(saved: unknown): void {
    if (saved === null || saved === undefined) return;
    const { schedule, override, events } = saved as Partial<Saved>;
    const read = parseSchedule(schedule);
    if (read === null || !Array.isArray(events)) throw new Error("the kept automation data is not valid");
    this.schedule = read;
    this.override = override ?? null;
    this.log = events.slice(-MAX_EVENTS);
    this.sequence = this.log.at(-1)?.sequence ?? 0;
  }

  /** Puts kept data in place while running; the history numbers go on from the higher of both. */
  replace(saved: Saved): void {
    const highest = this.sequence;
    this.restore(saved);
    this.sequence = Math.max(highest, this.sequence);
    this.watched = null;
    this.silentSince = null;
    this.goodSince = null;
    this.fallback = false;
    this.last = null;
    this.version += 1;
  }

  snapshot(): Saved {
    return { schedule: this.schedule, override: this.override, events: this.log };
  }

  current(): Schedule {
    return this.schedule;
  }

  /** The events with a sequence number above `after`, oldest first. */
  events(after = 0): AutomationEvent[] {
    return this.log.filter((event) => event.sequence > after).map((event) => ({ ...event }));
  }

  /** Applies the rules now and returns the state after them. */
  state(): AutomationState {
    const nowMs = this.now();
    const local = localTime(nowMs, this.schedule.time_zone);
    const selection = this.evaluate(nowMs);
    const hour = String(Math.floor(local.minute / 60)).padStart(2, "0");
    const minute = String(local.minute % 60).padStart(2, "0");
    return {
      available: true,
      simulated: this.simulated,
      time_ms: nowMs,
      local_time: `${local.date} ${hour}:${minute}`,
      time_zone: this.schedule.time_zone,
      ...selection,
      mode: this.override === null ? "automatic" : "manual",
      silence_fallback: this.fallback,
      ...(this.override === null ? {} : { override: { ...this.override } }),
    };
  }

  /** Replaces the schedule, which names the revision it was made from. */
  save(schedule: Schedule, by: string): "conflict" | Schedule {
    if (schedule.revision !== this.schedule.revision) return "conflict";
    const nowMs = this.now();
    this.evaluate(nowMs);
    this.schedule = { ...structuredClone(schedule), revision: schedule.revision + 1 };
    this.record(nowMs, "schedule_saved", this.last as Selection, by);
    const held = this.override;
    if (held !== null && !this.declares(held)) {
      this.override = null;
      this.record(nowMs, "override_released", this.last as Selection, by);
    }
    this.evaluate(nowMs);
    return this.schedule;
  }

  declares({ source, profile }: Choice): boolean {
    return this.schedule.sources.some((item) => item.id === source) && this.schedule.profiles.some((item) => item.id === profile);
  }

  /** Manual override; false when the schedule does not declare the source or the profile. */
  select(choice: Choice, by: string, forMinutes?: number): boolean {
    if (!this.declares(choice)) return false;
    const nowMs = this.now();
    this.evaluate(nowMs);
    this.override = {
      source: choice.source, profile: choice.profile, by, since_ms: nowMs,
      ...(forMinutes === undefined ? {} : { until_ms: nowMs + forMinutes * 60_000 }),
    };
    this.record(nowMs, "override_set", { source: choice.source, profile: choice.profile, reason: "manual" }, by);
    this.evaluate(nowMs);
    return true;
  }

  release(by: string): void {
    const nowMs = this.now();
    this.evaluate(nowMs);
    if (this.override === null) return;
    this.override = null;
    this.record(nowMs, "override_released", this.last as Selection, by);
    this.evaluate(nowMs);
  }

  private evaluate(nowMs: number): Selection {
    const held = this.override;
    if (held?.until_ms !== undefined && nowMs >= held.until_ms) {
      this.override = null;
      this.record(nowMs, "override_expired", { source: held.source, profile: held.profile, reason: "manual" });
    }
    const entry = activeEntry(this.schedule, localTime(nowMs, this.schedule.time_zone));
    const wanted: Selection = entry === null
      ? { ...this.schedule.default, reason: "default" }
      : { source: entry.source, profile: entry.profile, reason: "schedule", entry_id: entry.id };
    this.listen(wanted, nowMs);
    let selection: Selection = wanted;
    if (this.override !== null) selection = { source: this.override.source, profile: this.override.profile, reason: "manual" };
    else if (this.fallback) selection = { ...wanted, source: this.schedule.silence.fallback_source, reason: "silence" };
    const last = this.last;
    if (last === null || last.source !== selection.source || last.profile !== selection.profile || last.reason !== selection.reason || last.entry_id !== selection.entry_id) {
      this.last = selection;
      this.record(nowMs, "change", selection);
    }
    this.onSelection(selection, nowMs, selection.reason === "manual" ? this.override?.by : undefined);
    return selection;
  }

  /** The silence rule, on the source that the schedule wants. A person who selects by hand is not overruled by it. */
  private listen(wanted: Selection, nowMs: number): void {
    const rule = this.schedule.silence;
    const off = !rule.enabled || this.override !== null || wanted.source === rule.fallback_source;
    if (off || this.watched !== wanted.source) {
      this.watched = off ? null : wanted.source;
      this.silentSince = null;
      this.goodSince = null;
      this.fallback = false;
      if (off) return;
    }
    const level = this.level(wanted.source, this.schedule, nowMs);
    // No report is neither silence nor recovery.
    if (level === null) return;
    if (level < rule.threshold_dbfs) {
      this.goodSince = null;
      this.silentSince ??= nowMs;
      if (!this.fallback && nowMs - this.silentSince >= rule.after_ms) {
        this.fallback = true;
        this.record(nowMs, "silence_fallback", { ...wanted, source: rule.fallback_source, reason: "silence" });
      }
    } else {
      this.silentSince = null;
      if (!this.fallback) return;
      this.goodSince ??= nowMs;
      if (nowMs - this.goodSince >= rule.recover_after_ms) {
        this.fallback = false;
        this.goodSince = null;
        this.record(nowMs, "silence_recovered", wanted);
      }
    }
  }

  private record(nowMs: number, kind: EventKind, selection: Selection, by?: string): void {
    this.sequence += 1;
    const { source, profile, reason, entry_id } = selection;
    this.log.push({
      sequence: this.sequence, time_ms: nowMs, kind, source, profile, reason,
      ...(entry_id === undefined ? {} : { entry_id }),
      ...(by === undefined ? {} : { by }),
    });
    if (this.log.length > MAX_EVENTS) this.log.shift();
    this.version += 1;
  }
}

/** An automation with simulated levels, starting from the initial schedule. */
export function simulatedAutomation(now: () => number = steadyClock()): Automation {
  const origin = now();
  const level: LevelSource = (source, schedule, nowMs) => {
    const phase = (nowMs - origin) % SIM_CYCLE_MS;
    const silent = source !== schedule.silence.fallback_source && phase >= SIM_SILENT_FROM_MS && phase < SIM_SILENT_TO_MS;
    return silent ? -90 : -14;
  };
  return new Automation(true, level, now);
}
