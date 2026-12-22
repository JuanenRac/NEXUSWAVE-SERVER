// NEXUSWAVE-SERVER - whose address counts behind the HTTPS front.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { clientAddress, trustProxy } from "../src/access";
import { loadConfig } from "../src/config";

async function seen(proxy: string | null, header: string): Promise<string> {
  const server = createServer((incoming, outgoing) => outgoing.end(clientAddress(incoming)));
  trustProxy(server, proxy);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const text = await new Promise<string>((done, fail) => {
    const headers = { "x-real-ip": header };
    request({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, headers, agent: false }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => done(body));
    }).on("error", fail).end();
  });
  server.close();
  return text;
}

test("the header counts only when the configured proxy sends it", async () => {
  assert.equal(await seen("127.0.0.1", "192.0.2.7"), "192.0.2.7");
  assert.equal(await seen("127.0.0.1", "::ffff:192.0.2.7"), "192.0.2.7");
  assert.equal(await seen("127.0.0.1", "not an address"), "127.0.0.1");
  assert.equal(await seen("127.0.0.2", "192.0.2.7"), "127.0.0.1", "another address of this machine is not the proxy");
  assert.equal(await seen(null, "192.0.2.7"), "127.0.0.1");
});

test("only a loopback address can be the trusted proxy", () => {
  assert.equal(loadConfig({}).trustedProxy, null);
  assert.equal(loadConfig({ NEXUSWAVE_TRUSTED_PROXY: "127.0.0.2" }).trustedProxy, "127.0.0.2");
  for (const value of ["192.168.1.2", "0.0.0.0", "localhost", "127.0.0.999"]) {
    assert.throws(() => loadConfig({ NEXUSWAVE_TRUSTED_PROXY: value }), /loopback/, value);
  }
});
