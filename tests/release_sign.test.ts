// NEXUSWAVE-SERVER - the signing step of a release, over temporary folders with a throwaway key; no network, no gh.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseSignature, signedMessage } from "../src/maintenance/package";

const tool = join(import.meta.dirname, "..", "tools", "release_sign.mjs");
const sign = (...args: string[]) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8" });

async function built(root: string): Promise<string> {
  const folder = join(root, "build");
  await mkdir(folder);
  const files = { "nexuswave-server-1.2.3.tgz": "package", "nexuswave-deploy-1.2.3.tgz": "deploy" };
  let sums = "";
  for (const [name, data] of Object.entries(files)) {
    await writeFile(join(folder, name), data);
    sums += `${createHash("sha256").update(data).digest("hex")}  ${name}\n`;
  }
  await writeFile(join(folder, "SHA256SUMS"), sums);
  return folder;
}

test("a checked build is copied and its package signed; nothing is overwritten", async () => {
  const root = await mkdtemp(join(tmpdir(), "nx-sign-"));
  const folder = await built(root);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const key = join(root, "key.pem");
  await writeFile(key, privateKey.export({ type: "pkcs8", format: "pem" }));
  const out = join(root, "out");
  const args = ["--component", "server", "--folder", folder, "--key", key, "--out", out];
  const done = sign(...args);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /SIGNING=PASS/);
  const deploy = JSON.parse(await readFile(join(out, "nexuswave-deploy-1.2.3.tgz.sig.json"), "utf8")) as { component: string; sha256: string; signature: string };
  assert.equal(deploy.component, "deploy");
  assert.ok(verify(null, Buffer.from(`nexuswave-pkg/1|deploy|1.2.3|${deploy.sha256}`), publicKey, Buffer.from(deploy.signature, "hex")));
  const signature = parseSignature(await readFile(join(out, "nexuswave-server-1.2.3.tgz.sig.json"), "utf8"));
  assert.ok(verify(null, signedMessage("server", "1.2.3", signature.sha256), publicKey, Buffer.from(signature.signature, "hex")));
  assert.match(sign(...args).stderr, /not overwritten/);
});

test("a build whose bytes changed, or a key inside a repository, is refused", async () => {
  const root = await mkdtemp(join(tmpdir(), "nx-sign-"));
  const folder = await built(root);
  const key = join(root, "key.pem");
  await writeFile(key, generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }));
  const out = join(root, "out");
  await writeFile(join(folder, "nexuswave-server-1.2.3.tgz"), "changed");
  assert.match(sign("--component", "server", "--folder", folder, "--key", key, "--out", out).stderr, /does not match/);
  assert.ok(!existsSync(out));
  await mkdir(join(root, ".git"));
  assert.match(sign("--component", "server", "--folder", folder, "--key", key, "--out", out).stderr, /inside a git repository/);
});
