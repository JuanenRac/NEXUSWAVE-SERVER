// NEXUSWAVE-SERVER - installing, refusing and going back, over temporary folders with throwaway keys and no network.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { Engine, newer, type EngineOptions } from "../src/maintenance/engine";
import { publicKeyFrom, readPackage, Rejected, sha256File } from "../src/maintenance/package";
import { releaseFiles, simulatedEngine, tgz } from "../src/update/simulator";

const machine = async (extra: Partial<EngineOptions> = {}) => {
  const root = await mkdtemp(join(tmpdir(), "nx-update-test-"));
  return { root, ...(await simulatedEngine(root, extra)) };
};
const stream = (data: Buffer) => Readable.from([data]);
const planId = (reply: { body: unknown }) => (reply.body as { plan: { id: string } }).plan.id;
const code = (reply: { body: unknown }) => (reply.body as { error: string }).error;
const job = async (engine: Engine) => ((await engine.status()).body as { job: { state: string; error: string | null; rolledBack: boolean } }).job;

test("a signed upload is checked first and installed only when asked, and can be undone", async () => {
  const { engine, release } = await machine();
  const next = release("server", "0.0.3");
  const staged = await engine.upload("server", next.signature, stream(next.archive));
  assert.equal(staged.status, 200);
  assert.equal(await engine.installed("server"), "0.0.1", "checking installs nothing");

  assert.equal(code(await engine.apply(planId(staged), "studio")), "not_confirmed");
  assert.equal((await engine.apply(planId(staged), "server")).status, 202);
  await engine.finished;
  assert.equal((await job(engine)).state, "done");
  assert.equal(await engine.installed("server"), "0.0.3");
  assert.equal(code(await engine.apply(planId(staged), "server")), "no_plan", "a plan is used once");

  assert.equal((await engine.rollback("server", "server")).status, 202);
  await engine.finished;
  assert.equal(await engine.installed("server"), "0.0.1");
  const history = ((await engine.status()).body as { history: { kind: string; result: string }[] }).history;
  assert.deepEqual(history.map((line) => [line.kind, line.result]), [["rollback", "done"], ["update", "done"]]);
});

test("the newest release of GitHub becomes a plan", async () => {
  const { engine } = await machine();
  const found = await engine.check("studio");
  assert.equal(found.status, 200);
  await engine.apply(planId(found), "studio");
  await engine.finished;
  assert.equal(await engine.installed("studio"), "0.0.2");
  assert.deepEqual((await engine.check("studio")).body, { upToDate: true, current: "0.0.2", latest: "0.0.2" });
});

test("what is not signed by the key, was changed, is old or is not what it says is refused and nothing changes", async () => {
  const { engine, release, root } = await machine();
  const good = release("server", "0.0.3");
  const refused = async (component: string, signature: string, archive: Buffer) => {
    const reply = await engine.upload(component, signature, stream(archive));
    assert.notEqual(reply.status, 200);
    return code(reply);
  };
  const other = await machine();
  assert.equal(await refused("server", other.release("server", "0.0.3").signature, other.release("server", "0.0.3").archive), "bad_signature");
  assert.equal(await refused("server", good.signature, Buffer.concat([good.archive, Buffer.from("x")])), "hash_mismatch");
  assert.equal(await refused("server", good.signature.replace('"0.0.3"', '"0.0.9"'), good.archive), "bad_signature");
  assert.equal(await refused("studio", good.signature, good.archive), "wrong_component");
  assert.equal(await refused("server", "{}", good.archive), "bad_signature_file");
  assert.equal(await refused("kernel", good.signature, good.archive), "unknown_component");
  const old = release("server", "0.0.1");
  assert.equal(await refused("server", old.signature, old.archive), "not_newer");
  const hollow = release("server", "0.0.3", { "package.json": "{}" });
  assert.equal(await refused("server", hollow.signature, hollow.archive), "wrong_content");
  const lying = release("server", "0.0.3", releaseFiles("server", "0.0.4"));
  assert.equal(await refused("server", lying.signature, lying.archive), "wrong_content");
  for (const name of ["../outside", "dist/../../outside", "/etc/passwd", "dist\\x", "etc/x"]) {
    const hostile = release("server", "0.0.3", { ...releaseFiles("server", "0.0.3"), [name]: "x" });
    assert.equal(await refused("server", hostile.signature, hostile.archive), "bad_package", name);
  }
  assert.equal(await engine.installed("server"), "0.0.1");
  assert.equal(existsSync(join(root, "server", "releases", "0.0.3")), false);
});

test("a link inside an archive and an archive that is not one are refused", () => {
  assert.throws(() => readPackage(Buffer.from("not a gzip")), Rejected);
  const link = Buffer.alloc(512);
  link.write("dist/link", 0);
  link.write("00000000000\0", 124);
  link.write("2", 156);
  assert.throws(() => readPackage(tgzRaw(link)), Rejected);
});

function tgzRaw(header: Buffer): Buffer {
  return gzipSync(Buffer.concat([header, Buffer.alloc(1024)]));
}

test("without a key nothing is accepted, and each source has its own switch", async () => {
  const locked = await machine({ key: null });
  const next = locked.release("server", "0.0.3");
  assert.equal(code(await locked.engine.upload("server", next.signature, stream(next.archive))), "no_key");

  const off = await machine({ sources: { github: false, package: false } });
  assert.equal(code(await off.engine.check("server")), "source_off");
  assert.equal(code(await off.engine.upload("server", next.signature, stream(next.archive))), "source_off");
});

test("a file over the limit is cut short", async () => {
  const { engine, release } = await machine({ maxBytes: 64 });
  const next = release("server", "0.0.3");
  assert.equal(code(await engine.upload("server", next.signature, stream(next.archive))), "too_large");
});

test("a new version that is not well is replaced by the one that was running", async () => {
  const restarts: string[] = [];
  let calls = 0;
  const { engine, release, root } = await machine({ restart: async (component) => void restarts.push(component), healthy: async () => ++calls > 1 });
  const next = release("server", "0.0.3");
  const staged = await engine.upload("server", next.signature, stream(next.archive));
  await engine.apply(planId(staged), "server");
  await engine.finished;
  assert.deepEqual(await job(engine).then((j) => [j.state, j.error, j.rolledBack]), ["failed", "unhealthy_rolled_back", true]);
  assert.equal(await engine.installed("server"), "0.0.1");
  assert.equal(restarts.length, 2);
  assert.equal(existsSync(join(root, "server", "releases", "0.0.3")), false);
});

test("a run cut in the middle is undone at the next start", async () => {
  const { engine, release, root } = await machine();
  const next = release("studio", "0.0.3");
  await engine.apply(planId(await engine.upload("studio", next.signature, stream(next.archive))), "studio");
  await engine.finished;
  await writeFile(join(root, "maintenance", "state", "pending.json"), JSON.stringify({ component: "studio", from: "0.0.1", to: "0.0.3" }));
  await engine.recover();
  assert.equal(await engine.installed("studio"), "0.0.1");
  assert.equal(existsSync(join(root, "maintenance", "state", "pending.json")), false);
});

test("there is nothing to go back to before the first update", async () => {
  const { engine } = await machine();
  assert.equal(code(await engine.rollback("server", "server")), "nothing_to_go_back_to");
});

test("versions are compared as numbers, and a key is 64 hexadecimal digits", async () => {
  assert.equal(newer("0.0.10", "0.0.9"), true);
  assert.equal(newer("0.0.9", "0.0.9"), false);
  assert.equal(newer("0.1.0", "1.0.0"), false);
  const hex = Buffer.from(generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x as string, "base64url").toString("hex");
  assert.notEqual(publicKeyFrom(hex), null);
  assert.equal(publicKeyFrom("abc"), null);
  assert.equal(publicKeyFrom(undefined), null);
  const file = join(await mkdtemp(join(tmpdir(), "nx-hash-")), "f");
  await writeFile(file, tgz({ "dist/index.html": "x" }));
  assert.match(await sha256File(file), /^[0-9a-f]{64}$/);
  assert.ok((await readFile(file)).length > 0);
});
