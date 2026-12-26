// NEXUSWAVE-SERVER - the languages of a station in the live RDS.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { test } from "node:test";
import { toRds } from "../src/rds/charset";
import { emptyProgramme, LANGUAGES, parseProgramme } from "../src/rds/model";
import { fill } from "../src/rds/templates";

const monday = new Date(2026, 2, 2, 9, 5);

test("every station language names a day in characters of RDS and is accepted in a programme", () => {
  for (const language of LANGUAGES) {
    const day = fill("{weekday} {daymonth}", null, "", monday, language);
    assert.ok(day !== null && day.length > 3, language);
    assert.equal(day, toRds(day), language);
    assert.ok(parseProgramme({ ...emptyProgramme(), language }) !== null, language);
  }
  assert.equal(parseProgramme({ ...emptyProgramme(), language: "el" }), null);
});

test("a European language writes its own day and decimal comma", () => {
  assert.equal(fill("{weekday}", null, "", monday, "nl"), "MAANDAG");
  assert.equal(fill("{freq}", null, "", monday, "pl", 98.5), "98,5");
  assert.equal(fill("{weekday}", null, "", monday, "pl"), "PONIEDZIALEK");
  assert.equal(toRds("\u0141\u00f3d\u017a"), "L\u00f3d\u017a");
});
