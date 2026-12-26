// NEXUSWAVE-SERVER - the maintenance helper (runs as root, see deploy/). It installs signed packages and nothing else.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, readFile, rm } from "node:fs/promises";
import { promisify } from "node:util";
import { join } from "node:path";
import { Engine } from "./engine";
import { SELF_TEST_MARK, updateHelper } from "./selfUpdate";
import { publicKeyFrom, type Component } from "./package";
import { helperServer } from "./service";
import { SystemPackages } from "./system";

const run = promisify(execFile);
const env = process.env;
// Asked by the running helper before this file replaces it: everything it needs has loaded if this line is reached.
if (process.argv.includes("--self-test")) {
  console.log(SELF_TEST_MARK);
  process.exit(0);
}
const socket = env.NEXUSWAVE_MAINT_SOCKET || "/run/nexuswave-maintenance/helper.sock";
const port = Number(env.NEXUSWAVE_PORT || "18190");
const healthUrl = env.NEXUSWAVE_MAINT_HEALTH_URL || `http://127.0.0.1:${port}/healthz`;
const UNIT = "nexuswave-server.service";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function serverAnswers(): Promise<boolean> {
  try {
    await run("systemctl", ["is-active", "--quiet", UNIT]);
    return (await fetch(healthUrl, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}

/** Well within a minute, and still well some seconds later: a server that starts and dies does not count. */
async function healthy(component: Component): Promise<boolean> {
  if (component !== "server") return true;
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await serverAnswers()) {
      await pause(10_000);
      return serverAnswers();
    }
    await pause(2000);
  }
  return false;
}

/** How long the old helper stays after replacing itself, so that the end of the job can still be read. */
const RESTART_AFTER_MS = 30_000;
const root = env.NEXUSWAVE_MAINT_ROOT || "/opt/nexuswave";

async function replaceHelper(folder: string): Promise<void> {
  if (env.NEXUSWAVE_MAINT_SELF_UPDATE !== "1") return;
  const result = await updateHelper(join(folder, "dist", "maintenance.mjs"), {
    installed: join(root, "maintenance", "maintenance.mjs"),
    trial: async (file) => (await run(process.execPath, [file, "--self-test"], { timeout: 30_000 })).stdout,
  });
  console.log(`maintenance helper self-update: ${result}`);
  // The service starts it again, now the new file, when it ends with an error code.
  if (result === "replaced") setTimeout(() => process.exit(75), RESTART_AFTER_MS);
}

const engine = new Engine({
  root,
  key: publicKeyFrom(env.NEXUSWAVE_UPDATE_PUBLIC_KEY),
  sources: { github: env.NEXUSWAVE_MAINT_GITHUB === "1", package: env.NEXUSWAVE_MAINT_PACKAGE === "1" },
  owner: env.NEXUSWAVE_MAINT_REPO_OWNER || "JuanenRac",
  restart: async (component) => {
    if (component === "server") await run("systemctl", ["restart", UNIT], { timeout: 90_000 });
  },
  healthy,
  serverChanged: replaceHelper,
  installDependencies: async (folder) => {
    await run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: folder, timeout: 600_000 });
  },
});

// apt writes all over the system, which this unit may not: each call runs as a unit of its own, and writes to a file so
// that restarting the helper does not cut it.
const aptLog = join(root, "maintenance", "state", "apt.log");
const system = new SystemPackages({
  enabled: env.NEXUSWAVE_MAINT_SYSTEM === "1",
  rebootRequired: () => existsSync("/var/run/reboot-required"),
  apt: async (args) => {
    await rm(aptLog, { force: true });
    let code = 0;
    try {
      await run("systemd-run", [
        "--quiet", "--wait", "--collect", "-p", `StandardOutput=truncate:${aptLog}`, "-p", "StandardError=inherit",
        "--setenv=DEBIAN_FRONTEND=noninteractive", "--setenv=NEEDRESTART_MODE=l", "--setenv=LC_ALL=C", "apt-get", ...args,
      ], { timeout: 3_600_000 });
    } catch {
      code = 1;
    }
    return { code, output: await readFile(aptLog, "utf8").catch(() => "") };
  },
});

await engine.recover();
await rm(socket, { force: true });
helperServer(engine, system).listen(socket, () => {
  void chmod(socket, 0o660);
  console.log(`NEXUSWAVE maintenance helper on ${socket}`);
});
