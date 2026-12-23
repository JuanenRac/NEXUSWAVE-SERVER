// NEXUSWAVE-SERVER - the schedule, override and history of the audio automation as the encrypted backup carries them.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { DataDir } from "../storage";
import { MAX_EVENTS, type Automation, type AutomationEvent, type Override, type Saved } from "./engine";
import { parseSchedule, type Schedule } from "./schedule";

export const AUTOMATION_FILE = "automation.json";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length <= 128;
const optional = (value: unknown, check: (given: unknown) => boolean): boolean => value === undefined || check(value);
const only = (value: Record<string, unknown>, keys: string[]): boolean => Object.keys(value).every((key) => keys.includes(key));

const EVENT_KEYS = ["sequence", "time_ms", "kind", "source", "profile", "reason", "entry_id", "by"];

function isEvent(value: unknown): value is AutomationEvent {
  return (
    isObject(value) && only(value, EVENT_KEYS) && Number.isInteger(value.sequence) && Number.isInteger(value.time_ms) &&
    [value.kind, value.source, value.profile, value.reason].every(isText) && optional(value.entry_id, isText) && optional(value.by, isText)
  );
}

function isOverride(value: unknown, schedule: Schedule): value is Override {
  return (
    isObject(value) && only(value, ["source", "profile", "by", "since_ms", "until_ms"]) && isText(value.by) &&
    Number.isInteger(value.since_ms) && optional(value.until_ms, Number.isInteger) &&
    schedule.sources.some((item) => item.id === value.source) && schedule.profiles.some((item) => item.id === value.profile)
  );
}

/** The kept data of a JSON value, or null when any part of it does not follow the rules. */
export function parseSaved(value: unknown): Saved | null {
  if (!isObject(value)) return null;
  const schedule = parseSchedule(value.schedule);
  const { override, events } = value;
  if (schedule === null || !Array.isArray(events) || events.length > MAX_EVENTS || !events.every(isEvent)) return null;
  if (override !== null && !isOverride(override, schedule)) return null;
  return { schedule, override, events };
}

export interface AutomationBackup {
  /** What goes in a backup; null when there is nothing kept. */
  read(): Promise<Saved | null>;
  write(saved: Saved): Promise<void>;
}

/** With automation off (no engine) the kept file still goes in the backup and comes back with it. */
export function automationBackup(engine: Automation | null, folder: DataDir): AutomationBackup {
  return {
    read: async () => (engine === null ? parseSaved(await folder.read(AUTOMATION_FILE)) : engine.snapshot()),
    write: async (saved) => {
      engine?.replace(saved);
      await folder.write(AUTOMATION_FILE, engine === null ? saved : engine.snapshot());
    },
  };
}
