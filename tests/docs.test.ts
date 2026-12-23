// NEXUSWAVE-SERVER - the documentation names every setting the programs read, and its links resolve.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const filesUnder = (folder: string): string[] =>
  readdirSync(join(root, folder), { recursive: true, encoding: "utf8" }).map((name) => join(folder, name));
const settingsOf = (text: string): string[] => [...text.matchAll(/NEXUSWAVE_[A-Z_]*[A-Z]/g)].map((match) => match[0]);

const used = new Set(filesUnder("src").filter((name) => name.endsWith(".ts")).flatMap((name) => settingsOf(read(name))));
const documents = filesUnder("docs").filter((name) => name.endsWith(".md"));

test("every setting read by a program is in the documentation", () => {
  const documented = new Set(documents.flatMap((name) => settingsOf(read(name))));
  assert.ok(used.size > 20);
  assert.deepEqual([...used].filter((name) => !documented.has(name)).sort(), []);
});

test("every setting of the server is in the table of the environment document", () => {
  const environment = read("docs/ENVIRONMENT.md");
  const missing = settingsOf(read("src/config.ts")).filter((name) => !environment.includes(`\`${name}\``));
  assert.deepEqual([...new Set(missing)], []);
});

test("every setting of the example file is read by a program", () => {
  const names = settingsOf(read(".env.example"));
  assert.deepEqual(names.filter((name) => !used.has(name)), []);
});

test("the links between documents resolve", () => {
  for (const name of documents) {
    for (const match of read(name).matchAll(/\]\(([^)#:]+)\)/g)) {
      assert.ok(existsSync(join(root, dirname(name), match[1])), `${name} -> ${match[1]}`);
    }
  }
});
