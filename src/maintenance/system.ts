// NEXUSWAVE-SERVER - the packages of the operating system (Debian), listed and upgraded by the maintenance helper.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// Off unless the helper is told otherwise. A check lists what would change; an upgrade names the list that was seen (its
// digest), so nothing else is installed. Nothing is removed, a new release of the distribution is refused and the machine is
// never restarted.

import { createHash } from "node:crypto";
import type { Reply } from "./engine";

export interface SystemPackage {
  name: string;
  from: string | null;
  to: string;
}

export interface SystemReport {
  state: "running" | "done" | "failed";
  action: "list" | "upgrade";
  finished_at_ms: number | null;
  packages: SystemPackage[];
  /** Names the list; an upgrade has to carry it. */
  digest: string;
  reboot_required: boolean;
  /** Why this list cannot be installed from here ("new_distribution"), or null. */
  blocked: string | null;
  error: string | null;
  /** The last lines apt wrote. */
  log: string[];
}

export interface SystemBackend {
  systemStatus(): Promise<Reply>;
  systemCheck(): Promise<Reply>;
  systemUpgrade(digest: unknown, confirm: unknown): Promise<Reply>;
}

export interface SystemOptions {
  enabled: boolean;
  /** Runs apt-get with these arguments. */
  apt: (args: string[]) => Promise<{ code: number; output: string }>;
  rebootRequired: () => boolean | Promise<boolean>;
  simulated?: boolean;
  now?: () => number;
}

const LOG_LINES = 100;
// Never asks, keeps the settings files a person changed, and waits for another apt instead of failing.
const COMMON = ["-o", "DPkg::Lock::Timeout=300", "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold"];
/** No package is removed by this. */
const UPGRADE = ["upgrade", "--with-new-pkgs"];
const LINE = /^Inst (\S+) (?:\[([^\]]*)\] )?\((\S+) /;

export function parseSimulation(output: string): SystemPackage[] {
  return output
    .split("\n")
    .flatMap((line) => {
      const found = LINE.exec(line);
      return found === null ? [] : [{ name: found[1], from: found[2] ?? null, to: found[3] }];
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export const digestOf = (packages: SystemPackage[]): string =>
  packages.length === 0 ? "" : createHash("sha256").update(packages.map((item) => `${item.name}=${item.to}`).join("\n")).digest("hex");

const major = (version: string): string => version.split(":").at(-1)!.split(/[.+]/)[0];

/** `base-files` carries the number of the release of Debian. */
export const newDistribution = (packages: SystemPackage[]): boolean =>
  packages.some((item) => item.name === "base-files" && item.from !== null && major(item.from) !== major(item.to));

export class SystemPackages implements SystemBackend {
  private report: SystemReport | null = null;
  private busy = false;
  /** Settles when the last check or upgrade is over. */
  finished: Promise<void> = Promise.resolve();

  constructor(private readonly options: SystemOptions) {}

  private view(): Reply {
    return { status: 200, body: { enabled: true, simulated: this.options.simulated === true, report: this.report } };
  }

  async systemStatus(): Promise<Reply> {
    return this.options.enabled ? this.view() : { status: 200, body: { enabled: false } };
  }

  private run(action: SystemReport["action"], work: (report: SystemReport) => Promise<void>): Reply {
    const report: SystemReport = {
      state: "running", action, finished_at_ms: null, packages: [], digest: "", reboot_required: false, blocked: null, error: null, log: [],
    };
    this.report = report;
    this.busy = true;
    this.finished = work(report)
      .catch((error: unknown) => {
        console.error(error);
        report.error = "apt_failed";
      })
      .then(async () => {
        report.reboot_required = await this.options.rebootRequired();
        report.finished_at_ms = (this.options.now ?? Date.now)();
        report.state = report.error === null ? "done" : "failed";
      })
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        this.busy = false;
      });
    return { status: 202, body: { report } };
  }

  /** One call of apt; false, with the reason in the report, when it failed. */
  private async apt(report: SystemReport, args: string[], error: string): Promise<string | null> {
    const { code, output } = await this.options.apt([...COMMON, ...args]);
    report.log = output.split("\n").filter((line) => line.trim() !== "").slice(-LOG_LINES);
    if (code === 0) return output;
    report.error = error;
    return null;
  }

  private async list(report: SystemReport): Promise<boolean> {
    const output = await this.apt(report, ["-s", ...UPGRADE], "apt_failed");
    if (output === null) return false;
    report.packages = parseSimulation(output);
    report.digest = digestOf(report.packages);
    report.blocked = newDistribution(report.packages) ? "new_distribution" : null;
    return true;
  }

  async systemCheck(): Promise<Reply> {
    if (!this.options.enabled) return { status: 403, body: { error: "system_off" } };
    if (this.busy) return { status: 409, body: { error: "busy" } };
    return this.run("list", async (report) => {
      if ((await this.apt(report, ["update"], "lists_failed")) !== null) await this.list(report);
    });
  }

  async systemUpgrade(digest: unknown, confirm: unknown): Promise<Reply> {
    if (!this.options.enabled) return { status: 403, body: { error: "system_off" } };
    if (this.busy) return { status: 409, body: { error: "busy" } };
    if (confirm !== "system") return { status: 400, body: { error: "not_confirmed" } };
    const seen = this.report;
    if (seen === null || seen.state !== "done" || seen.digest === "" || seen.digest !== digest) return { status: 409, body: { error: "no_plan" } };
    if (seen.blocked !== null) return { status: 409, body: { error: seen.blocked } };
    return this.run("upgrade", async (report) => {
      if (!(await this.list(report))) return;
      if (report.digest !== digest) {
        report.error = report.blocked ?? "plan_changed";
        return;
      }
      if ((await this.apt(report, ["-y", ...UPGRADE], "apt_failed")) === null) return;
      report.packages = [];
      report.digest = "";
    });
  }
}

/** A machine that does not exist: one package waits, and upgrading it changes nothing anywhere. */
export function simulatedSystem(): SystemPackages {
  let upgraded = false;
  return new SystemPackages({
    enabled: true,
    simulated: true,
    rebootRequired: () => false,
    apt: async (args) => {
      if (args.includes("-y")) upgraded = true;
      return { code: 0, output: args.includes("-s") && !upgraded ? "Inst openssl [3.0.1-1] (3.0.2-1 Debian:12 [arm64])\n" : "" };
    },
  });
}
