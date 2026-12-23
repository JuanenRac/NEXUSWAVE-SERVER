// NEXUSWAVE-SERVER - the data folder: small JSON files, written whole and readable by the server only.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

export class DataDir {
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(readonly path: string) {}

  static async open(path: string): Promise<DataDir> {
    await mkdir(path, { recursive: true, mode: 0o700 });
    return new DataDir(path);
  }

  file(name: string): string {
    return join(this.path, name);
  }

  /** Null when the file does not exist. A file that cannot be read or parsed is an error: it must not pass for an empty one. */
  async read(name: string): Promise<unknown> {
    try {
      return JSON.parse(await readFile(this.file(name), "utf8")) as unknown;
    } catch (error) {
      if (missing(error)) return null;
      throw new Error(`cannot read ${this.file(name)}: ${(error as Error).message}`);
    }
  }

  /** Writes beside the file and renames, so a power cut leaves the old or the new content. Writes run one after another. */
  write(name: string, data: unknown): Promise<void> {
    const work = this.queue.then(async () => {
      const next = this.file(`${name}.next`);
      await writeFile(next, `${JSON.stringify(data)}\n`, { mode: 0o600, flush: true });
      await rename(next, this.file(name));
    });
    this.queue = work.catch(() => {});
    return work;
  }

  /** Resolves when nothing is being written any more, also what was added while waiting. */
  async flush(): Promise<void> {
    let pending: Promise<unknown>;
    do {
      pending = this.queue;
      await pending;
    } while (pending !== this.queue);
  }

  /** The key that seals the secrets kept here; made on first use. */
  async key(): Promise<Buffer> {
    const path = this.file("secret.key");
    try {
      await writeFile(path, randomBytes(32), { mode: 0o600, flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const key = await readFile(path);
    if (key.length !== 32) throw new Error(`${path} is not a key of 32 bytes`);
    return key;
  }
}
