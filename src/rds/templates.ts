// NEXUSWAVE-SERVER - texts of the live RDS: placeholders, blocks of eight characters and the rules applied to a value.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { toRds } from "./charset";
import { type Language, type NameFrame, type Programme, type Source, type TextCase, type Value } from "./model";

export const pad = (value: number): string => String(value).padStart(2, "0");

/** The name of the station of some settings: the long one, or the eight characters. */
export function stationName(settings: string): string {
  const of = (key: string): string => settings.split("\n").find((line) => line.startsWith(`${key}=`))?.slice(key.length + 1).replace(/\r$/, "") ?? "";
  return of("long_ps") || of("ps").trim();
}

/** Words packed into blocks of at most eight characters; a longer word is cut into pieces. */
export function packWords(text: string): string[] {
  const blocks: string[] = [];
  let open = false;
  for (const word of text.split(" ").filter((part) => part !== "")) {
    const letters = [...word];
    const last = blocks.at(-1);
    if (open && last !== undefined && [...last].length + 1 + letters.length <= 8) {
      blocks[blocks.length - 1] = `${last} ${word}`;
      continue;
    }
    for (let at = 0; at < letters.length; at += 8) blocks.push(letters.slice(at, at + 8).join(""));
    open = letters.length <= 8;
  }
  return blocks;
}

// A clock that was never set starts long before this; what needs the time is then left out.
export const clockKnown = (now: Date): boolean => now.getFullYear() >= 2025;

const PLACEHOLDER = /\{(artist|title|text|name|date|time|hhmm|weekday|wd|daymonth|freq|freq_fm|fm_freq|freqfm|freq_mhz)\}/g;
const TIMED: ReadonlySet<string> = new Set(["date", "time", "hhmm", "weekday", "wd", "daymonth"]);

/** A part of a date in the language of the station. Japanese and Chinese are not in the characters of RDS: English then. */
export function word(now: Date, language: Language, options: Intl.DateTimeFormatOptions): string {
  const locale = language === "ja" || language === "zh" ? "en" : language;
  return new Intl.DateTimeFormat(locale, options).format(now).replace(/\./g, "").toUpperCase();
}

/**
 * A template with its placeholders. Null when it names something of a source and nothing of the source is there, so that
 * " - " alone is never sent, and when it names the time and the clock is not set. {date}, {time} ({hhmm}), {weekday},
 * {wd} (short) and {daymonth} are of the clock of the server; {name} is the station's.
 */
export function fill(template: string, value: Value | null, name: string, now: Date, language: Language = "en", frequency: number | null = null, clock = true): string | null {
  const used = [...template.matchAll(PLACEHOLDER)].map((found) => found[1]);
  const fromSource = used.filter((key) => key === "artist" || key === "title" || key === "text") as (keyof Value)[];
  if (fromSource.length > 0 && !fromSource.some((key) => value !== null && value[key] !== "")) return null;
  if ((!clock || !clockKnown(now)) && used.some((key) => TIMED.has(key))) return null;
  if (frequency === null && used.some((key) => key.includes("freq"))) return null;
  const filled = template.replace(PLACEHOLDER, (_all, key: string) => {
    if (key === "name") return name;
    if (key === "date") return `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
    if (key === "time" || key === "hhmm") return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    if (key === "weekday") return word(now, language, { weekday: "long" });
    if (key === "wd") return word(now, language, { weekday: "short" });
    if (key === "daymonth") return `${now.getDate()} ${word(now, language, { month: "short" })}`;
    if (key.includes("freq")) {
      // The decimal mark of the language of the station.
      const number = (frequency as number).toFixed(1).replace(".", language === "en" || language === "ja" || language === "zh" ? "." : ",");
      if (key === "freq_fm") return `${number} FM`;
      if (key === "fm_freq") return `FM ${number}`;
      if (key === "freqfm") return `${number}FM`;
      return key === "freq_mhz" ? `${number}MHZ` : number;
    }
    return value?.[key as keyof Value] ?? "";
  });
  const clean = toRds(filled).replace(/^[-:|/ ]+|[-:|/ ]+$/g, "");
  return clean === "" ? null : clean;
}

/** A name of the list in its eight places. What does not fit is cut. */
export function aligned(text: string, align: NameFrame["align"]): string {
  const letters = [...text].slice(0, 8).join("").trim();
  const free = 8 - [...letters].length;
  const before = align === "left" ? 0 : align === "right" ? free : Math.floor(free / 2);
  return `${" ".repeat(before)}${letters}`;
}

const cased = (text: string, how: TextCase): string => {
  if (how === "upper") return toRds(text.toUpperCase());
  if (how === "title") return text.toLowerCase().replace(/(^|[\s(\-./])(\p{L})/gu, (_all, before: string, letter: string) => `${before}${letter.toUpperCase()}`);
  return text;
};

/** The value of a source after the rules of the programme, or null when a blocked word is in it. */
export function clean(value: Value, source: Source, programme: Programme): Value | null {
  const words = source.blocked.map((word) => word.toLowerCase());
  const all = `${value.artist}\n${value.title}\n${value.text}`.toLowerCase();
  if (words.some((word) => all.includes(word))) return null;
  const one = (text: string): string => {
    let result = text;
    for (const rule of programme.replace) result = result.split(rule.find).join(rule.with);
    return cased(toRds(result), programme.text_case).slice(0, 128);
  };
  return { artist: one(value.artist), title: one(value.title), text: one(value.text) };
}
