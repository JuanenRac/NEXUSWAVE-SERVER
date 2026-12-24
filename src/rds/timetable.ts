// NEXUSWAVE-SERVER - which time slot of the live RDS rules at a moment, which slots meet and when it changes next.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { type Interrupt, type Programme, type Slot } from "./model";
import { pad } from "./templates";

const minutes = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
export const day = (now: Date): string => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

/** Whether a message by the clock is on. One that passes midnight belongs to the day it began. */
export function isOn(interrupt: Pick<Interrupt, "from" | "to" | "days" | "date_from" | "date_to">, now: Date): boolean {
  const from = minutes(interrupt.from);
  const to = minutes(interrupt.to);
  const at = now.getHours() * 60 + now.getMinutes();
  const overnight = to <= from;
  if (!(overnight ? at >= from || at < to : at >= from && at < to)) return false;
  const began = new Date(now.getTime());
  if (overnight && at < to) began.setDate(began.getDate() - 1);
  if (interrupt.days.length > 0 && !interrupt.days.includes(began.getDay())) return false;
  return (interrupt.date_from === undefined || day(began) >= interrupt.date_from) && (interrupt.date_to === undefined || day(began) <= interrupt.date_to);
}

/** The slot that rules at a moment, or null for the default content. An exception by date goes before the week. */
export function activeSlot(programme: Programme, now: Date): Slot | null {
  if (programme.off.includes("slots")) return null;
  const { override } = programme;
  const slots = programme.slots.filter((slot) => slot.enabled);
  if (override !== null && now.getTime() < override.until_ms) return slots.find((slot) => slot.name === override.slot) ?? null;
  const dated = (slot: Slot): number => (slot.date_from === undefined && slot.date_to === undefined ? 1 : 0);
  return slots.filter((slot) => isOn(slot, now)).sort((a, b) => dated(a) - dated(b) || a.priority - b.priority)[0] ?? null;
}

/** Pairs of slots of the same kind and priority that meet at some time: the first of the list wins. */
export function conflicts(slots: Slot[]): [string, string][] {
  const found: [string, string][] = [];
  // The parts of a slot in the minutes of a week.
  const spans = (slot: Slot): [number, number][] => {
    const from = minutes(slot.from);
    const length = (minutes(slot.to) - from + 1440) % 1440 || 1440;
    return (slot.days.length > 0 ? slot.days : [0, 1, 2, 3, 4, 5, 6]).flatMap((weekday) => {
      const start = weekday * 1440 + from;
      const end = start + length;
      return end <= 10_080 ? [[start, end] as [number, number]] : [[start, 10_080] as [number, number], [0, end - 10_080] as [number, number]];
    });
  };
  const dated = (slot: Slot): boolean => slot.date_from !== undefined || slot.date_to !== undefined;
  const datesMeet = (a: Slot, b: Slot): boolean => (a.date_from ?? "0") <= (b.date_to ?? "9") && (b.date_from ?? "0") <= (a.date_to ?? "9");
  const on = slots.filter((slot) => slot.enabled);
  for (const [index, a] of on.entries()) {
    for (const b of on.slice(index + 1)) {
      if (a.priority !== b.priority || dated(a) !== dated(b) || !datesMeet(a, b)) continue;
      if (spans(a).some(([start, end]) => spans(b).some(([from, to]) => start < to && from < end))) found.push([a.name, b.name]);
    }
  }
  return found;
}

/** The next moment, within a week, at which another slot rules. */
export function nextChange(programme: Programme, now: Date): { at_ms: number; slot: string } | null {
  if (programme.slots.length === 0) return null;
  const current = activeSlot(programme, now)?.name ?? "";
  const moment = new Date(now.getTime());
  moment.setSeconds(0, 0);
  for (let minute = 1; minute <= 10_080; minute += 1) {
    moment.setTime(moment.getTime() + 60_000);
    const name = activeSlot(programme, moment)?.name ?? "";
    if (name !== current) return { at_ms: moment.getTime(), slot: name };
  }
  return null;
}
