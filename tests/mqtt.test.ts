// NEXUSWAVE-SERVER - the settings of the broker, and the connection against a stand-in of this computer that only answers it.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
// The keys and certificates of the TLS test are made for each run with openssl.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createServer as createTlsServer } from "node:tls";
import { loadConfig, publicSettings } from "../src/config";
import { connectBroker } from "../src/mqttSecurity";

const folder = () => mkdtempSync(join(tmpdir(), "nexuswave-mqtt-"));

test("no broker and nothing to protect by default, also with the empty lines of an installation", () => {
  const names = ["URL", "USERNAME", "PASSWORD_FILE", "CA_FILE", "ALLOW_PLAINTEXT"];
  const config = loadConfig(Object.fromEntries(names.map((name) => [`NEXUSWAVE_MQTT_${name}`, ""])));
  assert.equal(config.mqttUrl, null);
  assert.deepEqual(config.mqttSecurity, {});
});

test("an unencrypted link stays on this computer unless it is allowed", () => {
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) loadConfig({ NEXUSWAVE_MQTT_URL: `mqtt://${host}:1883` });
  for (const scheme of ["mqtt", "ws"]) {
    assert.throws(() => loadConfig({ NEXUSWAVE_MQTT_URL: `${scheme}://broker.invalid` }), /ALLOW_PLAINTEXT/);
    loadConfig({ NEXUSWAVE_MQTT_URL: `${scheme}://broker.invalid`, NEXUSWAVE_MQTT_ALLOW_PLAINTEXT: "1" });
  }
  loadConfig({ NEXUSWAVE_MQTT_URL: "mqtts://broker.invalid" });
  assert.throws(() => loadConfig({ NEXUSWAVE_MQTT_ALLOW_PLAINTEXT: "yes" }), /0 or 1/);
});

test("a setting that would be ignored or cannot be used stops the start, without repeating a secret", () => {
  const secret = randomUUID();
  const dir = folder();
  try {
    const bad = join(dir, "bad.pem");
    writeFileSync(bad, "not a certificate");
    const lines = join(dir, "lines");
    writeFileSync(lines, `${secret}\n${secret}\n`);
    const local = "mqtts://localhost";
    const user = { NEXUSWAVE_MQTT_URL: local, NEXUSWAVE_MQTT_USERNAME: "server" };
    const wrong: Record<string, string>[] = [
      { NEXUSWAVE_MQTT_USERNAME: "server" },
      { NEXUSWAVE_MQTT_PASSWORD_FILE: bad },
      { NEXUSWAVE_MQTT_URL: local, NEXUSWAVE_MQTT_PASSWORD: secret },
      { ...user, NEXUSWAVE_MQTT_PASSWORD: secret, NEXUSWAVE_MQTT_PASSWORD_FILE: bad },
      { ...user, NEXUSWAVE_MQTT_PASSWORD_FILE: join(dir, secret) },
      { ...user, NEXUSWAVE_MQTT_PASSWORD_FILE: lines },
      { NEXUSWAVE_MQTT_URL: `http://user:${secret}@localhost` },
      { NEXUSWAVE_MQTT_URL: `mqtt://user:${secret}@broker.invalid` },
      { NEXUSWAVE_MQTT_URL: secret },
      { NEXUSWAVE_MQTT_URL: "mqtt://localhost", NEXUSWAVE_MQTT_CA_FILE: bad },
      { NEXUSWAVE_MQTT_URL: local, NEXUSWAVE_MQTT_CA_FILE: bad },
      { NEXUSWAVE_MQTT_URL: local, NEXUSWAVE_MQTT_CA_FILE: join(dir, "missing.pem") },
    ];
    for (const env of wrong) {
      assert.throws(() => loadConfig(env), (error: Error) => /MQTT/.test(error.message) && !error.message.includes(secret), Object.keys(env).join());
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the password comes from its file without the line end, and the diagnostics do not say it", () => {
  const secret = randomUUID();
  const dir = folder();
  try {
    const file = join(dir, "password");
    writeFileSync(file, `${secret}\r\n`);
    const config = loadConfig({ NEXUSWAVE_MQTT_URL: "mqtts://broker.invalid", NEXUSWAVE_MQTT_USERNAME: "server", NEXUSWAVE_MQTT_PASSWORD_FILE: file });
    assert.deepEqual(config.mqttSecurity, { username: "server", password: secret });
    assert.doesNotMatch(JSON.stringify(publicSettings(config)), new RegExp(secret));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Accepts the connection and hands back the bytes of the first packet, CONNECT. */
function broker(server: Server, secure: boolean) {
  const sockets: Socket[] = [];
  const seen = new Promise<Buffer>((resolve) => {
    server.on(secure ? "secureConnection" : "connection", (socket: Socket) => {
      sockets.push(socket);
      socket.on("error", () => {});
      socket.once("data", (data) => {
        socket.write(Buffer.from([0x20, 2, 0, 0]));
        resolve(data as Buffer);
      });
    });
  });
  const listen = () => new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  const close = () => {
    for (const socket of sockets) socket.destroy();
    server.close();
  };
  return { seen, listen, close };
}

test("the server signs in to the broker with its user and password", async () => {
  const password = randomUUID();
  const stand = broker(createServer(), false);
  const port = await stand.listen();
  const config = loadConfig({ NEXUSWAVE_MQTT_URL: `mqtt://127.0.0.1:${port}`, NEXUSWAVE_MQTT_USERNAME: "server", NEXUSWAVE_MQTT_PASSWORD: password });
  const client = connectBroker(config.mqttUrl as string, config.mqttSecurity);
  try {
    const packet = await stand.seen;
    assert.equal((packet[0] as number) >> 4, 1);
    assert.ok(packet.includes("server"));
    assert.ok(packet.includes(password));
  } finally {
    client.end(true);
    stand.close();
  }
});

let openssl = true;
try {
  execFileSync("openssl", ["version"], { stdio: "ignore" });
} catch {
  openssl = false;
}

test("over mqtts the broker has to be vouched for by the authority of the installation", { skip: openssl ? false : "openssl is not here" }, async () => {
  const dir = folder();
  // Its own configuration, so that the one of the machine plays no part.
  const settings = join(dir, "openssl.cnf");
  writeFileSync(settings, "[req]\ndistinguished_name = name\n[name]\n[ca]\nbasicConstraints = critical, CA:true\n");
  const make = (name: string) => {
    const key = join(dir, `${name}.key`);
    const certificate = join(dir, `${name}.pem`);
    execFileSync("openssl", ["req", "-config", settings, "-extensions", "ca", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost",
      "-addext", "subjectAltName=DNS:localhost", "-keyout", key, "-out", certificate], { stdio: "ignore" });
    return { key, certificate };
  };
  try {
    const own = make("own");
    const other = make("other");
    const stand = broker(createTlsServer({ key: readFileSync(own.key), cert: readFileSync(own.certificate) }), true);
    const port = await stand.listen();
    const url = `mqtts://localhost:${port}?rejectUnauthorized=false`;
    const connect = (ca: string) => connectBroker(url, loadConfig({ NEXUSWAVE_MQTT_URL: url, NEXUSWAVE_MQTT_CA_FILE: ca }).mqttSecurity);
    const refused = connect(other.certificate);
    const reason = await new Promise<Error>((resolve) => refused.once("error", resolve));
    refused.end(true);
    assert.match(reason.message, /certificate|self.signed/i);
    const trusted = connect(own.certificate);
    const packet = await stand.seen;
    assert.equal((packet[0] as number) >> 4, 1);
    trusted.end(true);
    stand.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
