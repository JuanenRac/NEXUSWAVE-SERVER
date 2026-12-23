// NEXUSWAVE-SERVER - the schedule of the audio automation: sources, profiles, calendar entries and silence fallback, its checks and
// which entry holds at a time. Everything is wall clock time of one time zone, in whole minutes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

export interface Item {
  id: string;
  name: string;
}

export interface Choice {
  source: string;
  profile: string;
}

/** A weekly entry has `days`, a dated one has `date`. An `end` earlier than `start` is on the next day. */
export interface Entry extends Choice {
  id: string;
  name: string;
  days?: Day[];
  date?: string;
  start: string;
  end: string;
}

export interface Silence {
  enabled: boolean;
  threshold_dbfs: number;
  after_ms: number;
  recover_after_ms: number;
  fallback_source: string;
}

export interface Schedule {
  /** Grows with every change; a change names the one it was made from. */
  revision: number;
  time_zone: string;
  sources: Item[];
  profiles: Item[];
  default: Choice;
  entries: Entry[];
  silence: Silence;
}

export const INITIAL_SCHEDULE: Schedule = {
  revision: 0,
  time_zone: "UTC",
  sources: [{ id: "program", name: "Program" }, { id: "reserve", name: "Reserve" }],
  profiles: [{ id: "day", name: "Day" }],
  default: { source: "program", profile: "day" },
  entries: [],
  silence: { enabled: false, threshold_dbfs: -50, after_ms: 5000, recover_after_ms: 10_000, fallback_source: "reserve" },
};

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const MAX_ITEMS = 32;
const MAX_ENTRIES = 200;
const MAX_NAME = 64;
const DAY_MINUTES = 1440;
const WEEK_MINUTES = 7 * DAY_MINUTES;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const closed = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  isObject(value) && Object.keys(value).every((key) => keys.includes(key));
const isName = (value: unknown): value is string => typeof value === "string" && value.length <= MAX_NAME;
const within = (value: unknown, low: number, high: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;

export const minutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Days since 1970 of a "YYYY-MM-DD" that exists, or null. */
export function epochDay(date: string): number | null {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)) return null;
  const at = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date ? null : at / 86_400_000;
}

/** [from, to) in minutes of the week, or since 1970 for a dated entry; `to` may pass the end of the week. */
function spans(entry: Entry): [number, number][] {
  const start = minutes(entry.start);
  const length = (minutes(entry.end) - start + DAY_MINUTES) % DAY_MINUTES;
  const firsts = entry.date !== undefined
    ? [(epochDay(entry.date) as number) * DAY_MINUTES]
    : (entry.days as Day[]).map((day) => DAYS.indexOf(day) * DAY_MINUTES);
  return firsts.map((first) => [first + start, first + start + length]);
}

function overlap(a: Entry, b: Entry): boolean {
  // A weekly span that passes Sunday night goes on in Monday morning, so it is also compared a week earlier and later.
  const shifts = a.date === undefined ? [-WEEK_MINUTES, 0, WEEK_MINUTES] : [0];
  return spans(a).some(([from, to]) => spans(b).some(([start, end]) => shifts.some((shift) => from + shift < end && start < to + shift)));
}

function items(value: unknown): Item[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ITEMS) return null;
  const seen = new Set<string>();
  for (const item of value) {
    if (!closed(item, ["id", "name"]) || typeof item.id !== "string" || !ID.test(item.id) || !isName(item.name) || seen.has(item.id)) return null;
    seen.add(item.id);
  }
  return value as Item[];
}

function zone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The schedule of a JSON value, or null: unknown names, unknown references and overlapping entries are refused. */
export function parseSchedule(value: unknown): Schedule | null {
  if (!closed(value, ["revision", "time_zone", "sources", "profiles", "default", "entries", "silence"])) return null;
  const { revision, time_zone, entries, silence } = value;
  const sources = items(value.sources);
  const profiles = items(value.profiles);
  if (!Number.isInteger(revision) || (revision as number) < 0 || !zone(time_zone) || sources === null || profiles === null) return null;
  const known = (list: Item[], id: unknown): boolean => list.some((item) => item.id === id);
  const choice = (item: Record<string, unknown>): boolean => known(sources, item.source) && known(profiles, item.profile);
  if (!closed(value.default, ["source", "profile"]) || !choice(value.default)) return null;
  if (
    !closed(silence, ["enabled", "threshold_dbfs", "after_ms", "recover_after_ms", "fallback_source"]) ||
    typeof silence.enabled !== "boolean" || !within(silence.threshold_dbfs, -120, 0) || !known(sources, silence.fallback_source) ||
    !within(silence.after_ms, 100, 86_400_000) || !Number.isInteger(silence.after_ms) ||
    !within(silence.recover_after_ms, 100, 86_400_000) || !Number.isInteger(silence.recover_after_ms)
  ) {
    return null;
  }
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) return null;
  const checked: Entry[] = [];
  for (const entry of entries) {
    if (
      !closed(entry, ["id", "name", "days", "date", "start", "end", "source", "profile"]) ||
      typeof entry.id !== "string" || !ID.test(entry.id) || !isName(entry.name) || !choice(entry) ||
      typeof entry.start !== "string" || !TIME.test(entry.start) || typeof entry.end !== "string" || !TIME.test(entry.end) ||
      entry.start === entry.end || (entry.days === undefined) === (entry.date === undefined)
    ) {
      return null;
    }
    if (entry.date !== undefined) {
      if (typeof entry.date !== "string" || epochDay(entry.date) === null) return null;
    } else {
      const days = entry.days;
      if (!Array.isArray(days) || days.length === 0 || new Set(days).size !== days.length) return null;
      if (!days.every((day) => (DAYS as readonly unknown[]).includes(day))) return null;
    }
    const next = entry as unknown as Entry;
    if (checked.some((other) => other.id === next.id || ((other.date === undefined) === (next.date === undefined) && overlap(other, next)))) {
      return null;
    }
    checked.push(next);
  }
  return value as unknown as Schedule;
}

export interface LocalTime {
  date: string;
  day: Day;
  minute: number;
}

/**
 * The wall clock of a time zone at an instant. When the clocks jump forward the skipped minutes never come, and when they go
 * back the repeated ones come twice.
 */
export function localTime(nowMs: number, timeZone: string): LocalTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(nowMs).map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    day: parts.weekday.toLowerCase() as Day,
    minute: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** The entry that holds at a local time, or null. A dated entry wins over a weekly one. */
export function activeEntry(schedule: Schedule, at: LocalTime): Entry | null {
  const dated = (epochDay(at.date) as number) * DAY_MINUTES + at.minute;
  const weekly = DAYS.indexOf(at.day) * DAY_MINUTES + at.minute;
  const holds = (entry: Entry, now: number): boolean => spans(entry).some(([from, to]) => now >= from && now < to);
  return (
    schedule.entries.find((entry) => entry.date !== undefined && holds(entry, dated)) ??
    schedule.entries.find((entry) => entry.date === undefined && (holds(entry, weekly) || holds(entry, weekly + WEEK_MINUTES))) ??
    null
  );
}
