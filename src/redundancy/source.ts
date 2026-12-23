// NEXUSWAVE-SERVER - the main and backup chains the server answers for: none, or a simulated one. No node reports them yet.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { performance } from "node:perf_hooks";
import { LEGS, RedundancyController, redundancyConfig, type LegName, type LegObservation, type RedundancyConfig } from "./controller";

export const SIMULATED_CHAIN_ID = "program-sim";
/** In each cycle of the simulation the link of the main leg is lost from the first moment to the second. */
export const SIM_CYCLE_MS = 600_000;
export const SIM_LOST_FROM_MS = 60_000;
export const SIM_LOST_TO_MS = 90_000;
/** How often the rules are applied; shorter than the hold-off times of the defaults. */
export const TICK_MS = 500;

/** Milliseconds since 1970 that never go back, as the controller asks, even when the clock of the machine is set. */
export function steadyClock(): () => number {
  const origin = Date.now() - performance.now();
  return () => Math.floor(origin + performance.now());
}

export class Redundancy {
  constructor(
    readonly simulated: boolean,
    private readonly controllers: RedundancyController[],
    readonly now: () => number,
    private readonly observe: (controller: RedundancyController, nowMs: number) => void = () => {},
  ) {}

  /** Takes what is known of every chain and applies the rules; returns the time it used. */
  tick(): number {
    const nowMs = this.now();
    for (const controller of this.controllers) {
      this.observe(controller, nowMs);
      controller.evaluate(nowMs);
    }
    return nowMs;
  }

  list(): { chains: ReturnType<RedundancyController["status"]>[]; simulated: boolean } {
    const nowMs = this.tick();
    return { chains: this.controllers.map((controller) => controller.status(nowMs)), simulated: this.simulated };
  }

  /** The chain with its state brought up to date, and that time; null when there is no such chain. */
  find(chainId: string): { controller: RedundancyController; nowMs: number } | null {
    const controller = this.controllers.find((item) => item.chainId === chainId);
    return controller === undefined ? null : { controller, nowMs: this.tick() };
  }
}

/** Nothing reports a chain: the server does not invent one. */
export const noRedundancy = (): Redundancy => new Redundancy(false, [], steadyClock());

/** What a leg of the simulation reports: a pure function of the time since the start. Nothing here was measured. */
export function simulatedLeg(leg: LegName, sinceStartMs: number, nowMs: number): LegObservation {
  const phase = sinceStartMs % SIM_CYCLE_MS;
  const lost = leg === "main" && phase >= SIM_LOST_FROM_MS && phase < SIM_LOST_TO_MS;
  return { observed_ms: nowMs, link: lost ? "lost" : "up", status: "ok", level_dbfs: leg === "main" ? -18 : -19 };
}

/** One chain whose main leg loses its link for a while in each cycle, so that the switch rules can be seen at work. */
export function simulatedRedundancy(config: RedundancyConfig = redundancyConfig(), now: () => number = steadyClock()): Redundancy {
  const startedMs = now();
  const controller = new RedundancyController(SIMULATED_CHAIN_ID, startedMs, config, "main", "nexuswave-server");
  const service = new Redundancy(true, [controller], now, (chain, nowMs) => {
    for (const leg of LEGS) chain.observe(leg, simulatedLeg(leg, nowMs - startedMs, nowMs), nowMs);
  });
  service.tick();
  return service;
}
