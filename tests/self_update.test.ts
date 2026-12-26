// NEXUSWAVE-SERVER - the maintenance helper taking its own new version: when it does, when it keeps the one that runs.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { promisify } from "node:util";
import { build } from "esbuild";
import { SELF_TEST_MARK, updateHelper } from "../src/maintenance/selfUpdate";
import { simulatedEngine } from "../src/update/simulator";

const run = promisify(execFile);
const trial = async (file: string) => (await run(process.execPath, [file, "--self-test"], { timeout: 30_000 })).stdout;
const good = (version: string) => `// ${version}\nconsole.log("${SELF_TEST_MARK}");\n`;

async function place(t: { after: (work: () => Promise<void>) => void }) {
  const folder = await mkdtemp(join(tmpdir(), "nexuswave-helper-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const installed = join(folder, "maintenance.mjs");
  await writeFile(installed, good("old"));
  return { folder, installed, candidate: join(folder, "candidate.mjs"), options: { installed, trial } };
}

test("a new helper that can start replaces the one that runs, which is kept", async (t) => {
  const { installed, candidate, options } = await place(t);
  assert.equal(await updateHelper(candidate, options), "not_carried");
  await writeFile(candidate, good("old"));
  assert.equal(await updateHelper(candidate, options), "same");
  await writeFile(candidate, good("new"));
  assert.equal(await updateHelper(candidate, options), "replaced");
  assert.equal(await readFile(installed, "utf8"), good("new"));
  assert.equal(await readFile(`${installed}.previous`, "utf8"), good("old"));
});

test("a helper of before the trial is never run, and one that cannot start is not taken", async (t) => {
  const { installed, candidate, options, folder } = await place(t);
  // An older helper would listen and undo jobs if it were run.
  await writeFile(candidate, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(join(folder, "ran"))}, "");\n`);
  assert.equal(await updateHelper(candidate, options), "cannot_try");
  assert.equal(existsSync(join(folder, "ran")), false);
  await writeFile(candidate, `import "nothing-of-this-name";\n// ${SELF_TEST_MARK}\n`);
  assert.equal(await updateHelper(candidate, options), "failed_trial");
  await writeFile(candidate, `process.exit(0);\n// ${SELF_TEST_MARK}\n`);
  assert.equal(await updateHelper(candidate, options), "failed_trial");
  assert.equal(await readFile(installed, "utf8"), good("old"));
});

test("the helper of this checkout, built, answers the trial without doing anything", { timeout: 60_000 }, async (t) => {
  const { folder } = await place(t);
  const built = join(folder, "built.mjs");
  await build({ entryPoints: [join(import.meta.dirname, "..", "src", "maintenance", "main.ts")], outfile: built, bundle: true, platform: "node", format: "esm", logLevel: "silent" });
  assert.equal((await trial(built)).trim(), SELF_TEST_MARK);
});

test("the helper is told when a job on the server ends well, and only then", async () => {
  const root = await mkdtemp(join(tmpdir(), "nexuswave-helper-engine-"));
  const changed: string[] = [];
  const { engine, release } = await simulatedEngine(root, { serverChanged: async (folder) => void changed.push(folder) });
  const install = async (component: "server" | "studio", version: string) => {
    const next = release(component, version);
    const staged = await engine.upload(component, next.signature, Readable.from([next.archive]));
    await engine.apply((staged.body as { plan: { id: string } }).plan.id, component);
    await engine.finished;
  };
  await install("studio", "0.0.3");
  assert.deepEqual(changed, []);
  await install("server", "0.0.3");
  assert.deepEqual(changed, [join(root, "server", "releases", "0.0.3")]);
  await rm(root, { recursive: true, force: true });
});
