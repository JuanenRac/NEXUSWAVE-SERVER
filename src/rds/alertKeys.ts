// NEXUSWAVE-SERVER - the traffic message (TMC) and emergency warning (EWS) keys of the RDS settings, checked with the ranges
// of the RDS engine (docs/TMC_EWS.md of NEXUSWAVE-AUDIO-DSP) before they are sent. Checked against no receiver.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

/** Minutes an alarm or a test lasts when the settings do not say; 0 in the settings sets no limit. */
export const EWS_DEFAULT_MINUTES = 30;
export const EWS_MAX_MINUTES = 1440;

export type AlarmValue = "off" | "test" | "alarm";
export type AlertError = "tmc_invalid" | "tmc_message_invalid" | "ews_invalid";

export interface AlertKeys {
  /** `tmc=1`. */
  tmc: boolean;
  /** `ews=1`. */
  ews: boolean;
  /** The `ews_alarm` line; null when the settings have none. */
  alarm: AlarmValue | null;
  maxMinutes: number;
}

const MAX_TMC_MESSAGES = 16;
const MAX_EWS_MESSAGES = 8;
const FIELD_BITS = [3, 3, 5, 5, 5, 8, 8, 8, 8, 11, 16, 16, -1, 16, 0, -1];

const lines = (settings: string): string[] => settings.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
const keyOf = (line: string): string => line.slice(0, Math.max(0, line.indexOf("=")));
const isTmc = (key: string): boolean => key.startsWith("tmc");
const isEws = (key: string): boolean => key.startsWith("ews");

const whole = (text: string, min: number, max: number): boolean => /^[0-9]{1,5}$/.test(text) && Number(text) >= min && Number(text) <= max;

/** "LOCATION:EVENT:+EXTENT:DURATION:DIVERSION" and then ":LABEL=VALUE", with at most four groups of optional fields. */
function tmcMessage(text: string): boolean {
  const [location = "", event = "", extent = "", duration = "", diversion = "", ...fields] = text.split(":");
  if (!whole(location, 1, 65535) || !whole(event, 1, 2047) || !/^[+-][0-7]$/.test(extent) || !whole(duration, 0, 7) || !/^[01]$/.test(diversion)) return false;
  if (fields.length === 0) return true;
  // With fields, duration and diversion travel as fields 0 and 1.
  let bits = (Number(duration) > 0 ? 7 : 0) + (diversion === "1" ? 7 : 0);
  for (const field of fields) {
    const [label = "", value = "", ...rest] = field.split("=");
    if (rest.length > 0 || !whole(label, 0, 15) || FIELD_BITS[Number(label)] < 0 || !whole(value, 0, 2 ** FIELD_BITS[Number(label)] - 1)) return false;
    bits += 4 + FIELD_BITS[Number(label)];
  }
  return bits <= 4 * 28;
}

const tmcKey: Record<string, (value: string) => boolean> = {
  tmc: (value) => /^[01]$/.test(value),
  tmc_ltn: (value) => whole(value, 0, 63),
  tmc_sid: (value) => whole(value, 0, 63),
  tmc_afi: (value) => /^[01]$/.test(value),
  tmc_scope: (value) => /^[INRU]{1,4}$/.test(value) && new Set(value).size === value.length,
  tmc_gap: (value) => ["3", "5", "8", "11"].includes(value),
  tmc_repeat: (value) => whole(value, 1, 3),
  tmc_provider: (value) => [...value].length <= 8,
};

const ewsKey: Record<string, (value: string) => boolean> = {
  ews: (value) => /^[01]$/.test(value),
  ews_id: (value) => value === "" || /^[0-9A-F]{3}$/.test(value),
  ews_alarm: (value) => value === "off" || value === "test" || value === "alarm",
  ews_max_min: (value) => whole(value, 0, EWS_MAX_MINUTES),
};

/** The traffic and warning keys of a settings text, or the code of what is wrong with them. */
export function readAlertKeys(settings: string): AlertKeys | { error: AlertError } {
  const seen = new Map<string, string>();
  let tmcMessages = 0;
  let ewsMessages = 0;
  for (const line of lines(settings)) {
    const key = keyOf(line);
    if (!isTmc(key) && !isEws(key)) continue;
    const value = line.slice(key.length + 1);
    if (key === "tmc_message") {
      tmcMessages += 1;
      if (tmcMessages > MAX_TMC_MESSAGES || !tmcMessage(value)) return { error: "tmc_message_invalid" };
    } else if (key === "ews_message") {
      ewsMessages += 1;
      if (ewsMessages > MAX_EWS_MESSAGES || !/^(0[0-9A-F]|1[0-9A-F]):[0-9A-F]{4}:[0-9A-F]{4}$/.test(value)) return { error: "ews_invalid" };
    } else {
      const table = isTmc(key) ? tmcKey : ewsKey;
      if (seen.has(key) || !Object.hasOwn(table, key) || !table[key](value)) return { error: isTmc(key) ? "tmc_invalid" : "ews_invalid" };
      seen.set(key, value);
    }
  }
  const tmc = seen.get("tmc") === "1";
  const ews = seen.get("ews") === "1";
  const alarm = (seen.get("ews_alarm") as AlarmValue | undefined) ?? null;
  if (tmc && Number(seen.get("tmc_ltn") ?? "0") === 0) return { error: "tmc_invalid" };
  // An alarm without `ews=1` has no effect on the node: whoever sends it would believe it is on air.
  if (!ews && (alarm === "test" || alarm === "alarm")) return { error: "ews_invalid" };
  return { tmc, ews, alarm, maxMinutes: Number(seen.get("ews_max_min") ?? EWS_DEFAULT_MINUTES) };
}

/** The same settings with the alarm off. */
export function withAlarmOff(settings: string): string {
  return lines(settings).map((line) => (keyOf(line) === "ews_alarm" ? "ews_alarm=off" : line)).join("\n");
}

/** What the server composes by itself: never an alarm, and no keys of what is switched off. */
export function forLive(settings: string, allowed: { tmc: boolean; ews: boolean }): string {
  return lines(settings)
    .filter((line) => {
      const key = keyOf(line);
      if (isTmc(key)) return allowed.tmc;
      if (isEws(key)) return allowed.ews && key !== "ews_alarm";
      return true;
    })
    .join("\n");
}
