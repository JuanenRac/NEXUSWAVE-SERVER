// NEXUSWAVE-SERVER - limit of failed authentications per client address.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

/**
 * Requests of each client in a window that starts with the first one; past the limit the client waits for the end of the
 * window. A limit of 0 switches it off, which is what this class does when it is given none: the server gives it the setting,
 * 300 a minute unless set otherwise. The table is bounded as the one below is.
 */
export class RequestLimiter {
  private readonly clients = new Map<string, { count: number; since: number }>();

  constructor(
    private readonly maxRequests = 0,
    private readonly windowMs = 60_000,
    private readonly clock: () => number = () => performance.now(),
    private readonly maxClients = 1024,
  ) {}

  /** Counts one request: 0 when it may go on, otherwise the milliseconds to wait. */
  take(client: string): number {
    if (this.maxRequests === 0) return 0;
    const now = this.clock();
    const entry = this.clients.get(client);
    if (entry !== undefined && now - entry.since < this.windowMs) {
      entry.count += 1;
      return entry.count > this.maxRequests ? entry.since + this.windowMs - now : 0;
    }
    this.clients.delete(client);
    if (this.clients.size >= this.maxClients) this.clients.delete(this.clients.keys().next().value as string);
    this.clients.set(client, { count: 1, since: now });
    return 0;
  }
}

/**
 * Counts the failed attempts of each client in a window that starts with the first one. At the limit the client is refused
 * until the window ends, with a right token too, so that guessing cannot go on. A limit of 0 switches it off. The table is
 * bounded: when it is full the oldest entry is forgotten. A success does not clear the count.
 */
export class FailureLimiter {
  private readonly clients = new Map<string, { count: number; since: number }>();

  constructor(
    private readonly maxFailures = 10,
    private readonly windowMs = 60_000,
    private readonly clock: () => number = () => performance.now(),
    private readonly maxClients = 1024,
  ) {}

  /** Milliseconds the client still has to wait; 0 when it may try. */
  retryAfterMs(client: string): number {
    const entry = this.clients.get(client);
    if (entry === undefined) return 0;
    const left = entry.since + this.windowMs - this.clock();
    if (left <= 0) {
      this.clients.delete(client);
      return 0;
    }
    return entry.count >= this.maxFailures ? left : 0;
  }

  fail(client: string): void {
    if (this.maxFailures === 0) return;
    const entry = this.clients.get(client);
    if (entry !== undefined && this.clock() - entry.since < this.windowMs) {
      entry.count += 1;
      return;
    }
    this.clients.delete(client);
    if (this.clients.size >= this.maxClients) this.clients.delete(this.clients.keys().next().value as string);
    this.clients.set(client, { count: 1, since: this.clock() });
  }
}
