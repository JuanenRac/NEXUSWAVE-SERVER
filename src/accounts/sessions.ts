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
    /** Sessions one account may hold at once; 0: only the limit of all of them. */
    private readonly perAccount = 16,
  ) {}

  /** A new token; only its digest is kept. */
  create(name: string): string {
    const token = randomBytes(32).toString("base64url");
    const now = this.clock();
    this.dropExpired(now);
    // An account that signs in over and over ends its own oldest sessions, not those of the others.
    if (this.perAccount > 0) {
      const own = [...this.sessions].filter(([, session]) => session.name === name);
      for (const [key] of own.slice(0, Math.max(0, own.length - this.perAccount + 1))) this.sessions.delete(key);
    }
    if (this.sessions.size >= MAX_SESSIONS) this.sessions.delete(this.sessions.keys().next().value as string);
    this.sessions.set(digest(token), { name, until: now + this.maxMs, used: now });
    return token;
  }

  private expired(session: { until: number; used: number }, now: number): boolean {
    return now >= session.until || now - session.used >= this.idleMs;
  }

  private dropExpired(now: number): void {
    for (const [key, session] of this.sessions) if (this.expired(session, now)) this.sessions.delete(key);
  }

  /** The name the token was given to, or null when it is unknown, too old or unused for too long. */
  who(token: string, use = true): string | null {
    const key = digest(token);
    const session = this.sessions.get(key);
    if (session === undefined) return null;
    const now = this.clock();
    if (this.expired(session, now)) {
      this.sessions.delete(key);
      return null;
    }
    if (use) session.used = now;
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
