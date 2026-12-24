// NEXUSWAVE-SERVER - the turns of the RadioTexts of the list.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { type Programme, type Rotation, type Value } from "./model";
import { fill, stationName } from "./templates";
import { isOn } from "./timetable";

// About a quarter of the 11.4 groups of each second carry the RadioText, four characters each.
const TEXT_GROUPS_PER_S = 2.85;
const segments = (text: string): number => Math.min(16, Math.ceil(([...text].length + 1) / 4));
// And about one and a half complete names are sent each second.
export const NAMES_PER_S = 1.4;

/** Seconds a RadioText of the rotation stays; for a count it is an estimate, since the node is what transmits. */
export const turnSeconds = (item: Rotation, text: string): number =>
  item.by === "time" ? item.amount : Math.max(5, Math.ceil((item.amount * segments(text)) / TEXT_GROUPS_PER_S));

const inWindow = (item: Rotation, now: Date): boolean =>
  isOn({ from: item.from ?? "00:00", to: item.to ?? "00:00", days: [], date_from: item.date_from, date_to: item.date_to }, now);

export interface Turn {
  /** The slot whose list it counts; empty: the default content. */
  set: string;
  index: number;
  round: number;
  since: number;
}

export interface OnTurn {
  turn: Turn;
  text: string;
  tags: Value | null;
  left_s: number;
  /** Transmissions left, for a turn that is counted; otherwise null. */
  left_count: number | null;
}

/**
 * Which RadioText of the list is on turn. The one on air stays until its time is over; then the next one that is enabled,
 * valid now, due in this round and has something to say takes its place. Null when none can.
 */
export function rotate(programme: Programme, previous: Turn | null, live: { text: string; value: Value | null } | null, now: Date): OnTurn | null {
  const list = programme.radiotext;
  const name = stationName(programme.settings);
  const textOf = (item: Rotation): string | null => {
    if (!item.enabled || !inWindow(item, now)) return null;
    if (item.text.includes("{now}") && live === null) return null;
    const text = fill(item.text.split("{now}").join(live?.text ?? ""), null, name, now, programme.language, programme.off.includes("frequency") ? null : programme.frequency_mhz, !programme.off.includes("clock"));
    return text === null ? null : [...text].slice(0, 64).join("").trim();
  };
  const on = (turn: Turn, item: Rotation, text: string): OnTurn => {
    const left = Math.max(0, turnSeconds(item, text) - (now.getTime() - turn.since) / 1000);
    const count = item.by === "count" ? Math.round((left * TEXT_GROUPS_PER_S) / segments(text)) : null;
    return { turn, text, tags: item.text.includes("{now}") ? (live?.value ?? null) : null, left_s: Math.ceil(left), left_count: count };
  };
  const current = previous === null ? undefined : list[previous.index];
  if (previous !== null && current !== undefined) {
    const text = textOf(current);
    if (text !== null && now.getTime() - previous.since < turnSeconds(current, text) * 1000) return on(previous, current, text);
  }
  let index = previous?.index ?? -1;
  let round = previous?.round ?? 0;
  // Ten rounds are enough for the one that takes the fewest turns.
  for (let tried = 0; tried < list.length * 11; tried += 1) {
    index += 1;
    if (index >= list.length) {
      index = 0;
      round += 1;
    }
    const item = list[index];
    if (previous === null && tried < list.length) round = 0;
    if (round % item.every !== 0) continue;
    const text = textOf(item);
    if (text !== null) return on({ set: previous?.set ?? "", index, round, since: now.getTime() }, item, text);
  }
  return null;
}
