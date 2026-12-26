// NEXUSWAVE-SERVER - firmware for a node: what is accepted, where it may be sent and what a stand-in for its panel receives.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config";
import { Rejected } from "../src/maintenance/package";
import { IMAGE_SCHEMA, imageMessage, parseImageSignature, verifyImage } from "../src/nodeFirmware/image";
import { sendThroughPanel } from "../src/nodeFirmware/panel";
import { IMAGE_PLAN_MS, NodeFirmware } from "../src/nodeFirmware/service";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const IMAGE = Buffer.from("a made-up node image");

function signed(image = IMAGE, key = privateKey): string {
  const facts = {
    component: "nexuswave-node-rds", board: "esp32p4", version: "0.0.9", size: image.length,
    sha256: createHash("sha256").update(image).digest("hex"),
  };
  return JSON.stringify({ schema: IMAGE_SCHEMA, ...facts, signature: sign(null, imageMessage(facts), key).toString("hex") });
}

// A certificate of nobody, made for this test only; its key was thrown away.
const CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIBRTCB7aADAgECAhQhgAzCZgTuGR1su7DwY1QVH605kjAKBggqhkjOPQQDAjAR
MQ8wDQYDVQQDDAZub2JvZHkwIBcNMjYxMjI2MTEwOTU2WhgPMjA3NjA0MDcxMTA5
NTZaMBExDzANBgNVBAMMBm5vYm9keTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IA
BIi6DpLcwpNlRuKEwpnJlf0pf/eX4f+sa2RAjX8wrhYHRxy7o+ib49ag4I4g0JSp
OOD1mx7JPNrqlahmhJ8CJHujITAfMB0GA1UdDgQWBBRdikeKPTT/0ukweMThN4n9
i1+r4DAKBggqhkjOPQQDAgNHADBEAiAy99dF00PI5ATV5UsUunRDjKMLtxM54KfI
wzbQdclyFAIgNkdJwr3nj/gj5dtFSDuo9WJJN2MBQncVtFPG8LGPcL4=
-----END CERTIFICATE-----`;
const FINGERPRINT = new X509Certificate(CERTIFICATE).fingerprint256;
const NODE = { node_id: "rds-1", confirm: "rds-1", host: "192.168.1.50", fingerprint: FINGERPRINT, certificate: CERTIFICATE, password: "a panel password" };
const code = (reply: { status: number; body: unknown }) => [reply.status, (reply.body as { error?: string }).error];

test("it is off from the factory", () => {
  assert.equal(loadConfig({}).nodeFirmware, "off");
  assert.equal(loadConfig({ NEXUSWAVE_NODE_FIRMWARE: "1" }).nodeFirmware, "on");
  assert.equal(loadConfig({ NEXUSWAVE_NODE_FIRMWARE_SIMULATE: "1" }).nodeFirmware, "simulate");
});

test("only an image signed with the key of the server is staged", () => {
  const firmware = new NodeFirmware({ key: publicKey, send: async () => {} });
  const other = generateKeyPairSync("ed25519").privateKey;
  assert.deepEqual(code(firmware.upload(signed(IMAGE, other), IMAGE)), [422, "bad_signature"]);
  assert.deepEqual(code(firmware.upload(signed(), Buffer.from("another image"))), [422, "hash_mismatch"]);
  assert.deepEqual(code(firmware.upload("{", IMAGE)), [422, "bad_signature_file"]);
  assert.deepEqual(code(new NodeFirmware({ key: null, send: async () => {} }).upload(signed(), IMAGE)), [422, "no_key"]);
  assert.equal(firmware.stagedSignature(), null);
  assert.equal(firmware.upload(signed(), IMAGE).status, 200);
  assert.throws(() => parseImageSignature(JSON.stringify({ ...JSON.parse(signed()), size: 1e9 })), Rejected);
});

test("only bytes are an image, whatever else has a length", () => {
  const signature = parseImageSignature(signed());
  for (const other of [[...IMAGE], IMAGE.toString("latin1"), { length: IMAGE.length }]) {
    assert.throws(() => verifyImage(other as unknown as Buffer, signature, publicKey), { code: "hash_mismatch" });
  }
  verifyImage(IMAGE, signature, publicKey);
});

test("a send needs the plan, the node typed again and an address of the local network", async () => {
  let now = 0;
  const sent: unknown[] = [];
  const firmware = new NodeFirmware({ key: publicKey, now: () => now, send: async (target) => void sent.push(target) });
  firmware.upload(signed(), IMAGE);
  const plan = (firmware.status().body as { plan: { id: string } }).plan.id;
  const refused = (change: Record<string, unknown>) => code(firmware.send({ plan, ...NODE, ...change }));
  assert.deepEqual(refused({ plan: "other" }), [409, "no_plan"]);
  assert.deepEqual(refused({ confirm: "rds-2" }), [400, "not_confirmed"]);
  for (const host of ["8.8.8.8", "node.local", "192.168.1.50/x", ""]) assert.deepEqual(refused({ host }), [400, "bad_address"], host);
  assert.deepEqual(refused({ port: 70_000 }), [400, "bad_address"]);
  assert.deepEqual(refused({ fingerprint: "12" }), [400, "bad_fingerprint"]);
  for (const certificate of [undefined, [CERTIFICATE], "not a certificate", "x".repeat(5000)]) {
    assert.deepEqual(refused({ certificate }), [400, "bad_certificate"]);
  }
  assert.deepEqual(refused({ fingerprint: "0".repeat(64) }), [400, "bad_certificate"]);
  assert.deepEqual(refused({ password: "" }), [400, "bad_password"]);
  assert.equal(sent.length, 0);
  assert.equal(firmware.send({ plan, ...NODE }).status, 202);
  assert.deepEqual(refused({}), [409, "busy"]);
  await firmware.finished;
  assert.deepEqual(sent, [{ host: NODE.host, port: 443, fingerprint: FINGERPRINT.replaceAll(":", "").toLowerCase(), certificate: CERTIFICATE.trim(), password: NODE.password }]);
  // Neither the address nor the password stays in what the server answers.
  const told = JSON.stringify(firmware.status().body);
  assert.ok(!told.includes(NODE.password) && !told.includes(NODE.host));
  now = IMAGE_PLAN_MS;
  assert.deepEqual(refused({}), [409, "no_plan"]);
});

test("a send that fails says why", async () => {
  const firmware = new NodeFirmware({ key: publicKey, send: async () => { throw new Rejected("node_not_newer", 502); } });
  firmware.upload(signed(), IMAGE);
  const plan = (firmware.status().body as { plan: { id: string } }).plan.id;
  firmware.send({ plan, ...NODE });
  await firmware.finished;
  const job = (firmware.status().body as { job: { state: string; error: string } }).job;
  assert.deepEqual([job.state, job.error], ["failed", "node_not_newer"]);
});

const withOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

test("the panel of a node gets the password and the image only when its certificate is the expected one", { skip: !withOpenssl }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "nx-node-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const [cert, key, conf] = ["node.crt", "node.key", "openssl.cnf"].map((name) => join(root, name));
  // A configuration of its own: a machine may have one of another program named in OPENSSL_CONF.
  await writeFile(conf, "[req]\ndistinguished_name=name\n[name]\n");
  execFileSync("openssl", ["req", "-config", conf, "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
    "-subj", "/CN=node", "-addext", "basicConstraints=CA:FALSE", "-keyout", key, "-out", cert], { stdio: "ignore" });
  const certificate = await readFile(cert);
  assert.equal(new X509Certificate(certificate).ca, false); // as the certificate a node makes
  const fingerprint = createHash("sha256").update(new X509Certificate(certificate).raw).digest("hex");

  const seen: { url: string; headers: Record<string, unknown>; body: Buffer }[] = [];
  let refusal: string | null = null;
  const node = createServer({ cert: certificate, key: await readFile(key) }, (request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      seen.push({ url: request.url ?? "", headers: request.headers, body: Buffer.concat(chunks) });
      if (request.url === "/api/login") response.writeHead(200, { "set-cookie": "session=abc; Secure; HttpOnly" }).end("{}");
      else if (refusal === null) response.writeHead(200).end("{}");
      else response.writeHead(403).end(JSON.stringify({ error: "update_refused", reason: refusal }));
    });
  }).listen(0, "127.0.0.1");
  await once(node, "listening");
  t.after(() => {
    node.closeAllConnections();
    node.close();
  });
  const target = { host: "127.0.0.1", port: (node.address() as AddressInfo).port, fingerprint, certificate: certificate.toString(), password: "a panel password" };

  await assert.rejects(sendThroughPanel({ ...target, fingerprint: "0".repeat(64) }, IMAGE, signed()), { code: "wrong_certificate" });
  // A certificate that is not the one of the node is not trusted, whatever its fingerprint says.
  await assert.rejects(sendThroughPanel({ ...target, certificate: CERTIFICATE }, IMAGE, signed()), { code: "wrong_certificate" });
  assert.equal(seen.length, 0);

  await sendThroughPanel(target, IMAGE, signed());
  assert.deepEqual(seen.map((request) => request.url), ["/api/login", "/api/update"]);
  assert.deepEqual(JSON.parse(seen[0].body.toString()), { password: target.password });
  assert.equal(seen[1].headers.cookie, "session=abc");
  assert.equal(seen[1].headers["content-type"], "application/octet-stream");
  assert.equal(seen[1].headers["x-update-signature"], signed());
  assert.ok(seen[1].body.equals(IMAGE));

  refusal = "not_newer";
  await assert.rejects(sendThroughPanel(target, IMAGE, signed()), { code: "node_not_newer" });
  await assert.rejects(sendThroughPanel({ ...target, port: 1 }, IMAGE, signed()), { code: "unreachable" });
});
