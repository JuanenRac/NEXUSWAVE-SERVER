// NEXUSWAVE-SERVER - the machine and the server as they are now. What the platform does not tell is null.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { readFile, statfs } from "node:fs/promises";
import { cpus, freemem, loadavg, platform, arch, totalmem, uptime } from "node:os";
import packageInfo from "../../package.json" with { type: "json" };

export interface SystemInfo {
  name: string;
  version: string;
  node: string;
  platform: string;
  arch: string;
  uptime_s: number;
  host_uptime_s: number;
  cpus: number;
  load: number[] | null;
  memory: { total: number; free: number; server: number };
  disk: { total: number; free: number } | null;
  temperature_c: number | null;
}

export const TEMPERATURE_FILE = "/sys/class/thermal/thermal_zone0/temp";

async function temperature(file: string): Promise<number | null> {
  const text = await readFile(file, "utf8").catch(() => "");
  const value = Number(text.trim()) / 1000;
  return text.trim() !== "" && Number.isFinite(value) ? value : null;
}

/** `folder` is the data folder: the disk reported is the one that holds it. */
export async function systemInfo(folder: string | null, temperatureFile = TEMPERATURE_FILE): Promise<SystemInfo> {
  const space = folder === null ? null : await statfs(folder).catch(() => null);
  return {
    name: packageInfo.name,
    version: packageInfo.version,
    node: process.versions.node,
    platform: platform(),
    arch: arch(),
    uptime_s: Math.floor(process.uptime()),
    host_uptime_s: Math.floor(uptime()),
    cpus: cpus().length,
    load: platform() === "win32" ? null : loadavg(),
    memory: { total: totalmem(), free: freemem(), server: process.memoryUsage().rss },
    disk: space === null ? null : { total: space.blocks * space.bsize, free: space.bavail * space.bsize },
    temperature_c: await temperature(temperatureFile),
  };
}
