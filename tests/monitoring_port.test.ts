// NEXUSWAVE-SERVER - the port the updater tries before it turns the monitoring web page on. Nothing is installed.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// The updater is driven with a socket that only notes what it was asked for and then says the port is taken.
const script = `
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import update

class Probe:
    def __init__(self, *a): pass
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def setsockopt(self, *a): pass
    def bind(self, address):
        print("bind", address[0], address[1])
        raise OSError(98, "taken")

root = Path(sys.argv[2])
update.PREFIX = root
update.UNITS = root
update.MONITORING_DROP_IN = root / "absent.conf"
update.running = lambda component: "1.0.0"
update.socket.socket = Probe
(root / update.MONITORING_UNIT).write_text("")
try:
    update.monitoring_web_on()
except update.Stop as error:
    print("stop", error)
`;

const python: [string, string[]] = process.platform === "win32" ? ["py", ["-3"]] : ["python3", []];
const skip = spawnSync(python[0], [...python[1], "--version"]).status !== 0;

async function probed(settings: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nx-port-"));
  await mkdir(join(root, "etc"));
  await writeFile(join(root, "etc", "web.env"), settings);
  const run = spawnSync(python[0], [...python[1], "-I", "-B", "-c", script, join(import.meta.dirname, "..", "deploy"), root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.replace(/\r/g, "");
}

test("the port of the monitoring page is tried only on the address the page will listen on", { skip }, async () => {
  assert.match(await probed(""), /^bind 127\.0\.0\.1 18195\nstop port 18195 is not free on 127\.0\.0\.1/);
  assert.match(await probed("NEXUSWAVE_WEB_HOST=192.0.2.7\n"), /^bind 192\.0\.2\.7 18195\n/);
});
