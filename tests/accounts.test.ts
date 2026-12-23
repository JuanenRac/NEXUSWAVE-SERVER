// NEXUSWAVE-SERVER - accounts, roles, the second factor, the audit log, backup and restore, and what survives a restart.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ReadGuard } from "../src/access";
import { sealBackup } from "../src/accounts/crypto";
import { AuditLog } from "../src/accounts/audit";
import { signedIn, type Accounts } from "../src/accounts/guard";
import { newRecoveryCodes } from "../src/accounts/recovery";
import { Sessions } from "../src/accounts/sessions";
import { base32Decode, base32Encode, codeAt, matchCode } from "../src/accounts/totp";
import { Users } from "../src/accounts/users";
import { createApp } from "../src/app";
import { noChain } from "../src/chain";
import { loadConfig } from "../src/config";
import { FailureLimiter } from "../src/limiter";
import { NodeRegistry, parseNodes } from "../src/registry";
import { DataDir } from "../src/storage";

const word = "a".repeat(32);
const pass = "correct horse battery";

type Call = (method: string, path: string, auth?: string | null, data?: unknown) => Promise<{ status: number; body: any }>;

async function open(path: string): Promise<Accounts> {
  const folder = await DataDir.open(path);
  return { users: await Users.open(folder), sessions: new Sessions(), audit: new AuditLog(folder.file("audit.jsonl")) };
}

async function withServer(accounts: Accounts | undefined, work: (call: Call, registry: NodeRegistry) => Promise<void>, requireLogin = false) {
  const registry = new NodeRegistry();
  const reads = new ReadGuard(null, new FailureLimiter(), (header) => accounts !== undefined && signedIn(accounts, header) !== null, requireLogin);
  const updates = { adminToken: word, backend: null };
  const server = createApp(registry, null, undefined, noChain, undefined, reads, updates, accounts).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call: Call = async (method, path, auth = word, data) => {
    const headers: Record<string, string> = { connection: "close" };
    if (auth !== null) headers.authorization = `Bearer ${auth}`;
    if (data !== undefined) headers["content-type"] = "application/json";
    const reply = await fetch(base + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: reply.status, body: await reply.json() };
  };
  try {
    await work(call, registry);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const folder = (): Promise<string> => mkdtemp(join(tmpdir(), "nexuswave-data-"));
const login = async (call: Call, name: string, password = pass, code?: string) => call("POST", "/api/v1/login", null, { name, password, code });
const make = (call: Call, name: string, role: string, auth = word) => call("POST", "/api/v1/users", auth, { name, password: pass, role });

test("without a data folder there are no accounts", async () => {
  await withServer(undefined, async (call) => {
    assert.deepEqual((await login(call, "root")).body, { error: "no_storage" });
    assert.equal((await make(call, "root", "admin")).status, 503);
    assert.equal((await call("GET", "/api/v1/audit")).body.persistent, false);
  });
});

test("the first account is an administrator and passwords are never written in clear", async () => {
  const path = await folder();
  await withServer(await open(path), async (call) => {
    assert.deepEqual((await make(call, "eva", "observer")).body, { error: "last_admin" });
    assert.deepEqual((await call("POST", "/api/v1/users", word, { name: "root", password: "short", role: "admin" })).body, { error: "weak_password" });
    assert.equal((await make(call, "root", "admin")).status, 201);
    assert.deepEqual((await make(call, "root", "admin")).body, { error: "exists" });
    assert.equal((await login(call, "root", "a wrong password!")).status, 401);
    const session = (await login(call, "root")).body;
    assert.equal(session.role, "admin");
    assert.equal((await call("GET", "/api/v1/me", session.token)).body.name, "root");
    const list = (await call("GET", "/api/v1/users", session.token)).body.users;
    assert.deepEqual(Object.keys(list[0]).sort(), ["created", "name", "role", "totp"]);
    assert.deepEqual((await call("DELETE", "/api/v1/users/root", session.token)).body, { error: "last_admin" });
    assert.deepEqual((await call("PATCH", "/api/v1/users/root", session.token, { role: "observer" })).body, { error: "last_admin" });
    await call("POST", "/api/v1/logout", session.token);
    assert.equal((await call("GET", "/api/v1/me", session.token)).status, 401);
  });
  const users = await readFile(join(path, "users.json"), "utf8");
  assert.ok(!users.includes(pass));
  // The accounts are there after a restart.
  await withServer(await open(path), async (call) => assert.equal((await login(call, "root")).status, 200));
});

test("each role reaches what it may, and a change of role signs out", async () => {
  await withServer(await open(await folder()), async (call) => {
    for (const [name, role] of [["root", "admin"], ["tec", "technician"], ["ope", "operator"]]) await make(call, name, role);
    const token = async (name: string) => (await login(call, name)).body.token as string;
    const tec = await token("tec");
    const ope = await token("ope");
    assert.equal((await call("GET", "/api/v1/audit", tec)).status, 200);
    assert.equal((await call("GET", "/api/v1/update", tec)).status, 200);
    assert.equal((await call("POST", "/api/v1/update/apply", tec, {})).status, 403);
    assert.equal((await call("GET", "/api/v1/users", tec)).status, 403);
    assert.equal((await call("GET", "/api/v1/audit", ope)).status, 403);
    assert.equal((await call("GET", "/api/v1/users", "nothing")).status, 401);
    assert.equal((await call("PATCH", "/api/v1/users/tec", word, { role: "observer" })).status, 200);
    assert.equal((await call("GET", "/api/v1/me", tec)).status, 401);
    assert.equal((await call("DELETE", "/api/v1/users/ope")).status, 200);
    assert.equal((await call("GET", "/api/v1/me", ope)).status, 401);
    assert.equal((await call("DELETE", "/api/v1/users/ope")).status, 404);
  });
});

test("with a required login a read needs an account", async () => {
  await withServer(await open(await folder()), async (call) => {
    await make(call, "eva", "admin");
    assert.equal((await call("GET", "/api/v1/nodes", null)).status, 401);
    assert.equal((await call("GET", "/healthz", null)).status, 200);
    const { token } = (await login(call, "eva")).body;
    assert.equal((await call("GET", "/api/v1/nodes", token)).status, 200);
  }, true);
});

test("the codes are those of RFC 6238", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(base32Decode(secret).toString(), "12345678901234567890");
  assert.equal(codeAt(secret, 1), "287082");
  assert.equal(codeAt(secret, Math.floor(1111111109 / 30)), "081804");
  assert.equal(matchCode(secret, "287082", 59_000), 1);
  assert.equal(matchCode(secret, "287082", 59_000, 1), null);
  assert.equal(matchCode(secret, "287082", 200_000), null);
});

test("recovery codes are answered once, sign in once, are renewed with the password and limited", async () => {
  await withServer(await open(await folder()), async (call) => {
    await make(call, "root", "admin");
    const first = (await login(call, "root")).body;
    assert.deepEqual((await call("POST", "/api/v1/me/2fa/recovery", first.token, { password: pass })).body, { error: "not_on" });
    const { secret } = (await call("POST", "/api/v1/me/2fa", first.token, { password: pass })).body;
    const confirmed = await call("POST", "/api/v1/me/2fa/confirm", first.token, { code: codeAt(secret, Math.floor(Date.now() / 30_000)) });
    const codes = confirmed.body.recovery_codes as string[];
    assert.equal(codes.length, 10);
    const used = (await login(call, "root", pass, codes[0])).body;
    assert.equal(used.recovery_codes_left, 9);
    assert.equal((await login(call, "root", pass, codes[0])).status, 401, "already used");
    assert.equal((await call("GET", "/api/v1/me", used.token)).body.recovery_codes_left, 9);
    assert.equal((await call("POST", "/api/v1/me/2fa/recovery", used.token, { password: "a wrong password!" })).status, 403);
    const next = (await call("POST", "/api/v1/me/2fa/recovery", used.token, { password: pass })).body.recovery_codes as string[];
    assert.equal((await login(call, "root", pass, codes[1])).status, 401, "replaced");
    const audit = JSON.stringify((await call("GET", "/api/v1/audit", used.token)).body);
    assert.ok(audit.includes("recovery code used") && audit.includes("recovery codes renewed"));
    assert.ok(!audit.includes(codes[0]) && !audit.includes(next[0]));
    let last = 0;
    for (const wrong of newRecoveryCodes()) last = (await login(call, "root", pass, wrong)).status;
    assert.equal(last, 429);
    assert.equal((await login(call, "root", pass, next[0])).status, 429, "held back even with a good code");
  });
});

test("the second factor is off until a code confirms it, a code works once and the secret is sealed", async () => {
  const path = await folder();
  await withServer(await open(path), async (call) => {
    await make(call, "root", "admin");
    const first = (await login(call, "root")).body;
    assert.equal(first.totp, false);
    const { secret, uri } = (await call("POST", "/api/v1/me/2fa", first.token, { password: pass })).body;
    assert.ok(uri.includes(secret));
    assert.equal((await login(call, "root")).status, 200, "not confirmed: not asked");
    assert.equal((await call("POST", "/api/v1/me/2fa/confirm", first.token, { code: "nope" })).status, 400);
    const step = Math.floor(Date.now() / 30_000);
    assert.equal((await call("POST", "/api/v1/me/2fa/confirm", first.token, { code: codeAt(secret, step - 1) })).status, 200);
    assert.deepEqual((await login(call, "root")).body, { error: "code_required" });
    assert.equal((await login(call, "root", pass, codeAt(secret, step - 1))).status, 401, "already used");
    assert.equal((await login(call, "root", pass, codeAt(secret, step))).status, 200);
    assert.ok(!(await readFile(join(path, "users.json"), "utf8")).includes(secret));
    assert.equal((await call("PATCH", "/api/v1/users/root", word, { reset_2fa: true })).status, 200);
    assert.equal((await login(call, "root")).status, 200);
  });
});

test("the audit log stays on disk and holds no secret", async () => {
  const path = await folder();
  await withServer(await open(path), async (call) => {
    await make(call, "root", "admin");
    await login(call, "root", "wrong password here");
    await login(call, pass, pass);
    await login(call, "root");
    const { persistent, entries } = (await call("GET", "/api/v1/audit")).body;
    assert.equal(persistent, true);
    assert.deepEqual(entries.map((entry: any) => [entry.action, entry.actor, entry.status]), [
      ["login", "root", 200], ["login", null, 401], ["login", "root", 401], ["user add admin", "admin-token", 201],
    ]);
  });
  const text = await readFile(join(path, "audit.jsonl"), "utf8");
  assert.ok(!text.includes("password here") && !text.includes(pass) && !text.includes(word));
  assert.equal((await (await open(path)).audit.read(10)).length, 4);
});

test("a full audit file is rotated once and both are read", async () => {
  const path = await folder();
  const log = new AuditLog(join(path, "audit.jsonl"), 1);
  for (const status of [1, 2, 3]) log.write({ actor: null, address: "", action: "x", status });
  assert.deepEqual((await log.read(10)).map((entry) => entry.status), [3, 2]);
});

test("a backup restores the accounts and the nodes on another machine, and a bad one changes nothing", async () => {
  let backup: unknown;
  let secret = "";
  await withServer(await open(await folder()), async (call, registry) => {
    await make(call, "root", "admin");
    const { token } = (await login(call, "root")).body;
    secret = (await call("POST", "/api/v1/me/2fa", token, { password: pass })).body.secret;
    await call("POST", "/api/v1/me/2fa/confirm", token, { code: codeAt(secret, Math.floor(Date.now() / 30_000) - 1) });
    registry.replace([{ node_id: "mpx-1", last_seen_ms: 5, last_message: "state.heartbeat" }]);
    assert.equal((await call("POST", "/api/v1/backup", word, { passphrase: "short" })).status, 400);
    backup = (await call("POST", "/api/v1/backup", token, { passphrase: pass })).body;
    assert.ok(!JSON.stringify(backup).includes(secret) && !JSON.stringify(backup).includes("root"));
  });
  await withServer(await open(await folder()), async (call, registry) => {
    await make(call, "other", "admin");
    const { token } = (await login(call, "other")).body;
    const restore = (passphrase: string, confirm = "restore") => call("POST", "/api/v1/restore", token, { passphrase, backup, confirm });
    assert.deepEqual((await restore(pass, "no")).body, { error: "not_confirmed" });
    assert.deepEqual((await restore("another passphrase")).body, { error: "bad_backup" });
    assert.equal((await call("GET", "/api/v1/me", token)).status, 200);
    assert.deepEqual((await restore(pass)).body, { users: 1, nodes: 1 });
    assert.equal((await call("GET", "/api/v1/me", token)).status, 401);
    assert.equal(registry.snapshot()[0].node_id, "mpx-1");
    assert.equal((await login(call, "root", pass, codeAt(secret, Math.floor(Date.now() / 30_000)))).status, 200);
  });
});

test("a restore with automation data that is not valid changes nothing", async () => {
  await withServer(await open(await folder()), async (call, registry) => {
    await make(call, "root", "admin");
    const { token } = (await login(call, "root")).body;
    registry.replace([{ node_id: "mpx-1", last_seen_ms: 5, last_message: "state.heartbeat" }]);
    const content = { users: [], nodes: [], automation: { schedule: {}, override: null, events: [] } };
    const backup = await sealBackup(pass, content, "0.0.2", new Date(0));
    const reply = await call("POST", "/api/v1/restore", token, { passphrase: pass, backup, confirm: "restore" });
    assert.deepEqual(reply.body, { error: "bad_backup" });
    assert.equal(registry.snapshot().length, 1);
    assert.equal((await call("GET", "/api/v1/me", token)).status, 200);
  });
});

test("too many wrong passwords make the address wait", async () => {
  await withServer(await open(await folder()), async (call) => {
    await make(call, "root", "admin");
    for (let attempt = 0; attempt < 10; attempt++) assert.equal((await login(call, "root", "a wrong password!")).status, 401);
    assert.equal((await login(call, "root")).status, 429);
  });
});

test("sessions end when unused and at their longest", () => {
  let now = 0;
  const sessions = new Sessions(10, 25, () => now);
  const token = sessions.create("eva");
  for (now of [9, 18]) assert.equal(sessions.who(token), "eva");
  now = 26;
  assert.equal(sessions.who(token), null);
  const other = sessions.create("eva");
  now = 40;
  assert.equal(sessions.who(other), null);
});

test("a data file that cannot be read is an error, not an empty one, and stored nodes are checked", async () => {
  const path = await folder();
  await writeFile(join(path, "users.json"), "{");
  await assert.rejects(open(path), /users\.json/);
  assert.equal(parseNodes([{ node_id: "Bad Name", last_seen_ms: 1, last_message: "x" }]), null);
  assert.equal(parseNodes("no"), null);
});

test("the data folder comes from the settings or from systemd, and a required login needs it", () => {
  assert.equal(loadConfig({}).dataDir, null);
  assert.equal(loadConfig({ STATE_DIRECTORY: "/var/lib/nexuswave" }).dataDir, "/var/lib/nexuswave");
  assert.equal(loadConfig({ STATE_DIRECTORY: "/a", NEXUSWAVE_DATA_DIR: "/b" }).dataDir, "/b");
  assert.throws(() => loadConfig({ NEXUSWAVE_REQUIRE_LOGIN: "1" }), /NEXUSWAVE_DATA_DIR/);
  assert.equal(loadConfig({ NEXUSWAVE_HOST: "0.0.0.0", NEXUSWAVE_REQUIRE_LOGIN: "1", NEXUSWAVE_DATA_DIR: "/d" }).requireLogin, true);
});
