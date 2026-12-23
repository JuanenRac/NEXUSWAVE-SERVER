// NEXUSWAVE-SERVER - who did what: one JSON line per action, in the data folder. Never a password, a code or a token.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { appendFile, readFile, rename, stat } from "node:fs/promises";

export interface AuditEntry {
  at: string;
  /** The account, "admin-token", or null when nobody was recognised. */
  actor: string | null;
  address: string;
  action: string;
  status: number;
  target?: string;
}

const MEMORY_ENTRIES = 500;

/** Without a file the last entries are kept in memory and `persistent` says so. A full file is kept once, with ".1". */
export class AuditLog {
  private readonly memory: AuditEntry[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string | null = null, private readonly maxBytes = 5_000_000, private readonly now: () => number = Date.now) {}

  get persistent(): boolean {
    return this.file !== null;
  }

  write(entry: Omit<AuditEntry, "at">): void {
    const line: AuditEntry = { at: new Date(this.now()).toISOString(), ...entry };
    console.log(`audit: ${line.action} by ${line.actor ?? "?"} from ${line.address}: ${line.status}`);
    const file = this.file;
    if (file === null) {
      this.memory.push(line);
      if (this.memory.length > MEMORY_ENTRIES) this.memory.shift();
      return;
    }
    this.queue = this.queue
      .then(async () => {
        const size = await stat(file).then((found) => found.size, () => 0);
        if (size >= this.maxBytes) await rename(file, `${file}.1`);
        await appendFile(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
      })
      .catch((error: unknown) => console.error(error));
  }

  /** Resolves when nothing is being written any more, also what was added while waiting. */
  async flush(): Promise<void> {
    let pending: Promise<unknown>;
    do {
      pending = this.queue;
      await pending;
    } while (pending !== this.queue);
  }

  /** The newest entries first. */
  async read(limit: number): Promise<AuditEntry[]> {
    if (this.file === null) return this.memory.slice(-limit).reverse();
    await this.queue;
    const found: AuditEntry[] = [];
    for (const path of [this.file, `${this.file}.1`]) {
      const lines = (await readFile(path, "utf8").catch(() => "")).split("\n").reverse();
      for (const line of lines) {
        if (found.length >= limit) return found;
        try {
          found.push(JSON.parse(line) as AuditEntry);
        } catch {
          // an empty line, or one cut by a power loss
        }
      }
    }
    return found;
  }
}
