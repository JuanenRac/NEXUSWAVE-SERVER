// NEXUSWAVE-SERVER - live texts of the RDS of a node: what may be set and how a request or the file is judged.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { isRdsText } from "./rds";
import { word } from "./templates";
import { day } from "./timetable";
import { type OnTurn } from "./rotation";

/** An emergency alarm or test is started by a person only, never by texts the server composes. */
const STARTS_WARNING = /^ews_alarm=(test|alarm)\r?$/m;

export const SOURCE_TYPES = ["mqtt", "http", "webhook", "icy", "file"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export const TEXT_CASES = ["keep", "title", "upper"] as const;
export type TextCase = (typeof TEXT_CASES)[number];

/** The parts a person can switch off as a whole, keeping what they hold. */
export const FEATURES = ["ps", "radiotext", "sources", "interrupts", "slots", "replace", "clock", "frequency"] as const;
export type Feature = (typeof FEATURES)[number];

export interface Source {
  id: string;
  enabled: boolean;
  type: SourceType;
  priority: number;
  url?: string;
  topic?: string;
  file?: string;
  field?: string;
  ps_template?: string;
  rt_template?: string;
  refresh_s: number;
  max_age_s: number;
  fallback?: string;
  blocked: string[];
}

export interface Interrupt {
  enabled: boolean;
  from: string;
  to: string;
  days: number[];
  date_from?: string;
  date_to?: string;
  ps?: string;
  radiotext?: string;
}

/** One RadioText of the rotation. */
export interface Rotation {
  /** With placeholders; `{now}` is what the sources give at that moment. */
  text: string;
  /** How long it stays: seconds, or complete transmissions (their time is estimated). */
  by: "time" | "count";
  amount: number;
  /** It takes its turn once every this many rounds of the list. */
  every: number;
  enabled: boolean;
  date_from?: string;
  date_to?: string;
  from?: string;
  to?: string;
}

/** One name of the list of names (PS): eight characters after its placeholders are filled. */
export interface NameFrame {
  enabled: boolean;
  text: string;
  seconds: number;
  align: "left" | "center" | "right";
}

/** The languages of a station, as `station_languages.json` of NEXUSWAVE-CORE names them; not the languages of the screens. */
export const LANGUAGES = [
  "en", "es", "de", "fr", "it", "ja", "zh", "pt-PT", "ca", "eu", "gl", "nl", "da", "sv", "nb", "fi", "et", "lv", "lt", "pl", "cs", "sk", "sl", "hr", "hu", "ro",
] as const;
export type Language = (typeof LANGUAGES)[number];

/** The whole content of a time slot of the week. */
export interface Slot {
  name: string;
  enabled: boolean;
  days: number[];
  from: string;
  to: string;
  /** With a date the slot is an exception: it goes before the weekly ones. */
  date_from?: string;
  date_to?: string;
  /** A lower number goes first when two slots meet. */
  priority: number;
  ps: NameFrame[];
  radiotext: Rotation[];
  /** The sources in use during the slot. */
  sources: string[];
  pty?: number;
  tp?: boolean;
  ta?: boolean;
}

export interface Programme {
  enabled: boolean;
  off: Feature[];
  settings: string;
  radiotext: Rotation[];
  ps: NameFrame[];
  /** Language of the names of the days and months. */
  language: Language;
  /** The frequency on air, typed by a person: no node reports it. Null: what names it is left out. */
  frequency_mhz: number | null;
  slots: Slot[];
  /** A slot (empty: the default content) chosen by hand until a moment. */
  override: { slot: string; until_ms: number } | null;
  sources: Source[];
  interrupts: Interrupt[];
  text_case: TextCase;
  replace: { find: string; with: string }[];
  delay_s: number;
}

export interface Value {
  artist: string;
  title: string;
  text: string;
}

export interface Composed {
  settings: string;
  /** The names in turn, when something replaced the ones of the settings; otherwise null. */
  ps: string[] | null;
  radiotext: string | null;
  /** The RadioText of the list that is on turn, when it is the list that speaks. */
  turn: OnTurn | null;
  /** The slot that rules; null: the default content. */
  slot: string | null;
}

export const emptyProgramme = (): Programme => ({
  enabled: false, off: [], settings: "nexuswave-rds=1\n", radiotext: [], ps: [], language: "en", frequency_mhz: null, slots: [], override: null, sources: [], interrupts: [], text_case: "keep", replace: [], delay_s: 0,
});

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const only = (value: Json, keys: string[]): boolean => Object.keys(value).every((key) => keys.includes(key));
const whole = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const short = (value: unknown, max: number, min = 0): value is string => typeof value === "string" && value.length >= min && value.length <= max && !/\p{Cc}/u.test(value);
const optional = (value: unknown, max: number): boolean => value === undefined || short(value, max);
const items = (value: unknown, max: number): value is unknown[] => Array.isArray(value) && value.length <= max;

const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FIELD = /^[A-Za-z0-9_-]{1,32}(\.[A-Za-z0-9_-]{1,32}){0,7}$/;

/** Where each kind of source reads from. A webhook has nothing to set: the value is sent to the server. */
function placeValid(source: Json): boolean {
  const none = (...keys: string[]): boolean => keys.every((key) => source[key] === undefined);
  if (source.type === "mqtt") {
    const topic = source.topic;
    // Wildcards would read more than what was chosen, and the topics of this project are not texts.
    return none("url", "file") && short(topic, 128, 1) && !/[#+]/.test(topic) && !topic.startsWith("$") && !topic.startsWith("nexuswave/");
  }
  if (source.type === "http" || source.type === "icy") {
    if (!none("topic", "file") || !short(source.url, 512, 1) || !URL.canParse(source.url)) return false;
    const url = new URL(source.url);
    return (url.protocol === "https:" || url.protocol === "http:") && url.username === "" && url.password === "";
  }
  if (source.type === "file") return none("url", "topic") && short(source.file, 64, 1) && FILE_NAME.test(source.file);
  return source.type === "webhook" && none("url", "topic", "file");
}

export function parseSource(value: unknown): Source | null {
  if (!isObject(value) || !only(value, ["id", "enabled", "type", "priority", "url", "topic", "file", "field", "ps_template", "rt_template", "refresh_s", "max_age_s", "fallback", "blocked"])) return null;
  if (typeof value.enabled !== "boolean") return null;
  if (!short(value.id, 32, 1) || !SOURCE_ID.test(value.id) || !whole(value.priority, 0, 9) || !placeValid(value)) return null;
  if (!whole(value.refresh_s, 5, 3600) || !whole(value.max_age_s, 10, 86_400)) return null;
  if (value.field !== undefined && !(short(value.field, 128, 1) && FIELD.test(value.field))) return null;
  if (!optional(value.ps_template, 128) || !optional(value.rt_template, 128) || !optional(value.fallback, 64)) return null;
  if (!items(value.blocked, 32) || !value.blocked.every((word) => short(word, 32, 1))) return null;
  return value as unknown as Source;
}

function interruptValid(value: unknown): boolean {
  if (!isObject(value) || !only(value, ["enabled", "from", "to", "days", "date_from", "date_to", "ps", "radiotext"])) return false;
  if (typeof value.enabled !== "boolean") return false;
  if (!short(value.from, 5) || !CLOCK.test(value.from) || !short(value.to, 5) || !CLOCK.test(value.to)) return false;
  if (!items(value.days, 7) || !value.days.every((day) => whole(day, 0, 6))) return false;
  if ([value.date_from, value.date_to].some((date) => date !== undefined && !(short(date, 10) && DATE.test(date)))) return false;
  return optional(value.ps, 64) && optional(value.radiotext, 128) && Boolean(value.ps || value.radiotext);
}

function rotationValid(value: unknown): boolean {
  if (!isObject(value) || !only(value, ["text", "by", "amount", "every", "enabled", "date_from", "date_to", "from", "to"])) return false;
  if (!short(value.text, 128, 1) || typeof value.enabled !== "boolean" || !whole(value.every, 1, 10)) return false;
  if (value.by === "time" ? !whole(value.amount, 10, 3600) : value.by !== "count" || !whole(value.amount, 1, 100)) return false;
  if ([value.date_from, value.date_to].some((date) => date !== undefined && !(short(date, 10) && DATE.test(date)))) return false;
  if ((value.from === undefined) !== (value.to === undefined)) return false;
  return [value.from, value.to].every((clock) => clock === undefined || (short(clock, 5) && CLOCK.test(clock)));
}

const nameValid = (value: unknown): boolean =>
  isObject(value) && only(value, ["enabled", "text", "seconds", "align"]) && typeof value.enabled === "boolean" && short(value.text, 64, 1) && whole(value.seconds, 2, 60) &&
  (value.align === "left" || value.align === "center" || value.align === "right");

function slotValid(value: unknown): boolean {
  if (!isObject(value) || !only(value, ["name", "enabled", "days", "from", "to", "date_from", "date_to", "priority", "ps", "radiotext", "sources", "pty", "tp", "ta"])) return false;
  if (typeof value.enabled !== "boolean" || !short(value.name, 32, 1)) return false;
  if (!short(value.from, 5) || !CLOCK.test(value.from) || !short(value.to, 5) || !CLOCK.test(value.to)) return false;
  if (!items(value.days, 7) || !value.days.every((day) => whole(day, 0, 6)) || !whole(value.priority, 0, 9)) return false;
  if ([value.date_from, value.date_to].some((date) => date !== undefined && !(short(date, 10) && DATE.test(date)))) return false;
  if (!items(value.ps, 16) || !value.ps.every(nameValid) || !items(value.radiotext, 16) || !value.radiotext.every(rotationValid)) return false;
  if (!items(value.sources, 8) || !value.sources.every((id) => short(id, 32, 1))) return false;
  // The alarm type is not something a timetable chooses.
  if (value.pty !== undefined && !whole(value.pty, 0, 30)) return false;
  if ([value.tp, value.ta].some((flag) => flag !== undefined && typeof flag !== "boolean")) return false;
  return value.ta !== true || value.tp === true;
}

/** The programme of a request or of the file, or null when anything in it is not accepted. */
export function parseProgramme(value: unknown): Programme | null {
  if (!isObject(value) || !only(value, ["enabled", "settings", "radiotext", "sources", "interrupts", "text_case", "replace", "delay_s", "ps", "language", "frequency_mhz", "slots", "override", "off"])) return null;
  const { enabled, settings, radiotext, sources, interrupts, text_case, replace, delay_s } = value;
  if (typeof enabled !== "boolean" || !isRdsText(settings) || STARTS_WARNING.test(settings) || !(TEXT_CASES as readonly unknown[]).includes(text_case) || !whole(delay_s, 0, 60)) return null;
  if (!items(radiotext, 16) || !radiotext.every(rotationValid)) return null;
  if (!items(value.ps, 16) || !value.ps.every(nameValid) || !(LANGUAGES as readonly unknown[]).includes(value.language)) return null;
  if (!items(sources, 8) || !sources.every((source) => parseSource(source) !== null)) return null;
  if (new Set((sources as Source[]).map((source) => source.id)).size !== sources.length) return null;
  if (!items(interrupts, 16) || !interrupts.every(interruptValid)) return null;
  const { frequency_mhz: frequency, slots, override, off } = value;
  if (!items(off, FEATURES.length) || !off.every((feature) => (FEATURES as readonly unknown[]).includes(feature))) return null;
  if (frequency !== null && !(typeof frequency === "number" && frequency >= 87.5 && frequency <= 108)) return null;
  if (!items(slots, 32) || !slots.every(slotValid) || new Set((slots as Slot[]).map((slot) => slot.name)).size !== slots.length) return null;
  if (override !== null && !(isObject(override) && only(override, ["slot", "until_ms"]) && short(override.slot, 32) && whole(override.until_ms, 0, Number.MAX_SAFE_INTEGER))) return null;
  if (!items(replace, 32) || !replace.every((rule) => isObject(rule) && only(rule, ["find", "with"]) && short(rule.find, 64, 1) && short(rule.with, 64))) return null;
  return value as unknown as Programme;
}
