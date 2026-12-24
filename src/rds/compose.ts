// NEXUSWAVE-SERVER - the settings a node should have at a moment. Only the name, the RadioText and its tags are rewritten, and
// the flags and the type when a time slot says so.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { type Composed, type Programme, type Slot, type Source, type Value } from "./model";
import { aligned, fill, packWords, stationName } from "./templates";
import { activeSlot, isOn } from "./timetable";
import { NAMES_PER_S, type OnTurn, rotate, type Turn } from "./rotation";

const PS_KEYS = /^(ps|ps_mode|ps_frame|scroll_text)=/;
const RT_KEYS = /^(radiotext|rtplus_title|rtplus_artist)=/;

/** The settings with the name or the RadioText replaced. The new lines go before the other networks. */
function rewrite(settings: string, ps: { text: string; repeat: number }[] | null, radiotext: string | null, tags: Value | null, slot: Slot | null): string {
  const lines = settings.split("\n").map((line) => line.replace(/\r$/, "")).filter((line) => line !== "");
  const kept = lines.slice(1).filter((line) => !(ps !== null && PS_KEYS.test(line)) && !(radiotext !== null && RT_KEYS.test(line)));
  const flags: [string, string][] = [];
  if (slot?.pty !== undefined) flags.push(["pty", String(slot.pty)]);
  if (slot?.tp !== undefined) flags.push(["tp", slot.tp ? "1" : "0"]);
  if (slot?.ta !== undefined) flags.push(["ta", slot.ta ? "1" : "0"]);
  // A slot that says there are no traffic announcements also ends one of the settings.
  else if (slot?.tp === false) flags.push(["ta", "0"]);
  const own = (line: string): boolean => flags.some(([key]) => line.startsWith(`${key}=`));
  const added: string[] = flags.map(([key, value]) => `${key}=${value}`);
  if (ps !== null) {
    if (ps.length === 1) added.push(`ps=${ps[0].text}`, "ps_mode=static", "scroll_text=");
    else added.push("ps=", "ps_mode=frames", "scroll_text=", ...ps.slice(0, 40).map((frame) => `ps_frame=${frame.repeat}:${frame.text}`));
  }
  if (radiotext !== null) {
    added.push(`radiotext=${radiotext}`);
    const title = tags?.title ?? "";
    const artist = tags?.artist ?? "";
    const titled = title !== "" && radiotext.includes(title);
    if (titled) added.push(`rtplus_title=${title}`);
    if (artist !== "" && radiotext.includes(artist) && (!titled || [...artist].length <= 32)) added.push(`rtplus_artist=${artist}`);
  }
  return `${[lines[0], ...added, ...kept.filter((line) => !own(line))].join("\n")}\n`;
}

export interface Fresh {
  source: Source;
  value: Value;
}

/**
 * What the node should have at a moment: a message by the clock comes first, then the source of highest priority (a lower
 * number) that has something current, then its fallback, and otherwise the settings as written. With a list of names or of
 * RadioTexts it is the list that speaks, and `{now}` in it is what the sources give. `previous` is the turn of the list of
 * RadioTexts until now.
 */
export function compose(programme: Programme, fresh: Fresh[], now: Date, previous: Turn | null = null): Composed {
  const name = stationName(programme.settings);
  const slot = activeSlot(programme, now);
  const chosen: Programme = slot === null ? programme : { ...programme, ps: slot.ps, radiotext: slot.radiotext, sources: programme.sources.filter((source) => slot.sources.includes(source.id)) };
  // What is switched off is kept in the programme and not used.
  const off = new Set(programme.off);
  const content: Programme = {
    ...chosen,
    ps: off.has("ps") ? [] : chosen.ps.filter((entry) => entry.enabled),
    radiotext: off.has("radiotext") ? [] : chosen.radiotext,
    sources: off.has("sources") ? [] : chosen.sources.filter((source) => source.enabled),
    replace: off.has("replace") ? [] : chosen.replace,
  };
  const set = slot?.name ?? "";
  const byPriority = [...content.sources].sort((a, b) => a.priority - b.priority);
  const valueOf = (source: Source): Value | null => fresh.find((entry) => entry.source.id === source.id)?.value ?? null;
  const active = off.has("interrupts") ? undefined : programme.interrupts.find((interrupt) => interrupt.enabled && isOn(interrupt, now));

  const pick = (which: "ps_template" | "rt_template"): { text: string; value: Value | null } | null => {
    for (const source of byPriority) {
      const template = source[which];
      if (template === undefined || template === "") continue;
      const value = valueOf(source);
      const text = value === null ? null : fill(template, value, name, now, programme.language, programme.off.includes("frequency") ? null : programme.frequency_mhz, !programme.off.includes("clock"));
      if (text !== null) return { text, value };
    }
    const spare = byPriority.find((source) => source[which] && source.fallback);
    const text = spare?.fallback ? fill(spare.fallback, null, name, now, programme.language, programme.off.includes("frequency") ? null : programme.frequency_mhz, !programme.off.includes("clock")) : null;
    return text === null ? null : { text, value: null };
  };

  // A name of eight characters or less goes as it is; a longer one, in blocks of words of about three seconds each: a
  // receiver needs the whole name twice before it shows it.
  const framed = (text: string): { text: string; repeat: number }[] =>
    ([...text].length <= 8 ? [text] : packWords(text)).slice(0, 40).map((block) => ({ text: block, repeat: 4 }));
  let ps: { text: string; repeat: number }[] | null = null;
  if (active?.ps) {
    const text = fill(active.ps, null, name, now, programme.language, programme.off.includes("frequency") ? null : programme.frequency_mhz, !programme.off.includes("clock"));
    ps = text === null ? null : framed(text);
  } else {
    const live = pick("ps_template");
    const listed = content.ps.flatMap((entry) => {
      if (entry.text.includes("{now}") && live === null) return [];
      const text = fill(entry.text.split("{now}").join(live?.text ?? ""), null, name, now, programme.language, programme.off.includes("frequency") ? null : programme.frequency_mhz, !programme.off.includes("clock"));
      return text === null ? [] : [{ text: aligned(text, entry.align), repeat: Math.max(2, Math.min(99, Math.round(entry.seconds * NAMES_PER_S))) }];
    });
    ps = listed.length > 0 ? listed : live === null ? null : framed(live.text);
  }

  let choice: { text: string; value: Value | null } | null = null;
  let turn: OnTurn | null = null;
  if (active?.radiotext) choice = { text: fill(active.radiotext, null, name, now, programme.language, programme.off.includes("frequency") ? null : programme.frequency_mhz, !programme.off.includes("clock")) ?? "", value: null };
  else {
    const live = pick("rt_template");
    turn = rotate(content, previous?.set === set ? previous : null, live, now);
    if (turn !== null) turn.turn.set = set;
    choice = turn === null ? live : { text: turn.text, value: turn.tags };
  }
  const radiotext = choice === null || choice.text === "" ? null : [...choice.text].slice(0, 64).join("").trim();

  const flagged = slot !== null && [slot.pty, slot.tp, slot.ta].some((flag) => flag !== undefined);
  const settings = ps === null && radiotext === null && !flagged ? programme.settings : rewrite(programme.settings, ps, radiotext, choice?.value ?? null, slot);
  return { settings, ps: ps === null ? null : ps.map((frame) => frame.text), radiotext, turn, slot: slot?.name ?? null };
}
