// NEXUSWAVE-SERVER - the maintenance helper takes its own new version from the server package that was just installed.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// The file comes out of a package whose signature was checked. It replaces the running helper only when it says by itself
// that it can start; the one before is kept beside it. Off unless the settings of the machine turn it on.

import { copyFile, readFile, rename, writeFile } from "node:fs/promises";

/** What a helper prints when asked to try itself. A helper that does not hold these words is never run for the trial. */
export const SELF_TEST_MARK = "nexuswave-maintenance self-test ok";

export type SelfUpdateResult = "replaced" | "same" | "not_carried" | "cannot_try" | "failed_trial";

export interface SelfUpdateOptions {
  /** The helper that runs, as the service starts it. */
  installed: string;
  /** Runs `node FILE --self-test` and gives what it printed; throws when it does not end well. */
  trial: (file: string) => Promise<string>;
}

const read = (path: string): Promise<Buffer | null> => readFile(path).catch(() => null);

export async function updateHelper(candidate: string, { installed, trial }: SelfUpdateOptions): Promise<SelfUpdateResult> {
  const next = await read(candidate);
  if (next === null) return "not_carried";
  const running = await read(installed);
  if (running !== null && running.equals(next)) return "same";
  if (!next.includes(SELF_TEST_MARK)) return "cannot_try";
  // Tried from the place it will run from, so that what it loads is found the same way.
  const staged = `${installed}.next.mjs`;
  await writeFile(staged, next, { mode: 0o644 });
  try {
    if (!(await trial(staged)).includes(SELF_TEST_MARK)) return "failed_trial";
  } catch {
    return "failed_trial";
  }
  if (running !== null) await copyFile(installed, `${installed}.previous`);
  await rename(staged, installed);
  return "replaced";
}
