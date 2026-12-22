// NEXUSWAVE-SERVER - numeric settings are plain decimal digits, nothing that JavaScript would convert on its own.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config";

test("the port is plain decimal digits: blanks, hex, exponent, sign, infinity and NaN are refused", () => {
  for (const port of [" ", " 8080", "8080 ", "0x1F90", "1e4", "+80", "-0", "Infinity", "NaN", "08e1", "1_000", "٨٠"]) {
    assert.throws(() => loadConfig({ NEXUSWAVE_PORT: port }), /NEXUSWAVE_PORT/, JSON.stringify(port));
  }
  assert.equal(loadConfig({ NEXUSWAVE_PORT: "8080" }).port, 8080);
  assert.throws(() => loadConfig({ NEXUSWAVE_PORT: "0" }), /NEXUSWAVE_PORT/);
  assert.equal(loadConfig({ NEXUSWAVE_PORT: "65535" }).port, 65535);
  assert.throws(() => loadConfig({ NEXUSWAVE_PORT: "65536" }), /NEXUSWAVE_PORT/);
});

test("the stale time is plain decimal digits and keeps its bounds", () => {
  for (const value of [" ", " 5000", "5e3", "0x1388", "+5000", "Infinity", "NaN", "999", "3600001"]) {
    assert.throws(() => loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: value }), /CHAIN_STALE_MS/, JSON.stringify(value));
  }
  assert.equal(loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: "5000" }).chainStaleMs, 5000);
  assert.equal(loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: "1000" }).chainStaleMs, 1000);
  assert.equal(loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: "3600000" }).chainStaleMs, 3_600_000);
});
