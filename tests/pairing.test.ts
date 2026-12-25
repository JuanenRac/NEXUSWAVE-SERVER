// NEXUSWAVE-SERVER - pairing by QR and discovery: off from the factory, one use, kept, and only local askers.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config";
import { certificateFingerprint, cleanOrigin, PAIRING_CODES_MAX, PAIRING_CODE_TTL_MS, PairingControl, parseSwitches } from "../src/pairing/control";
import { DiscoveryResponder, localAddress, parseQuestion } from "../src/pairing/discovery";
import { DataDir } from "../src/storage";

test("both switches are off from the factory", async () => {
  const config = loadConfig({});
  assert.deepEqual([config.pairing, config.discovery, config.certFile], [false, false, null]);
  assert.equal(loadConfig({ NEXUSWAVE_PAIRING: "1" }).pairing, true);
  assert.throws(() => loadConfig({ NEXUSWAVE_DISCOVERY: "yes" }));
  const pairing = new PairingControl();
  assert.deepEqual(pairing.state, { pairing: false, discovery: false });
  assert.equal(await pairing.make("https://a.local", 0), null);
});

test("a code works once, ends in five minutes and goes with the switch", async () => {
  const pairing = new PairingControl({ defaults: { pairing: true, discovery: false } });
  const made = await pairing.make("https://a.local:18543", 0);
  assert.ok(made);
  assert.deepEqual(pairing.take(made.code, 1), { origin: "https://a.local:18543", certFingerprint: null });
  assert.equal(pairing.take(made.code, 2), null);
  const late = await pairing.make("https://a.local", 0);
  assert.equal(pairing.take(late!.code, PAIRING_CODE_TTL_MS), null);
  const gone = await pairing.make("https://a.local", 0);
  await pairing.change({ pairing: false });
  await pairing.change({ pairing: true });
  assert.equal(pairing.take(gone!.code, 1), null);
  const first = await pairing.make("https://a.local", 0);
  for (let i = 0; i < PAIRING_CODES_MAX; i += 1) await pairing.make("https://a.local", 0);
  assert.equal(pairing.take(first!.code, 1), null);
});

test("what an administrator chose survives a restart and a damaged file is an error", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-pairing-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const folder = await DataDir.open(path);
  await new PairingControl({ folder }).change({ discovery: true });
  const again = new PairingControl({ folder });
  const seen: boolean[] = [];
  again.watch((switches) => seen.push(switches.discovery));
  await again.restore();
  assert.deepEqual(again.state, { pairing: false, discovery: true });
  assert.deepEqual(seen, [false, true]);
  await writeFile(join(path, "pairing-settings.json"), '{"pairing":"on"}');
  await assert.rejects(new PairingControl({ folder }).restore());
  assert.equal(parseSwitches({}), null);
  assert.equal(parseSwitches({ pairing: true, other: true }), null);
});

test("only an https address of a host is put in a code, and no key file is read", async (t) => {
  assert.equal(cleanOrigin("https://radio.local:18543/"), "https://radio.local:18543");
  for (const bad of ["http://radio.local", "https://u@radio.local", "https://radio.local/x", "https://radio.local?a=1", "radio.local", "https://a b", 1]) {
    assert.equal(cleanOrigin(bad), null, String(bad));
  }
  const path = await mkdtemp(join(tmpdir(), "nexuswave-cert-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  await writeFile(join(path, "key"), ["-----BEGIN ", "PRIVATE ", "KEY-----\n"].join(""));
  assert.equal(await certificateFingerprint(join(path, "key")), null);
  assert.equal(await certificateFingerprint(join(path, "none")), null);
  assert.equal(await certificateFingerprint(null), null);
});

test("only local addresses and well made questions are answered", () => {
  for (const near of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.16.0.1", "169.254.1.1", "::1"]) assert.ok(localAddress(near), near);
  for (const far of ["8.8.8.8", "172.32.0.1", "2001:db8::1"]) assert.ok(!localAddress(far), far);
  const nonce = "0123456789abcdef";
  const question = (value: unknown) => parseQuestion(Buffer.from(JSON.stringify(value)));
  assert.equal(question({ service: "nexuswave", v: 1, discover: nonce }), nonce);
  for (const bad of [{ service: "other", v: 1, discover: nonce }, { service: "nexuswave", v: 2, discover: nonce }, { service: "nexuswave", v: 1, discover: "AB" }, null]) {
    assert.equal(question(bad), null);
  }
  assert.equal(parseQuestion(Buffer.from("{")), null);
  assert.equal(parseQuestion(Buffer.alloc(300, 32)), null);
});

test("the responder answers while it is on and not after", async (t) => {
  const responder = new DiscoveryResponder(0, async () => ({ name: "radio", port: 18543, version: "1.2.3", cert: "" }));
  const asker = createSocket("udp4");
  t.after(() => {
    responder.set(false);
    asker.close();
  });
  responder.set(true);
  while (responder.boundPort === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  const port = responder.boundPort;
  const reply = once(asker, "message");
  asker.send(JSON.stringify({ service: "nexuswave", v: 1, discover: "00112233445566aa" }), port, "127.0.0.1");
  const [data] = (await reply) as [Buffer];
  assert.deepEqual(JSON.parse(data.toString()), {
    service: "nexuswave", v: 1, reply: "00112233445566aa", name: "radio", port: 18543, version: "1.2.3", cert: "",
  });
  responder.set(false);
  assert.equal(responder.listening, false);
});

let openssl = true;
try {
  execFileSync("openssl", ["version"], { stdio: "ignore" });
} catch {
  openssl = false;
}

test("the fingerprint is the SHA-256 of the certificate the apps meet", { skip: openssl ? false : "openssl is not here" }, async (t) => {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-fingerprint-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const cert = join(path, "server.crt");
  // Its own configuration, so that the one of the machine plays no part.
  const settings = join(path, "openssl.cnf");
  await writeFile(settings, "[req]\ndistinguished_name = name\n[name]\n");
  execFileSync("openssl", ["req", "-config", settings, "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1", "-subj", "/CN=radio", "-keyout", join(path, "server.key"), "-out", cert], { stdio: "ignore" });
  const expected = createHash("sha256").update(new X509Certificate(await readFile(cert)).raw).digest("hex");
  assert.equal(await certificateFingerprint(cert), expected);
});
