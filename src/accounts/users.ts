// NEXUSWAVE-SERVER - the accounts and their roles.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { type DataDir } from "../storage";
import { checkPassword, hashPassword, seal, unseal, type PasswordHash, type Sealed } from "./crypto";
import { newRecoveryCodes, RECOVERY_CODES, recoveryCode, recoveryDigest } from "./recovery";
import { matchCode, newSecret } from "./totp";

export const ROLES = ["admin", "technician", "operator", "observer"] as const;
export type Role = (typeof ROLES)[number];

export const MAX_USERS = 64;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
const NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const FILE = "users.json";

export const isRole = (value: unknown): value is Role => (ROLES as readonly unknown[]).includes(value);
export const isName = (value: unknown): value is string => typeof value === "string" && NAME.test(value);
export const isPassword = (value: unknown): value is string =>
  typeof value === "string" && value.length >= PASSWORD_MIN && value.length <= PASSWORD_MAX;

export interface User {
  name: string;
  role: Role;
  password: PasswordHash;
  created: string;
  /** The secret of the second factor, sealed with the key of the data folder; null: the second factor is off. */
  totp: Sealed | null;
  /** A secret shown to the person and not yet proven with a code. */
  pending: Sealed | null;
  lastStep: number;
  /** Digests of the recovery codes not used yet; a file from before them has none. */
  recovery?: string[];
}

/** A user as a backup carries it: the secret in clear, inside the encrypted file, so that another machine can seal it again. */
export interface BackupUser {
  name: string;
  role: Role;
  password: PasswordHash;
  created: string;
  totp: string | null;
  recovery?: string[];
}

const isDigests = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= RECOVERY_CODES && value.every((item) => typeof item === "string" && /^[0-9a-f]{64}$/.test(item));

const isHash = (value: unknown): value is PasswordHash => {
  const hash = value as Partial<PasswordHash> | null;
  return typeof hash?.salt === "string" && typeof hash.hash === "string";
};

/** Null when any entry is not a user, two have the same name or there are too many. */
export function parseBackupUsers(value: unknown): BackupUser[] | null {
  if (!Array.isArray(value) || value.length > MAX_USERS) return null;
  const names = new Set<string>();
  const users: BackupUser[] = [];
  for (const item of value) {
    const { name, role, password, created, totp, recovery } = (item ?? {}) as Record<string, unknown>;
    if (!isName(name) || names.has(name) || !isRole(role) || !isHash(password) || typeof created !== "string") return null;
    if (totp !== null && (typeof totp !== "string" || !/^[A-Z2-7]{16,64}$/.test(totp))) return null;
    if (recovery !== undefined && !isDigests(recovery)) return null;
    names.add(name);
    users.push({ name, role, password: { salt: password.salt, hash: password.hash }, created, totp, ...(recovery === undefined ? {} : { recovery }) });
  }
  return users;
}

export class Users {
  private readonly users = new Map<string, User>();
  private dummy: Promise<PasswordHash> | null = null;

  private constructor(private readonly folder: DataDir, private readonly key: Buffer) {}

  static async open(folder: DataDir): Promise<Users> {
    const users = new Users(folder, await folder.key());
    const stored = (await folder.read(FILE)) as { users?: User[] } | null;
    for (const user of stored?.users ?? []) users.users.set(user.name, user);
    return users;
  }

  private save(): Promise<void> {
    return this.folder.write(FILE, { users: [...this.users.values()] });
  }

  get(name: string): User | undefined {
    return this.users.get(name);
  }

  get size(): number {
    return this.users.size;
  }

  admins(): number {
    return [...this.users.values()].filter((user) => user.role === "admin").length;
  }

  list(): { name: string; role: Role; totp: boolean; created: string }[] {
    return [...this.users.values()]
      .map(({ name, role, totp, created }) => ({ name, role, totp: totp !== null, created }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  /** False when the name is taken or there is no room. */
  async add(name: string, password: string, role: Role): Promise<boolean> {
    const hash = await hashPassword(password);
    // Looked at after the hash: another request may have taken the name meanwhile.
    if (this.users.has(name) || this.users.size >= MAX_USERS) return false;
    this.users.set(name, { name, role, password: hash, created: new Date().toISOString(), totp: null, pending: null, lastStep: 0 });
    await this.save();
    return true;
  }

  /** The user when the password is right. An unknown name costs the same time as a wrong password. */
  async verify(name: string, password: string): Promise<User | null> {
    const user = this.users.get(name);
    this.dummy ??= hashPassword("no account has this password");
    const right = await checkPassword(password, user?.password ?? (await this.dummy));
    return user !== undefined && right && this.users.get(name) === user ? user : null;
  }

  async setPassword(user: User, password: string): Promise<void> {
    user.password = await hashPassword(password);
    await this.save();
  }

  async setRole(user: User, role: Role): Promise<void> {
    user.role = role;
    await this.save();
  }

  async remove(user: User): Promise<void> {
    this.users.delete(user.name);
    await this.save();
  }

  /** Makes a new secret, which does nothing until a code of it is confirmed. */
  async startTotp(user: User): Promise<string> {
    const secret = newSecret();
    user.pending = seal(this.key, secret);
    await this.save();
    return secret;
  }

  async confirmTotp(user: User, code: string, nowMs: number): Promise<string[] | null> {
    if (user.pending === null) return null;
    const step = matchCode(unseal(this.key, user.pending), code, nowMs);
    if (step === null) return null;
    user.totp = user.pending;
    user.pending = null;
    user.lastStep = step;
    const codes = this.issueRecovery(user);
    await this.save();
    return codes;
  }

  /** New codes in place of the old ones; they are returned here and nowhere else. */
  private issueRecovery(user: User): string[] {
    const codes = newRecoveryCodes();
    user.recovery = codes.map((code) => recoveryDigest(user.name, code));
    return codes;
  }

  async renewRecovery(user: User): Promise<string[]> {
    const codes = this.issueRecovery(user);
    await this.save();
    return codes;
  }

  recoveryLeft(user: User): number {
    return user.totp === null ? 0 : (user.recovery?.length ?? 0);
  }

  /** True once for each recovery code of the account. */
  async useRecovery(user: User, given: string): Promise<boolean> {
    const code = recoveryCode(given);
    if (user.totp === null || code === null) return false;
    const at = (user.recovery ?? []).indexOf(recoveryDigest(user.name, code));
    if (at < 0) return false;
    // Taken before the write: two requests with the same code cannot both have it.
    user.recovery?.splice(at, 1);
    await this.save();
    return true;
  }

  /** True when the code is right and was not used before; it cannot be used again. */
  async useCode(user: User, code: string, nowMs: number): Promise<boolean> {
    if (user.totp === null) return false;
    const step = matchCode(unseal(this.key, user.totp), code, nowMs, user.lastStep);
    if (step === null) return false;
    user.lastStep = step;
    await this.save();
    return true;
  }

  async stopTotp(user: User): Promise<void> {
    user.totp = null;
    user.pending = null;
    delete user.recovery;
    await this.save();
  }

  export(): BackupUser[] {
    return [...this.users.values()].map(({ name, role, password, created, totp, recovery }) => ({
      name, role, password, created, totp: totp === null ? null : unseal(this.key, totp), ...(recovery === undefined ? {} : { recovery: [...recovery] }),
    }));
  }

  async replace(users: BackupUser[]): Promise<void> {
    this.users.clear();
    for (const user of users) {
      this.users.set(user.name, { ...user, totp: user.totp === null ? null : seal(this.key, user.totp), pending: null, lastStep: 0 });
    }
    await this.save();
  }
}
