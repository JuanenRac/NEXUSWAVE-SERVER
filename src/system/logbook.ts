// NEXUSWAVE-SERVER - the last lines the server printed, kept in memory to be read and downloaded. Secrets are cut out on the way in.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { format } from "node:util";

export interface LogLine {
  at: string;
  level: "info" | "warn" | "error";
  text: string;
}

const LINE_MAX = 2000;

export class Logbook {
  private readonly lines: LogLine[] = [];
  private readonly secrets: string[];

  constructor(secrets: (string | null)[] = [], private readonly maxLines = 1000, private readonly now: () => number = Date.now) {
    this.secrets = secrets.filter((value): value is string => value !== null && value.length > 0);
  }

  /** The text without the configured secrets, bearer headers, or the user and password of an address. */
  clean(text: string): string {
    let found = text;
    for (const secret of this.secrets) found = found.split(secret).join("[secret]");
    return found.replace(/Bearer\s+[!-~]+/g, "Bearer [secret]").replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s\x22\x27]*@/gi, "$1[secret]@");
  }

  add(level: LogLine["level"], text: string): void {
    // Cut after cleaning: a secret split by the limit would no longer be recognised.
    this.lines.push({ at: new Date(this.now()).toISOString(), level, text: this.clean(text).slice(0, LINE_MAX) });
    if (this.lines.length > this.maxLines) this.lines.shift();
  }

  /** The newest lines, oldest first. */
  read(limit = this.maxLines): LogLine[] {
    return limit > 0 ? this.lines.slice(-limit) : [];
  }

  /** Keeps a copy of everything printed through the console, which still goes where it went. */
  capture(target: Pick<Console, "log" | "warn" | "error"> = console): void {
    const levels = [["log", "info"], ["warn", "warn"], ["error", "error"]] as const;
    for (const [method, level] of levels) {
      const print = target[method].bind(target);
      target[method] = (...args: unknown[]): void => {
        this.add(level, format(...args));
        print(...args);
      };
    }
  }
}
