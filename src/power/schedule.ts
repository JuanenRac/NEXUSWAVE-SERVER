// NEXUSWAVE-SERVER - the power timetable of a transmitter: what may be set and the power it asks for at a moment.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { clockKnown } from "../rds/templates";
import { isOn } from "../rds/timetable";

export const MAX_POWER_W = 100_000;
export const MAX_SLOTS = 64;

export interface PowerSlot {
  enabled: boolean;
  days: number[];
  from: string;
  to: string;
  /** With a date the slot is an exception: it goes before the weekly ones. */
  date_from?: string;
  date_to?: string;
  priority: number;
  power_w: number;
}

export interface PowerProgramme {
  enabled: boolean;
  /** The configured maximum: nothing asked here goes over it. */
  max_w: number;
  /** The power outside every slot. */
  default_w: number;
  /** Seconds a change takes, from one power to the other; 0: at once. */
  ramp_s: number;
  slots: PowerSlot[];
  override: { power_w: number; until_ms: number } | null;
  /** The operator holds the transmitter at 0 W. */
  mute: boolean;
  /** Send the level to the node as `transmitter.power.set`. */
  send: boolean;
}

export const emptyPower = (): PowerProgramme => ({ enabled: false, max_w: 0, default_w: 0, ramp_s: 0, slots: [], override: null, mute: false, send: false });

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const only = (value: Json, keys: string[]): boolean => Object.keys(value).every((key) => keys.includes(key));
const whole = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const power = (value: unknown, max: number): boolean => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const matches = (value: unknown, form: RegExp): boolean => typeof value === "string" && form.test(value);

/** The timetable of a request or of the file, or null when anything in it is not accepted. */
export function parsePower(value: unknown): PowerProgramme | null {
  if (!isObject(value) || !only(value, ["enabled", "max_w", "default_w", "ramp_s", "slots", "override", "mute", "send"])) return null;
  const { enabled, max_w: max, default_w: fallback, ramp_s: ramp, slots, override, mute = false, send = false } = value;
  if (typeof mute !== "boolean" || typeof send !== "boolean") return null;
  if (typeof enabled !== "boolean" || !power(max, MAX_POWER_W) || !power(fallback, max as number) || !whole(ramp, 0, 600)) return null;
  const limit = max as number;
  const slotValid = (slot: unknown): boolean =>
    isObject(slot) && only(slot, ["enabled", "days", "from", "to", "date_from", "date_to", "priority", "power_w"]) &&
    typeof slot.enabled === "boolean" && Array.isArray(slot.days) && slot.days.length <= 7 && slot.days.every((day) => whole(day, 0, 6)) &&
    matches(slot.from, CLOCK) && matches(slot.to, CLOCK) && whole(slot.priority, 0, 9) && power(slot.power_w, limit) &&
    [slot.date_from, slot.date_to].every((date) => date === undefined || matches(date, DATE));
  if (!Array.isArray(slots) || slots.length > MAX_SLOTS || !slots.every(slotValid)) return null;
  if (override !== null && !(isObject(override) && only(override, ["power_w", "until_ms"]) && power(override.power_w, limit) &&
    whole(override.until_ms, 0, Number.MAX_SAFE_INTEGER))) return null;
  return { ...value, mute, send } as unknown as PowerProgramme;
}

export type PowerReason = "override" | "slot" | "default";

/** The power asked for at a moment, never over the maximum. */
export function powerAt(programme: PowerProgramme, now: Date): { power_w: number; reason: PowerReason } {
  const limited = (value: number): number => Math.min(value, programme.max_w);
  const { override } = programme;
  if (override !== null && now.getTime() < override.until_ms) return { power_w: limited(override.power_w), reason: "override" };
  const dated = (slot: PowerSlot): number => (slot.date_from === undefined && slot.date_to === undefined ? 1 : 0);
  const slot = programme.slots.filter((entry) => entry.enabled && isOn(entry, now)).sort((a, b) => dated(a) - dated(b) || a.priority - b.priority)[0];
  return slot === undefined ? { power_w: limited(programme.default_w), reason: "default" } : { power_w: limited(slot.power_w), reason: "slot" };
}

/** The next moment, within a week, at which another power is asked for. */
export function nextPower(programme: PowerProgramme, now: Date): { at_ms: number; power_w: number } | null {
  const current = powerAt(programme, now).power_w;
  const moment = new Date(now.getTime());
  moment.setSeconds(0, 0);
  for (let minute = 1; minute <= 10_080; minute += 1) {
    moment.setTime(moment.getTime() + 60_000);
    const { power_w: found } = powerAt(programme, moment);
    if (found !== current) return { at_ms: moment.getTime(), power_w: found };
  }
  return null;
}

export interface Level {
  /** Null until the clock has been known once. */
  level_w: number | null;
  target_w: number | null;
  from_w: number;
  since_ms: number;
}

export const noLevel = (): Level => ({ level_w: null, target_w: null, from_w: 0, since_ms: 0 });

/**
 * The level after a turn of the clock. With the clock not set the level stays as it is. A change takes `ramp_s` seconds; a
 * maximum lowered below the level lowers it at once.
 */
export function advance(programme: PowerProgramme, level: Level, nowMs: number): Level {
  const now = new Date(nowMs);
  if (!clockKnown(now)) return level;
  const target = powerAt(programme, now).power_w;
  let next = level;
  if (level.level_w === null) next = { level_w: target, target_w: target, from_w: target, since_ms: nowMs };
  else if (target !== level.target_w) next = { level_w: level.level_w, target_w: target, from_w: level.level_w, since_ms: nowMs };
  const share = programme.ramp_s === 0 ? 1 : Math.min(1, (nowMs - next.since_ms) / (programme.ramp_s * 1000));
  const value = next.from_w + ((next.target_w as number) - next.from_w) * share;
  return { ...next, level_w: Math.round(Math.min(value, programme.max_w) * 10) / 10 };
}
