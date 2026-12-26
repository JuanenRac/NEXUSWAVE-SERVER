// NEXUSWAVE-SERVER - the warning of one network path down, and the e-mail and Telegram channels of the notices.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Envelope } from "../src/contracts";
import { AlarmStore } from "../src/monitoring/alarms";
import { NetworkPaths, NETWORK_STALE_MS } from "../src/network/paths";
import { NoticeChannels, NOTICES_FILE } from "../src/notices/channels";
import { parseNotice } from "../src/notices/routes";
import { NoticeError, sendMail } from "../src/notices/smtp";
import { sendTelegram } from "../src/notices/telegram";
import { DataDir } from "../src/storage";

const reading = (metrics: Record<string, number>, source = "ip-mpx"): Envelope =>
  ({ schema_version: "0.0.1", msg_type: "audio.mpx.status", msg_id: "1", timestamp_ms: 1, source, payload: { node_id: source, metrics } }) as Envelope;
const codes = (alarms: AlarmStore): string[] => alarms.list().active.map((alarm) => `${alarm.node_id} ${alarm.code}`);
const TOKEN = "123456:abcdefghijklmnopqrstuvwxyz";

async function folder(t: { after: (work: () => Promise<void>) => void }): Promise<DataDir> {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-notices-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return DataDir.open(path);
}

test("one path down raises the warning, both paths back clear it, and its switch is kept", async (t) => {
  const data = await folder(t);
  const alarms = new AlarmStore();
  const network = new NetworkPaths(alarms, data);
  network.addMessage(reading({ path_a_up: 1, path_b_up: 1, sync_error_us: -12, pilot_percent: 9 }), 1000);
  assert.deepEqual(codes(alarms), []);
  assert.deepEqual(network.list(1000)[0].metrics, { path_a_up: 1, path_b_up: 1, sync_error_us: -12 });
  network.addMessage(reading({ path_a_up: 1, path_b_up: 0, path_b_missed: 5 }), 2000);
  assert.deepEqual(codes(alarms), ["ip-mpx network_path_down"]);
  assert.equal(alarms.list().active[0].message, "no packets on path B");
  network.addMessage(reading({ path_a_up: 1, path_b_up: 1 }), 3000);
  assert.deepEqual(codes(alarms), []);
  assert.deepEqual(network.list(3000 + NETWORK_STALE_MS + 1), []);

  network.addMessage(reading({ path_a_up: 0, path_b_up: 1 }), 4000);
  await network.change({ path_alarm: false }, 5000);
  assert.deepEqual(codes(alarms), []);
  network.addMessage(reading({ path_a_up: 0, path_b_up: 1 }), 6000);
  assert.deepEqual(codes(alarms), []);
  const again = new NetworkPaths(alarms, data);
  await again.restore();
  assert.deepEqual(again.state, { path_alarm: false });
  // A node that stops reporting paths has nothing left to warn about.
  await network.change({ path_alarm: true }, 7000);
  assert.deepEqual(codes(alarms), ["ip-mpx network_path_down"]);
  network.addMessage(reading({ pilot_percent: 9 }), 8000);
  assert.deepEqual(codes(alarms), []);
});

test("both channels are off from the factory and the secrets are sealed and never answered", async (t) => {
  const data = await folder(t);
  const channels = new NoticeChannels({ folder: data });
  assert.deepEqual(await channels.deliver({ subject: "s", text: "t", files: [] }), { email: "off", telegram: "off" });
  const email = { enabled: true, host: "mail.example.org", port: 587, security: "starttls", user: "radio", password: "very-secret", from: "radio@example.org", to: ["a@example.org"] };
  assert.equal(await channels.change({ email }), true);
  assert.equal(await channels.change({ telegram: { enabled: true, token: TOKEN, chats: ["-100123"] } }), true);
  const answered = JSON.stringify(channels.view());
  assert.ok(!answered.includes("very-secret") && !answered.includes(TOKEN));
  assert.ok(channels.view().email.password_set && channels.view().telegram.token_set);
  const kept = await readFile(data.file(NOTICES_FILE), "utf8");
  assert.ok(!kept.includes("very-secret") && !kept.includes(TOKEN));
  const again = new NoticeChannels({ folder: data });
  await again.restore();
  assert.deepEqual(again.view(), channels.view());
  // A change elsewhere keeps the password; another server must be given it again.
  assert.equal(await channels.change({ email: { to: ["b@example.org"] } }), true);
  assert.equal(channels.view().email.password_set, true);
  assert.equal(await channels.change({ email: { host: "other.example.org" } }), true);
  assert.equal(channels.view().email.password_set, false);
  assert.equal(await channels.change({ telegram: { token: "" } }), false);
  assert.equal(await channels.change({ telegram: { enabled: false, token: "" } }), true);
  assert.equal(channels.view().telegram.token_set, false);
});

test("settings that are not safe are refused", async () => {
  const channels = new NoticeChannels();
  for (const body of [
    null,
    {},
    { sms: {} },
    { email: { enabled: true } },
    { email: { host: "mail.example.org", security: "none", user: "radio" } },
    { email: { from: "radio@example.org\r\nBcc: x@example.org" } },
    { email: { extra: 1 } },
    { telegram: { token: "not a token" } },
    { telegram: { enabled: true, chats: ["1"] } },
  ]) {
    assert.equal(await channels.change(body), false, JSON.stringify(body));
  }
  assert.equal(parseNotice({ subject: "a\r\nb", text: "" }), null);
  assert.equal(parseNotice({ subject: "a", text: "", files: [{ name: "../x.pdf", data: "" }] }), null);
});

/** A mail server of this machine that keeps what it was told. */
async function mailServer(t: { after: (work: () => void) => void }, refuse = "") {
  const told: string[] = [];
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    let data = false;
    let rest = "";
    socket.write("220 test\r\n");
    socket.on("data", (chunk) => {
      rest += chunk.toString("latin1");
      for (let at = rest.indexOf("\r\n"); at >= 0; at = rest.indexOf("\r\n")) {
        const line = rest.slice(0, at);
        rest = rest.slice(at + 2);
        told.push(line);
        if (data) {
          if (line === ".") {
            data = false;
            socket.write("250 ok\r\n");
          }
        } else if (refuse !== "" && line.startsWith(refuse)) socket.write("535 no, and very-secret is echoed\r\n");
        else if (line.startsWith("EHLO")) socket.write("250-test\r\n250 AUTH PLAIN\r\n");
        else if (line.startsWith("AUTH")) socket.write("235 ok\r\n");
        else if (line === "DATA") {
          data = true;
          socket.write("354 go\r\n");
        } else if (line === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return { told, port: (server.address() as AddressInfo).port };
}

const notice = { subject: "Informe diario", text: "Listo.", files: [{ name: "daily_2026-01-01.csv", data: Buffer.from("a,b\n") }] };
const envelope = { from: "radio@example.org", to: ["a@example.org", "b@example.org"] };

test("a message with its file goes to a mail server", async (t) => {
  const { told, port } = await mailServer(t);
  await sendMail({ host: "127.0.0.1", port, security: "none", user: "radio", password: "very-secret" }, envelope, notice);
  assert.ok(told.includes("RCPT TO:<b@example.org>"));
  assert.ok(told.includes('Content-Disposition: attachment; filename="daily_2026-01-01.csv"'));
  assert.ok(told.includes(Buffer.from("a,b\n").toString("base64")));
});

test("a mail server that refuses or cannot protect the login is only said by a word", async (t) => {
  const refused = await mailServer(t, "AUTH");
  const login = { host: "127.0.0.1", port: refused.port, user: "radio", password: "very-secret" };
  await assert.rejects(sendMail({ ...login, security: "none" }, envelope, notice), (error: NoticeError) => error.code === "auth" && !error.message.includes("secret"));
  const clear = await mailServer(t);
  await assert.rejects(sendMail({ ...login, port: clear.port, security: "starttls" }, envelope, notice), (error: NoticeError) => error.code === "tls");
  assert.ok(!clear.told.some((line) => line.startsWith("AUTH")));
});

test("Telegram gets the text and each file, and a failure never carries the token", async () => {
  const calls: string[] = [];
  const answer = (status: number) =>
    (async (url: string) => (calls.push(url), new Response("{}", { status }))) as unknown as typeof fetch;
  await sendTelegram(TOKEN, ["1", "@station_news"], notice, { api: "http://local", fetch: answer(200) });
  assert.deepEqual(calls.map((url) => url.split("/").pop()), ["sendMessage", "sendDocument", "sendMessage", "sendDocument"]);
  await assert.rejects(sendTelegram(TOKEN, ["1"], notice, { fetch: answer(401) }), (error: NoticeError) => error.code === "auth" && !String(error.stack).includes(TOKEN));
  const down = (async () => {
    throw new TypeError(`fetch failed for bot${TOKEN}`);
  }) as unknown as typeof fetch;
  await assert.rejects(sendTelegram(TOKEN, ["1"], notice, { fetch: down }), (error: NoticeError) => error.code === "unreachable" && !String(error.stack).includes(TOKEN));
});
