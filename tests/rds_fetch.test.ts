// NEXUSWAVE-SERVER - what a source of the RDS may reach: addresses, names, schemes, sizes, names of files and of elements.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { extract, readSource, SourceError, type SourceLimits } from "../src/rds/fetch";
import type { Source } from "../src/rds/model";

const web = (url: string) => ({ type: "http", url }) as unknown as Source;
const to = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

test("a name that resolves inside the network is refused, whatever else it resolves to", async () => {
  for (const found of [["127.0.0.1"], ["169.254.169.254"], ["93.184.216.34", "10.0.0.1"], ["::1"], ["fd00::1"]]) {
    await assert.rejects(readSource(web("https://station.test/"), { allowedHosts: [], folder: null, resolve: to(...found) }), new SourceError("address_not_allowed"), found.join());
  }
  await assert.rejects(readSource(web("https://station.test/"), { allowedHosts: [], folder: null, resolve: to() }), new SourceError("unreachable"));
  await assert.rejects(readSource(web("file:///etc/passwd"), { allowedHosts: [], folder: null }), new SourceError("tls_required"));
});

test("the connection goes to the address that was checked, with the name in the Host header, and redirects are refused", async (t) => {
  const hosts: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    hosts.push(request.headers.host);
    if (request.url === "/moved") return void response.writeHead(301, { location: "http://169.254.169.254/" }).end();
    response.end("A - B");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  let asked = 0;
  const limits: SourceLimits = { allowedHosts: ["station.test"], folder: null, resolve: async () => (asked++, [{ address: "127.0.0.1", family: 4 }]) };
  assert.equal((await readSource(web(`http://station.test:${port}/now?x=1`), limits)).title, "B");
  assert.deepEqual([asked, hosts], [1, [`station.test:${port}`]]);
  await assert.rejects(readSource(web(`http://station.test:${port}/moved`), limits), new SourceError("status_301"));
});

test("the name of an element is text, not a pattern", () => {
  const xml = '<now><titleb>no</titleb><title lang="en">A - B</title></now>';
  assert.equal(extract(xml, "now.title").text, "A - B");
  for (const field of ["now.tit.e", "now.title|titleb", "now.(a+)+", "now.[", "now.title.x"]) assert.equal(extract(xml, field).text, "", field);
});

test("a file name never leaves the folder", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "nexuswave-fetch-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "now.txt"), "C - D");
  const read = (file: string) => readSource({ type: "file", file } as unknown as Source, { allowedHosts: [], folder: root });
  assert.equal((await read("now.txt")).artist, "C");
  for (const file of ["..", ".", "../now.txt", "..\\now.txt", "/etc/passwd", "a/../../x"]) await assert.rejects(read(file), new SourceError("unreadable"), file);
});
