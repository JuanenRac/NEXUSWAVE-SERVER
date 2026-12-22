// NEXUSWAVE-SERVER - recovery codes of the second factor: shown once, kept as digests, good once, renewable and limited.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { newRecoveryCodes, recoveryCode } from "../src/accounts/recovery";
import { codeAt } from "../src/accounts/totp";
import { parseBackupUsers, Users } from "../src/accounts/users";
import { DataDir } from "../src/storage";

/** Made up for each run: no password is written anywhere. */
const PASSWORD = randomUUID();
const folder = (): Promise<string> => mkdtemp(join(tmpdir(), "nexuswave-recovery-"));

async function withSecondFactor() {
  const path = await folder();
  const users = await Users.open(await DataDir.open(path));
  await users.add("eva", PASSWORD, "admin");
  const user = users.get("eva")!;
  const secret = await users.startTotp(user);
  const now = Date.now();
  const codes = (await users.confirmTotp(user, codeAt(secret, Math.floor(now / 30_000)), now))!;
  return { path, users, user, codes };
}

test("a recovery code is read with or without hyphens and nothing else is one", () => {
  const codes = newRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.match(codes[0], /^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
  assert.equal(recoveryCode(codes[0].toLowerCase().replace(/-/g, " ")), codes[0].replace(/-/g, ""));
  for (const other of ["123456", "", "AAAA-AAAA-AAAA-AAA1", "A".repeat(65)]) assert.equal(recoveryCode(other), null);
});

test("the codes are kept only as digests and each one works once, also after a restart", async () => {
  const { path, users, user, codes } = await withSecondFactor();
  assert.equal(codes.length, 10);
  const stored = await readFile(join(path, "users.json"), "utf8");
  for (const code of codes) assert.ok(!stored.includes(code) && !stored.includes(code.replace(/-/g, "")));

  const twice = await Promise.all([users.useRecovery(user, codes[0]), users.useRecovery(user, codes[0])]);
  assert.deepEqual(twice.sort(), [false, true]);
  const again = await Users.open(await DataDir.open(path));
  assert.equal(await again.useRecovery(again.get("eva")!, codes[0]), false);
  assert.equal(await again.useRecovery(again.get("eva")!, codes[1].toLowerCase()), true);
  assert.equal(again.recoveryLeft(again.get("eva")!), 8);
});

test("new codes replace the old ones and turning the factor off removes them", async () => {
  const { users, user, codes } = await withSecondFactor();
  const next = await users.renewRecovery(user);
  assert.equal(await users.useRecovery(user, codes[0]), false);
  assert.equal(await users.useRecovery(user, next[0]), true);
  await users.stopTotp(user);
  assert.equal(users.recoveryLeft(user), 0);
  assert.equal(await users.useRecovery(user, next[1]), false);
  assert.equal(users.export()[0].recovery, undefined);
});

test("a backup carries the digests and a damaged list is refused", async () => {
  const { users, codes } = await withSecondFactor();
  const exported = users.export();
  const other = await Users.open(await DataDir.open(await folder()));
  await other.replace(parseBackupUsers(exported)!);
  assert.equal(await other.useRecovery(other.get("eva")!, codes[2]), true);
  assert.equal(parseBackupUsers([{ ...exported[0], recovery: ["not a digest"] }]), null);
});
