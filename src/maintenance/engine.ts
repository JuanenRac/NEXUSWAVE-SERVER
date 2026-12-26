// NEXUSWAVE-SERVER - installing a new version of the server or of Studio, and going back.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// Each program lives in <root>/<component>/releases/<version> and <root>/<component>/current points to the one that runs.
// A package is staged and verified first (a "plan"); only then it can be applied. Applying unpacks beside the running version,
// moves the link, restarts and checks; a new version that is not well is replaced by the previous one.

import { randomBytes, type KeyObject } from "node:crypto";
import { createWriteStream } from "node:fs";
import { appendFile, cp, mkdir, readFile, readlink, readdir, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  COMPONENTS, Rejected, VERSION, isComponent, parseSignature, verifyPackage, writeEntries, type Component, type Signature,
} from "./package";

export const PLAN_MS = 60 * 60_000;
const REPOSITORIES: Record<Component, string> = { server: "NEXUSWAVE-SERVER", studio: "NEXUSWAVE-STUDIO" };
const MAX_SIGNATURE_BYTES = 4096;

export interface Reply {
  status: number;
  body: unknown;
}

/** What the routes of the server talk to: the engine itself (simulator) or the client of the helper. */
export interface UpdateBackend {
  status(): Promise<Reply>;
  check(component: unknown): Promise<Reply>;
  upload(component: unknown, signatureText: string, body: Readable): Promise<Reply>;
  apply(plan: unknown, confirm: unknown): Promise<Reply>;
  rollback(component: unknown, confirm: unknown): Promise<Reply>;
}

export interface EngineOptions {
  root: string;
  key: KeyObject | null;
  sources: { github: boolean; package: boolean };
  owner?: string;
  maxBytes?: number;
  simulated?: boolean;
  fetcher?: typeof fetch;
  /** Restarts the service of the component. Studio is static files and needs nothing. */
  restart: (component: Component) => Promise<void>;
  /** True when the component is well after a restart. */
  healthy: (component: Component) => Promise<boolean>;
  /** Puts node_modules in a new server folder when they cannot be copied from the running one. */
  installDependencies: (folder: string) => Promise<void>;
  /** After a job on the server ended well, with the folder of the version that runs now. */
  serverChanged?: (folder: string) => Promise<void>;
  now?: () => number;
}

interface Plan {
  id: string;
  component: Component;
  version: string;
  current: string;
  source: "github" | "package";
  signature: Signature;
  file: string;
  expires: number;
}

export interface Job {
  kind: "update" | "rollback";
  component: Component;
  version: string;
  from: string;
  state: "running" | "done" | "failed";
  step: string;
  error: string | null;
  rolledBack: boolean;
}

const parts = (version: string): number[] => version.split(".").map(Number);
export function newer(candidate: string, installed: string): boolean {
  const [a, b] = [parts(candidate), parts(installed)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

const readJson = async <T>(path: string): Promise<T | null> => {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
};

export class Engine implements UpdateBackend {
  private plan: Plan | null = null;
  private job: Job | null = null;
  private busy = false;
  /** Settles when the job of the last apply or rollback is over. */
  finished: Promise<void> = Promise.resolve();

  constructor(private readonly options: EngineOptions) {}

  private get now(): number {
    return (this.options.now ?? Date.now)();
  }

  private get state(): string {
    return join(this.options.root, "maintenance", "state");
  }

  private releases(component: Component): string {
    return join(this.options.root, component, "releases");
  }

  private link(component: Component): string {
    return join(this.options.root, component, "current");
  }

  async installed(component: Component): Promise<string | null> {
    try {
      const version = basename((await readlink(this.link(component))).replace(/[\\/]+$/, ""));
      return VERSION.test(version) ? version : null;
    } catch {
      return null;
    }
  }

  private async previous(): Promise<Partial<Record<Component, string>>> {
    return (await readJson<Partial<Record<Component, string>>>(join(this.state, "previous.json"))) ?? {};
  }

  private async point(component: Component, version: string): Promise<void> {
    const link = this.link(component);
    const next = `${link}.next`;
    await rm(next, { force: true });
    // A junction needs no privilege on Windows; on Linux the type is ignored.
    await symlink(join(this.releases(component), version), next, "junction");
    try {
      await rename(next, link);
    } catch {
      // Windows does not rename over a link.
      await unlink(link);
      await rename(next, link);
    }
  }

  async status(): Promise<Reply> {
    const previous = await this.previous();
    const components: Record<string, unknown> = {};
    for (const component of COMPONENTS) {
      components[component] = { installed: await this.installed(component), previous: previous[component] ?? null };
    }
    let history: unknown[] = [];
    try {
      const lines = (await readFile(join(this.state, "history.jsonl"), "utf8")).trim().split("\n");
      history = lines.slice(-20).map((line) => JSON.parse(line) as unknown).reverse();
    } catch {
      // nothing was installed yet
    }
    const plan = this.plan !== null && this.plan.expires > this.now ? this.plan : null;
    return {
      status: 200,
      body: {
        simulated: this.options.simulated === true,
        sources: this.options.sources,
        keyConfigured: this.options.key !== null,
        components,
        plan: plan === null ? null : this.view(plan),
        job: this.job,
        history,
      },
    };
  }

  private view(plan: Plan) {
    return { id: plan.id, component: plan.component, version: plan.version, current: plan.current, source: plan.source, sha256: plan.signature.sha256 };
  }

  private async guarded(work: () => Promise<Reply>): Promise<Reply> {
    if (this.busy) return { status: 409, body: { error: "busy" } };
    this.busy = true;
    try {
      return await work();
    } catch (error) {
      if (error instanceof Rejected) return { status: error.status, body: { error: error.code } };
      console.error(error);
      return { status: 500, body: { error: "failed" } };
    } finally {
      this.busy = false;
    }
  }

  private async emptyStaging(): Promise<string> {
    const folder = join(this.state, "staging");
    this.plan = null;
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    return folder;
  }

  private async save(body: Readable, path: string): Promise<void> {
    const limit = this.options.maxBytes ?? 100 * 1024 * 1024;
    let size = 0;
    // What is over the limit is read and dropped: cutting the request would also cut the answer to it.
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (size > limit) done();
        else done(null, chunk);
      },
      flush(done) {
        done(size > limit ? new Rejected("too_large", 413) : null);
      },
    });
    await pipeline(body, counted, createWriteStream(path));
  }

  /** Verifies a staged file and keeps it as the plan. Nothing is installed here. */
  private async planFor(component: Component, file: string, signature: Signature, source: Plan["source"]): Promise<Reply> {
    if (signature.component !== component) throw new Rejected("wrong_component");
    const current = await this.installed(component);
    if (current === null) throw new Rejected("not_installed", 409);
    await verifyPackage(file, signature, this.options.key);
    if (!newer(signature.version, current)) throw new Rejected("not_newer", 409);
    this.plan = {
      id: randomBytes(12).toString("hex"), component, version: signature.version, current, source, signature, file, expires: this.now + PLAN_MS,
    };
    return { status: 200, body: { plan: this.view(this.plan) } };
  }

  private async download(url: string, path: string | null): Promise<string> {
    const response = await (this.options.fetcher ?? fetch)(url, {
      headers: { "user-agent": "nexuswave-maintenance" }, signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok || response.body === null) throw new Rejected("download_failed", 502);
    if (path !== null) {
      await this.save(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), path);
      return "";
    }
    const text = await response.text();
    if (text.length > MAX_SIGNATURE_BYTES) throw new Rejected("bad_signature_file");
    return text;
  }

  check(component: unknown): Promise<Reply> {
    return this.guarded(async () => {
      if (!this.options.sources.github) throw new Rejected("source_off", 403);
      if (!isComponent(component)) throw new Rejected("unknown_component", 400);
      const current = await this.installed(component);
      if (current === null) throw new Rejected("not_installed", 409);
      const url = `https://api.github.com/repos/${this.options.owner ?? "JuanenRac"}/${REPOSITORIES[component]}/releases/latest`;
      const response = await (this.options.fetcher ?? fetch)(url, {
        headers: { accept: "application/vnd.github+json", "user-agent": "nexuswave-maintenance" }, signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Rejected("download_failed", 502);
      const release = (await response.json()) as { tag_name?: unknown; assets?: { name?: unknown; browser_download_url?: unknown }[] };
      const version = String(release.tag_name ?? "").replace(/^v/, "");
      if (!VERSION.test(version)) throw new Rejected("download_failed", 502);
      if (!newer(version, current)) return { status: 200, body: { upToDate: true, current, latest: version } };
      const asset = (name: string): string => {
        const found = (release.assets ?? []).find((item) => item.name === name)?.browser_download_url;
        if (typeof found !== "string" || !found.startsWith("https://github.com/")) throw new Rejected("missing_signature");
        return found;
      };
      const name = `nexuswave-${component}-${version}.tgz`;
      const signatureUrl = asset(`${name}.sig.json`);
      const packageUrl = asset(name);
      const signature = parseSignature(await this.download(signatureUrl, null));
      if (signature.version !== version) throw new Rejected("bad_signature_file");
      const file = join(await this.emptyStaging(), name);
      await this.download(packageUrl, file);
      return this.planFor(component, file, signature, "github");
    });
  }

  upload(component: unknown, signatureText: string, body: Readable): Promise<Reply> {
    return this.guarded(async () => {
      if (!this.options.sources.package) throw new Rejected("source_off", 403);
      if (!isComponent(component)) throw new Rejected("unknown_component", 400);
      const signature = parseSignature(signatureText);
      const file = join(await this.emptyStaging(), "upload.tgz");
      try {
        await this.save(body, file);
        return await this.planFor(component, file, signature, "package");
      } catch (error) {
        await rm(file, { force: true });
        throw error;
      }
    });
  }

  private start(job: Job, work: () => Promise<void>): Reply {
    this.job = job;
    this.busy = true;
    this.finished = work()
      .then(
        () => {
          job.state = "done";
        },
        (error: unknown) => {
          job.state = "failed";
          job.error = error instanceof Rejected ? error.code : "failed";
          if (!(error instanceof Rejected)) console.error(error);
        },
      )
      .then(async () => {
        const line = { at: new Date(this.now).toISOString(), kind: job.kind, component: job.component, from: job.from, to: job.version, result: job.state, error: job.error };
        await mkdir(this.state, { recursive: true });
        await appendFile(join(this.state, "history.jsonl"), `${JSON.stringify(line)}\n`);
      })
      .catch((error: unknown) => console.error(error))
      .then(async () => {
        if (job.state !== "done" || job.component !== "server") return;
        await this.options.serverChanged?.(join(this.releases("server"), job.version));
      })
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        this.busy = false;
      });
    return { status: 202, body: { job } };
  }

  /** Moves the link from one version to another, restarts and checks; a version that is not well is undone. */
  private async switchTo(job: Job): Promise<void> {
    const pending = join(this.state, "pending.json");
    await writeFile(pending, JSON.stringify({ component: job.component, from: job.from, to: job.version }));
    job.step = "switch";
    let well = false;
    try {
      await this.point(job.component, job.version);
      job.step = "restart";
      await this.options.restart(job.component);
      job.step = "health";
      well = await this.options.healthy(job.component);
    } catch (error) {
      console.error(error);
    }
    if (!well) {
      job.step = "rollback";
      await this.point(job.component, job.from);
      await this.options.restart(job.component);
      job.rolledBack = true;
      await rm(pending, { force: true });
      throw new Rejected((await this.options.healthy(job.component)) ? "unhealthy_rolled_back" : "unhealthy_after_rollback");
    }
    await writeFile(join(this.state, "previous.json"), JSON.stringify({ ...(await this.previous()), [job.component]: job.from }));
    await rm(pending, { force: true });
    job.step = "finished";
  }

  async apply(planId: unknown, confirm: unknown): Promise<Reply> {
    const plan = this.plan;
    if (this.busy) return { status: 409, body: { error: "busy" } };
    if (plan === null || plan.id !== planId || plan.expires <= this.now) return { status: 409, body: { error: "no_plan" } };
    if (confirm !== plan.component) return { status: 400, body: { error: "not_confirmed" } };
    if (!(this.options.sources[plan.source])) return { status: 403, body: { error: "source_off" } };
    this.plan = null;
    const job: Job = { kind: "update", component: plan.component, version: plan.version, from: plan.current, state: "running", step: "verify", error: null, rolledBack: false };
    return this.start(job, async () => {
      if ((await this.installed(plan.component)) !== plan.current) throw new Rejected("changed_since_check");
      // Checked again: what is unpacked is what was signed, whatever happened to the staged file since.
      const entries = await verifyPackage(plan.file, plan.signature, this.options.key);
      job.step = "unpack";
      const folder = join(this.releases(plan.component), plan.version);
      await rm(folder, { recursive: true, force: true });
      try {
        await writeEntries(entries, folder);
        if (plan.component === "server") {
          job.step = "dependencies";
          await this.dependencies(join(this.releases(plan.component), plan.current), folder);
        }
        await this.switchTo(job);
      } catch (error) {
        if ((await this.installed(plan.component)) !== plan.version) await rm(folder, { recursive: true, force: true });
        throw error;
      }
      await this.prune(plan.component, [plan.version, plan.current]);
      await rm(plan.file, { force: true });
    });
  }

  /** The dependencies of the running version serve the new one when the lock file says they are the same. */
  private async dependencies(from: string, to: string): Promise<void> {
    const lock = async (folder: string): Promise<string> => {
      const data = await readJson<{ packages?: Record<string, unknown> }>(join(folder, "package-lock.json"));
      const { "": _own, ...others } = data?.packages ?? {};
      return JSON.stringify(others);
    };
    if ((await lock(from)) === (await lock(to))) {
      try {
        await cp(join(from, "node_modules"), join(to, "node_modules"), { recursive: true, verbatimSymlinks: true });
        return;
      } catch {
        // the running version has none to copy
      }
    }
    await this.options.installDependencies(to);
  }

  private async prune(component: Component, keep: string[]): Promise<void> {
    for (const name of await readdir(this.releases(component))) {
      if (VERSION.test(name) && !keep.includes(name)) await rm(join(this.releases(component), name), { recursive: true, force: true });
    }
  }

  async rollback(component: unknown, confirm: unknown): Promise<Reply> {
    if (!isComponent(component)) return { status: 400, body: { error: "unknown_component" } };
    if (confirm !== component) return { status: 400, body: { error: "not_confirmed" } };
    if (this.busy) return { status: 409, body: { error: "busy" } };
    this.busy = true;
    const current = await this.installed(component);
    const target = (await this.previous())[component];
    const there = target !== undefined && VERSION.test(target) && (await readdir(this.releases(component)).catch(() => [] as string[])).includes(target);
    if (current === null || !there || target === current) {
      this.busy = false;
      return { status: 409, body: { error: "nothing_to_go_back_to" } };
    }
    this.plan = null;
    const job: Job = { kind: "rollback", component, version: target, from: current, state: "running", step: "switch", error: null, rolledBack: false };
    return this.start(job, () => this.switchTo(job));
  }

  /** At start: a run cut in the middle (power loss) is undone. */
  async recover(): Promise<void> {
    await mkdir(this.state, { recursive: true });
    const path = join(this.state, "pending.json");
    const pending = await readJson<{ component?: unknown; from?: unknown }>(path);
    if (pending === null) return;
    if (isComponent(pending.component) && typeof pending.from === "string" && VERSION.test(pending.from)) {
      await this.point(pending.component, pending.from);
      await this.options.restart(pending.component);
    }
    await rm(path, { force: true });
  }
}
