// NEXUSWAVE-SERVER - deploy/update.py runs an installer only when it is signed with the key of the releases.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const deploy = join(import.meta.dirname, "..", "deploy");
const python = ["python3", "python"].find((name) => spawnSync(name, ["-c", "import sys; sys.exit(sys.version_info < (3, 10))"]).status === 0);
const openssl = spawnSync("openssl", ["version"]).status === 0;

test("the installer is taken only with a signature that holds", { skip: python === undefined || !openssl ? "needs python 3 and openssl" : false }, async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "nexuswave-installer-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const archive = join(folder, "nexuswave-deploy-1.2.3.tgz");
  await writeFile(archive, "installer");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const hex = Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url").toString("hex");
  const sha256 = createHash("sha256").update("installer").digest("hex");
  const signature = async (component: string, version: string) => {
    const file = join(folder, "signature.json");
    const value = sign(null, Buffer.from(`nexuswave-pkg/1|${component}|${version}|${sha256}`), privateKey).toString("hex");
    await writeFile(file, JSON.stringify({ schema: "nexuswave-update/1", component, version, sha256, signature: value }));
    return file;
  };
  const check = (file: string, key = hex) => spawnSync(python as string, ["-I", "-c", [
    "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); import update",
    "try: update.check_installer(Path(sys.argv[2]), Path(sys.argv[3]) if sys.argv[3] else None, '1.2.3', sys.argv[4])",
    "except update.Stop as error: print(error); sys.exit(3)",
  ].join("\n"), deploy, archive, file, key], { encoding: "utf8" });

  const good = check(await signature("deploy", "1.2.3"));
  assert.equal(good.status, 0, good.stdout + good.stderr);
  const other = Buffer.from(generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x as string, "base64url").toString("hex");
  assert.equal(check(await signature("deploy", "1.2.3"), other).status, 3);
  assert.equal(check(await signature("server", "1.2.3")).status, 3);
  assert.equal(check(await signature("deploy", "1.2.2")).status, 3);
  assert.match(check("").stdout, /is not signed/);
  await writeFile(archive, "changed");
  assert.equal(check(await signature("deploy", "1.2.3")).status, 3);
});
