// NEXUSWAVE-SERVER - the maintenance helper (runs as root, see deploy/). It installs signed packages and nothing else.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { execFile } from "node:child_process";
import { chmod, rm } from "node:fs/promises";
import { promisify } from "node:util";
import { Engine } from "./engine";
import { publicKeyFrom, type Component } from "./package";
import { helperServer } from "./service";

const run = promisify(execFile);
const env = process.env;
const socket = env.NEXUSWAVE_MAINT_SOCKET || "/run/nexuswave-maintenance/helper.sock";
const port = Number(env.NEXUSWAVE_PORT || "18090");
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

const engine = new Engine({
  root: env.NEXUSWAVE_MAINT_ROOT || "/opt/nexuswave",
  key: publicKeyFrom(env.NEXUSWAVE_UPDATE_PUBLIC_KEY),
  sources: { github: env.NEXUSWAVE_MAINT_GITHUB === "1", package: env.NEXUSWAVE_MAINT_PACKAGE === "1" },
  owner: env.NEXUSWAVE_MAINT_REPO_OWNER || "JuanenRac",
  restart: async (component) => {
    if (component === "server") await run("systemctl", ["restart", UNIT], { timeout: 90_000 });
  },
  healthy,
  installDependencies: async (folder) => {
    await run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: folder, timeout: 600_000 });
  },
});

await engine.recover();
await rm(socket, { force: true });
helperServer(engine).listen(socket, () => {
  void chmod(socket, 0o660);
  console.log(`NEXUSWAVE maintenance helper on ${socket}`);
});
