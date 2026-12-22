// NEXUSWAVE-SERVER - who is signed in, in memory only: a restart signs everybody out.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { createHash, randomBytes } from "node:crypto";

const MAX_SESSIONS = 256;
const digest = (token: string): string => createHash("sha256").update(token).digest("hex");

export class Sessions {
  private readonly sessions = new Map<string, { name: string; until: number; used: number }>();

  constructor(
    private readonly idleMs = 30 * 60_000,
    private readonly maxMs = 12 * 3_600_000,
    private readonly clock: () => number = () => performance.now(),
  ) {}

  /** A new token; only its digest is kept. */
  create(name: string): string {
    const token = randomBytes(32).toString("base64url");
    const now = this.clock();
    if (this.sessions.size >= MAX_SESSIONS) this.sessions.delete(this.sessions.keys().next().value as string);
    this.sessions.set(digest(token), { name, until: now + this.maxMs, used: now });
    return token;
  }

  /** The name the token was given to, or null when it is unknown, too old or unused for too long. */
  who(token: string): string | null {
    const key = digest(token);
    const session = this.sessions.get(key);
    if (session === undefined) return null;
    const now = this.clock();
    if (now >= session.until || now - session.used >= this.idleMs) {
      this.sessions.delete(key);
      return null;
    }
    session.used = now;
    return session.name;
  }

  end(token: string): void {
    this.sessions.delete(digest(token));
  }

  /** Signs a user out everywhere, except the session of `keep`. */
  endUser(name: string, keep: string | null = null): void {
    const kept = keep === null ? null : digest(keep);
    for (const [key, session] of this.sessions) if (session.name === name && key !== kept) this.sessions.delete(key);
  }

  endAll(): void {
    this.sessions.clear();
  }
}
