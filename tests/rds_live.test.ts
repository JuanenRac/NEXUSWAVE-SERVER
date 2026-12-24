// NEXUSWAVE-SERVER - live texts of the RDS: the composition, the sources against local fakes and the routes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createApp } from "../src/app";
import { toRds } from "../src/rds/charset";
import { extract, isInside, readSource, SourceError } from "../src/rds/fetch";
import { MIN_SEND_MS, RdsLive } from "../src/rds/live";
import { compose } from "../src/rds/compose";
import { emptyProgramme, parseProgramme, parseSource, type Programme, type Source } from "../src/rds/model";
import { fill, packWords } from "../src/rds/templates";
import { isOn, activeSlot, conflicts, nextChange } from "../src/rds/timetable";
import { rotate, type Turn } from "../src/rds/rotation";
import { NodeRegistry } from "../src/registry";
import { DataDir } from "../src/storage";

const BASE = "nexuswave-rds=1\npi=E2C1\nps=RADIO\nps_mode=static\nscroll_text=\nradiotext=hello\ntp=1\nta=0\npty=3\neon.pi=E2C2\neon.ps=OTHER\n";
const limits = { allowedHosts: ["127.0.0.1"], folder: null };
const source = (more: Partial<Source> & Pick<Source, "type">): Source => ({ id: "a", enabled: true, priority: 1, refresh_s: 5, max_age_s: 60, blocked: [], ...more });
const programme = (more: Partial<Programme> = {}): Programme => ({ ...emptyProgramme(), enabled: true, settings: BASE, ...more });
const noon = new Date(2026, 4, 20, 12, 0, 0);

async function listen(t: TestContext, server: Server): Promise<string> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("only the texts are rewritten, never the flags, the type or the other networks", () => {
  const made = compose(
    programme({ sources: [source({ type: "webhook", ps_template: "{artist}", rt_template: "{artist} - {title}" })] }),
    [{ source: source({ type: "webhook" }), value: { artist: "Band", title: "A long song name", text: "" } }],
    noon,
  );
  assert.deepEqual(made.ps, ["Band"]);
  assert.equal(made.radiotext, "Band - A long song name");
  const lines = made.settings.split("\n");
  for (const kept of ["tp=1", "ta=0", "pty=3", "eon.ps=OTHER", "rtplus_artist=Band", "rtplus_title=A long song name"]) assert.ok(lines.includes(kept), kept);
  assert.ok(!lines.includes("ps=RADIO"));
  assert.ok(lines.indexOf("ps=Band") < lines.indexOf("eon.pi=E2C2"));
  assert.equal(compose(programme(), [], noon).settings, BASE);
});

test("the live texts keep the inputs, the free groups and the timetable of the node", () => {
  const more = "schedule=1\nuecp=1\nnow_playing=1\nfree_group=8A:1F:1234:ABCD\nslot.days=1\nslot.ps=SLOT\nslot.radiotext=of the node\nslot.pty=4\n";
  const made = compose(
    programme({ settings: BASE.replace("eon.pi", `${more}eon.pi`), sources: [source({ type: "webhook", ps_template: "{artist}", rt_template: "{title}" })] }),
    [{ source: source({ type: "webhook" }), value: { artist: "Band", title: "Song", text: "" } }],
    noon,
  );
  assert.ok(made.settings.includes(more));
  assert.ok(made.settings.split("\n").includes("radiotext=Song"));
});

test("names longer than eight characters go in blocks of words", () => {
  assert.deepEqual(packWords("The Rolling Stones live"), ["The", "Rolling", "Stones", "live"]);
  assert.deepEqual(packWords("a b c abcdefghij"), ["a b c", "abcdefgh", "ij"]);
  const made = compose(programme({ sources: [source({ type: "webhook", ps_template: "{title}" })] }),
    [{ source: source({ type: "webhook" }), value: { artist: "", title: "Morning news today", text: "" } }], noon);
  assert.match(made.settings, /ps_mode=frames\nscroll_text=\nps_frame=4:Morning\nps_frame=4:news\nps_frame=4:today\n/);
});

test("placeholders, priority, fallback and the list of RadioTexts", () => {
  assert.equal(fill("{artist} - {title}", { artist: "", title: "", text: "" }, "R", noon), null);
  assert.equal(fill("{artist} - {title}", { artist: "", title: "Song", text: "" }, "R", noon), "Song");
  assert.equal(fill("{name} {time} {date}", null, "R", noon), "R 12:00 20/05/2026");
  const two = programme({
    sources: [source({ type: "webhook", id: "low", priority: 5, rt_template: "{text}" }), source({ type: "webhook", id: "high", priority: 0, rt_template: "{text}", fallback: "No song" })],
  });
  const value = (id: string, text: string) => ({ source: source({ type: "webhook", id }), value: { artist: "", title: "", text } });
  assert.equal(compose(two, [value("low", "L"), value("high", "H")], noon).radiotext, "H");
  assert.equal(compose(two, [value("low", "L")], noon).radiotext, "L");
  assert.equal(compose(two, [], noon).radiotext, "No song");
});

test("RadioTexts in turn: by time or by count, weighted, disabled, dated and with what plays", () => {
  const item = (text: string, more: object = {}) => ({ text, by: "time" as const, amount: 10, every: 1, enabled: true, ...more });
  const list = programme({
    radiotext: [item("one"), item("two", { every: 2 }), item("off", { enabled: false }), item("old", { date_to: "2000-01-01" }), item("On air: {now}")],
    sources: [source({ type: "webhook", rt_template: "{title}" })],
  });
  const fresh = [{ source: source({ type: "webhook" }), value: { artist: "", title: "Song", text: "" } }];
  let turn = null as Turn | null;
  const seen: string[] = [];
  for (let second = 0; second < 80; second += 10) {
    const made = compose(list, fresh, new Date(noon.getTime() + second * 1000), turn);
    turn = made.turn?.turn ?? null;
    seen.push(made.radiotext as string);
  }
  assert.deepEqual(seen, ["one", "two", "On air: Song", "one", "On air: Song", "one", "two", "On air: Song"]);
  const quiet = rotate(list, { set: "", index: 0, round: 0, since: 0 }, null, noon);
  assert.equal(quiet?.text, "two", "the item with {now} is skipped when nothing plays");
  const counted = rotate(programme({ radiotext: [item("x".repeat(63), { by: "count", amount: 4 })] }), null, null, noon);
  assert.deepEqual([counted?.left_s, counted?.left_count], [23, 4]);
  assert.equal(rotate(programme({ radiotext: [item("a", { from: "13:00", to: "14:00" })] }), null, null, noon), null);
  for (const bad of [item("a", { amount: 5 }), item("a", { by: "count", amount: 0 }), item("a", { from: "10:00" }), item("a", { every: 0 })]) {
    assert.equal(parseProgramme(programme({ radiotext: [bad] })), null, JSON.stringify(bad));
  }
});

test("names of the list show the time and the day, and leave them out while the clock is not set", () => {
  const frame = (text: string, align: "left" | "center" | "right" = "left") => ({ enabled: true, text, seconds: 5, align });
  const made = programme({ language: "es", ps: [frame("{name}"), frame("{hhmm}", "center"), frame("{daymonth}", "right"), frame("{wd}")] });
  const christmas = new Date(2026, 11, 24, 9, 5);
  assert.deepEqual(compose(made, [], christmas).ps, ["RADIO", " 09:05", "  24 DIC", "JUE"]);
  assert.match(compose(made, [], christmas).settings, /ps_frame=7: 09:05\n/);
  assert.deepEqual(compose(made, [], new Date(1970, 0, 1)).ps, ["RADIO"]);
  assert.equal(fill("{weekday}", null, "", christmas, "de"), "DONNERSTAG");
  assert.equal(fill("{weekday}", null, "", christmas, "ja"), "THURSDAY");
  assert.equal(parseProgramme(programme({ ps: [{ ...frame("a"), seconds: 1 }] })), null);
});

test("a timetable chooses the whole content, with exceptions by date, over midnight and by hand", () => {
  const frame = (text: string) => ({ enabled: true, text, seconds: 5, align: "left" as const });
  const slot = (name: string, from: string, to: string, more: object = {}) =>
    ({ name, enabled: true, days: [], from, to, priority: 1, ps: [frame(name.toUpperCase())], radiotext: [], sources: [], ...more });
  const made = programme({
    ps: [frame("DEFAULT")],
    slots: [slot("day", "08:00", "20:00", { tp: true, ta: false, pty: 10 }), slot("night", "20:00", "08:00"), slot("xmas", "00:00", "00:00", { date_from: "2026-12-25", date_to: "2026-12-25" })],
  });
  const at = (day: number, hour: number) => compose(made, [], new Date(2026, 11, day, hour, 0));
  assert.deepEqual([at(24, 9).slot, at(24, 23).slot, at(24, 7).slot, at(25, 9).slot], ["day", "night", "night", "xmas"]);
  assert.match(at(24, 9).settings, /pty=10\ntp=1\nta=0\n/);
  assert.equal(at(24, 9).settings.match(/^pty=/gm)?.length, 1);
  assert.equal(activeSlot({ ...made, override: { slot: "", until_ms: new Date(2026, 11, 24, 10, 0).getTime() } }, new Date(2026, 11, 24, 9, 0)), null);
  assert.deepEqual(nextChange(made, new Date(2026, 11, 24, 9, 0)), { at_ms: new Date(2026, 11, 24, 20, 0).getTime(), slot: "night" });
  assert.deepEqual(conflicts(made.slots), []);
  assert.deepEqual(conflicts([slot("a", "22:00", "02:00", { days: [6] }), slot("b", "01:00", "03:00", { days: [0] })]), [["a", "b"]]);
  assert.equal(parseProgramme(programme({ slots: [slot("a", "10:00", "11:00", { pty: 31 })] })), null);
  assert.equal(parseProgramme(programme({ slots: [slot("a", "10:00", "11:00", { ta: true })] })), null);
});

test("the frequency in several forms, with the decimal mark of the language, and left out when unknown", () => {
  const forms = ["{freq}", "{freq_fm}", "{fm_freq}", "{freqfm}", "{freq_mhz}"];
  assert.deepEqual(forms.map((form) => fill(form, null, "", noon, "es", 101.5)), ["101,5", "101,5 FM", "FM 101,5", "101,5FM", "101,5MHZ"]);
  assert.equal(fill("{freq_fm}", null, "", noon, "en", 98), "98.0 FM");
  assert.equal(fill("{freq_fm}", null, "", noon, "en", null), null);
  assert.equal(parseProgramme(programme({ frequency_mhz: 200 })), null);
});

test("everything can be switched off and stays in the programme", () => {
  const frame = { enabled: true, text: "{hhmm}", seconds: 5, align: "left" as const };
  const made = programme({
    ps: [frame], radiotext: [{ text: "list", by: "time", amount: 10, every: 1, enabled: true }], frequency_mhz: 101.5,
    interrupts: [{ enabled: true, from: "00:00", to: "00:00", days: [], radiotext: "notice" }],
    slots: [{ name: "all", enabled: true, from: "00:00", to: "00:00", days: [], priority: 1, ps: [], radiotext: [], sources: [] }],
  });
  assert.equal(compose(made, [], noon).radiotext, "notice");
  const off = compose({ ...made, off: ["interrupts", "slots", "radiotext", "ps"] }, [], noon);
  assert.deepEqual([off.slot, off.ps, off.radiotext, off.settings], [null, null, null, BASE]);
  assert.equal(compose({ ...made, off: ["interrupts", "slots", "clock"] }, [], noon).ps, null);
  const disabled = { ...made, interrupts: [{ ...made.interrupts[0], enabled: false }], slots: [{ ...made.slots[0], enabled: false }], ps: [{ ...frame, enabled: false }] };
  const result = compose(disabled, [], noon);
  assert.deepEqual([result.slot, result.ps, result.radiotext], [null, null, "list"]);
  assert.equal(parseProgramme({ ...made, off: ["everything"] }), null);
  assert.ok(parseProgramme(made));
});

test("a message by the clock comes first, also over midnight and between dates", () => {
  const night = { enabled: true, from: "22:00", to: "02:00", days: [3], radiotext: "night" };
  assert.equal(isOn(night, new Date(2026, 4, 20, 23, 0)), true);
  assert.equal(isOn(night, new Date(2026, 4, 21, 1, 59)), true);
  assert.equal(isOn(night, new Date(2026, 4, 21, 2, 0)), false);
  assert.equal(isOn(night, new Date(2026, 4, 20, 1, 0)), false);
  assert.equal(isOn({ ...night, days: [], date_from: "2026-05-21" }, new Date(2026, 4, 20, 23, 0)), false);
  assert.equal(isOn({ ...night, days: [], date_to: "2026-05-20" }, new Date(2026, 4, 21, 1, 0)), true);
  const made = compose(programme({ interrupts: [{ enabled: true, from: "11:00", to: "13:00", days: [], ps: "NOTICE", radiotext: "Road works" }] }), [], noon);
  assert.deepEqual([made.ps, made.radiotext], [["NOTICE"], "Road works"]);
});

test("texts from outside are converted to the characters of RDS", () => {
  assert.equal(toRds("Beyonc\u00e9 \u2013 \u201cHalo\u201d\u0007 \u{1F600}"), 'Beyoncé - "Halo"');
  assert.equal(toRds("Ω ő ü"), "ő ü");
  assert.deepEqual(extract('{"data":{"now":"A - B"}}', "data.now"), { artist: "A", title: "B", text: "A - B" });
  assert.deepEqual(extract('{"artist":"A","title":"B"}', undefined), { artist: "A", title: "B", text: "A - B" });
  assert.equal(extract("<rss><item><title><![CDATA[News & more]]></title></item></rss>", "item.title").text, "News & more");
  assert.equal(extract("first line\nsecond", undefined).text, "first line");
  assert.throws(() => extract("{broken", undefined), SourceError);
});

test("what a programme and a source may hold", () => {
  assert.ok(parseProgramme(programme()));
  assert.equal(parseProgramme({ ...programme(), extra: 1 }), null);
  assert.equal(parseProgramme({ ...programme(), settings: "no" }), null);
  assert.equal(parseProgramme({ ...programme(), delay_s: 61 }), null);
  assert.equal(parseProgramme({ ...programme(), interrupts: [{ enabled: true, from: "10:00", to: "11:00", days: [] }] }), null);
  for (const bad of [
    source({ type: "mqtt", topic: "music/#" }), source({ type: "mqtt", topic: "nexuswave/tx/command" }), source({ type: "http", url: "ftp://x" }),
    source({ type: "http", url: "https://user:secret@example.com/" }), source({ type: "file", file: "../secret" }), source({ type: "file", file: ".env" }),
    source({ type: "webhook", url: "https://example.com/" }), source({ type: "http", url: "https://example.com/", field: "a..b" }),
  ]) assert.equal(parseSource(bad), null, JSON.stringify(bad));
  assert.ok(parseSource(source({ type: "mqtt", topic: "music/now" })));
});

test("an address inside the network is refused unless its host was allowed", async () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "192.168.0.180", "169.254.169.254", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) assert.equal(isInside(address), true, address);
  assert.equal(isInside("93.184.216.34"), false);
  const none = { allowedHosts: [], folder: null };
  const refused = async (url: string, code: string) => assert.rejects(readSource(source({ type: "http", url }), none), new SourceError(code));
  await refused("https://127.0.0.1/", "address_not_allowed");
  await refused("https://[::1]/", "address_not_allowed");
  await refused("https://localhost/", "address_not_allowed");
  await refused("http://93.184.216.34/", "tls_required");
});

test("HTTP, stream metadata and file are read from local fakes", async (t) => {
  const url = await listen(t, createServer((request, response) => {
    if (request.url === "/json") return void response.end('{"artist":"A","title":"B"}');
    if (request.url === "/moved") return void response.writeHead(302, { location: "/json" }).end();
    if (request.url === "/big") return void response.end("x".repeat(70_000));
    if (request.url === "/icy") {
      const title = Buffer.alloc(32);
      title.write("StreamTitle='C - D';");
      response.writeHead(200, { "icy-metaint": "8" });
      return void response.end(Buffer.concat([Buffer.alloc(8), Buffer.from([2]), title]));
    }
    response.end("plain");
  }));
  const read = (path: string, type: "http" | "icy" = "http") => readSource(source({ type, url: `${url}${path}` }), limits);
  assert.equal((await read("/json")).text, "A - B");
  assert.deepEqual(await read("/icy", "icy"), { artist: "C", title: "D", text: "C - D" });
  await assert.rejects(read("/moved"), new SourceError("status_302"));
  await assert.rejects(read("/big"), new SourceError("too_large"));
  await assert.rejects(read("/json", "icy"), new SourceError("no_metadata"));

  const folder = await mkdtemp(join(tmpdir(), "nexuswave-rds-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "now.txt"), "\ufeffE - F\r\n");
  await mkdir(join(folder, "sub"));
  const file = (name: string, where: string | null = folder) => readSource(source({ type: "file", file: name }), { allowedHosts: [], folder: where });
  assert.equal((await file("now.txt")).title, "F");
  await assert.rejects(file("sub"), new SourceError("no_file"));
  await assert.rejects(file("now.txt", null), new SourceError("no_folder"));
});

test("off until turned on; then one order for each change, not more often than every five seconds", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "nexuswave-live-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const sent: string[] = [];
  let topics: string[] = [];
  const make = async () => new RdsLive({
    limits, folder: await DataDir.open(folder), topics: (found) => (topics = found),
    send: (_node, settings) => sent.push(settings) > 0,
  });
  const live = await make();
  const config = programme({
    sources: [source({ type: "mqtt", topic: "music/now", rt_template: "{text}", blocked: ["bad"], max_age_s: 30 })],
    replace: [{ find: " (Radio Edit)", with: "" }], text_case: "title", delay_s: 2,
  });
  await live.set("rds-1", { ...config, enabled: false }, 0);
  await live.tick(1000);
  assert.equal(sent.length, 0);
  await live.set("rds-1", config, 1000);
  assert.deepEqual(topics, ["music/now"]);
  assert.equal(live.message("other", Buffer.from("x"), 1000), false);
  assert.equal(live.message("music/now", Buffer.from("first SONG (Radio Edit)"), 10_000), true);
  await live.tick(10_500);
  assert.equal(sent.length, 1, "the settings as written while the delay runs");
  await live.tick(10_000 + MIN_SEND_MS + 1000);
  assert.match(sent[1], /radiotext=First Song \(Radio Edit\)|radiotext=First Song/);
  await live.tick(18_000);
  assert.equal(sent.length, 2);
  await live.tick(60_000);
  assert.match(sent[2], /radiotext=hello/, "an old value is dropped");
  live.message("music/now", Buffer.from("a bad word"), 70_000);
  assert.equal(live.status("rds-1", 70_000).sources[0].blocked, true);

  const again = await make();
  await again.load();
  assert.equal(again.status("rds-1", 0).programme.enabled, true);
});

test("the routes keep the addresses from observers and take a value by webhook", async (t) => {
  const admin = "a".repeat(32);
  const live = new RdsLive({ limits, send: () => true });
  const feed = await listen(t, createServer((_request, response) => void response.end("I - J")));
  const args = [new NodeRegistry(), null] as const;
  const app = createApp(...args, undefined, undefined, undefined, undefined, { adminToken: admin, backend: null }, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, live);
  const url = await listen(t, createServer(app));
  const call = (method: string, path: string, body?: unknown, token: string | null = admin) =>
    fetch(`${url}${path}`, {
      method,
      headers: { connection: "close", ...(token === null ? {} : { authorization: `Bearer ${token}` }), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const path = "/api/v1/nodes/rds-1/rds-live";
  assert.equal((await call("GET", path, undefined, null)).status, 401);
  assert.equal((await call("PUT", path, { enabled: true })).status, 400);
  const config = programme({ sources: [source({ type: "webhook", id: "hook", rt_template: "{artist} - {title}" })] });
  assert.equal((await call("PUT", path, config)).status, 200);
  assert.equal((await call("POST", `${path}/sources/hook/value`, { artist: "G", title: "H" })).status, 202);
  assert.equal((await call("POST", `${path}/sources/hook/value`, {})).status, 400);
  assert.equal((await call("POST", `${path}/sources/none/value`, { text: "x" })).status, 404);
  await live.tick(Date.now());
  assert.equal(((await (await call("GET", path)).json()) as { radiotext: string }).radiotext, "G - H");
  const tested = await (await call("POST", "/api/v1/rds-sources/test", { source: source({ type: "http", url: `${feed}/now` }) })).json();
  assert.equal((tested as { ok: boolean }).ok, true);
  const hook = await (await call("POST", "/api/v1/rds-sources/test", { source: source({ type: "webhook" }) })).json();
  assert.deepEqual(hook, { ok: false, error: "nothing_yet", ps: null, radiotext: null });
});
