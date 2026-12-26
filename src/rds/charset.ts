// NEXUSWAVE-SERVER - the basic RDS character set (IEC 62106, code table E.1), the same as the node's and Studio's.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

// Characters of the codes 0x80 to 0xFE, sixteen to a line.
const UPPER =
  "áàéèíìóòúùÑÇŞß¡Ĳ" +
  "âäêëîïôöûüñçşǧıĳ" +
  "ªα©‰Ǧěňőπ€£$←↑→↓" +
  "º¹²³±İńűµ¿÷°¼½¾§" +
  "ÁÀÉÈÍÌÓÒÚÙŘČŠŽÐĿ" +
  "ÂÄÊËÎÏÔÖÛÜřčšžđŀ" +
  "ÃÅÆŒŷÝÕØÞŊŔĆŚŹŦð" +
  "ãåæœŵýõøþŋŕćśźŧ";
// Below 0x80 the table is ASCII except at four positions.
const LOWER: Record<number, string> = { 0x24: "¤", 0x5e: "―", 0x60: "‖", 0x7e: "¯" };

const characters = new Set<string>();
for (let code = 0x20; code < 0x7f; code += 1) characters.add(LOWER[code] ?? String.fromCharCode(code));
for (const character of UPPER) characters.add(character);
characters.add("β");

const SIMILAR: Record<string, string> = {
  "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-", "\u2026": "...", "\u00a0": " ",
  // Letters with a stroke have no accent to take off.
  "\u0142": "l", "\u0141": "L",
};

/**
 * A text from outside as a receiver can show it: a character that is not in the table is replaced by one that looks like it
 * (the letter without its accent) or left out. Control characters become spaces and runs of spaces become one.
 */
export function toRds(text: string): string {
  let result = "";
  for (const character of text.normalize("NFC").replace(/\p{Cc}/gu, " ")) {
    if (characters.has(character)) {
      result += character;
      continue;
    }
    const plain = SIMILAR[character] ?? character.normalize("NFKD").replace(/\p{M}/gu, "");
    for (const part of plain) if (characters.has(part)) result += part;
  }
  return result.replace(/ {2,}/g, " ").trim();
}
