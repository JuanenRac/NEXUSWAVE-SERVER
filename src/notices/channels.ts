// NEXUSWAVE-SERVER - the channels of the notices: e-mail and Telegram, both off from the factory. The password and the bot
// token are sealed in the data folder, are never answered back and are never logged.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { randomBytes } from "node:crypto";
import { seal, unseal, type Sealed } from "../accounts/crypto";
import type { DataDir } from "../storage";
import { NoticeError, sendMail, type DeliveryError, type MailOptions, type MailSecurity, type Notice } from "./smtp";
import { sendTelegram, type TelegramOptions } from "./telegram";

export const NOTICES_FILE = "notice-channels.json";
export const CHANNEL_NAMES = ["email", "telegram"] as const;
export type ChannelName = (typeof CHANNEL_NAMES)[number];
export type Delivery = "off" | "sent" | DeliveryError;
export const MAX_RECIPIENTS = 10;

interface EmailSettings {
  enabled: boolean;
  host: string;
  port: number;
  security: MailSecurity;
  user: string;
  from: string;
  to: string[];
}

interface TelegramSettings {
  enabled: boolean;
  chats: string[];
}

interface Stored {
  email: EmailSettings & { password: Sealed | null };
  telegram: TelegramSettings & { token: Sealed | null };
}

export interface NoticeView {
  /** False without a data folder: a restart forgets the settings. */
  kept: boolean;
  email: EmailSettings & { password_set: boolean };
  telegram: TelegramSettings & { token_set: boolean };
}

const SHIPPED = (): Stored => ({
  email: { enabled: false, host: "", port: 587, security: "starttls", user: "", from: "", to: [], password: null },
  telegram: { enabled: false, chats: [], token: null },
});

const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9.-]{1,190}$/;
const HOST = /^[A-Za-z0-9.:-]{0,253}$/;
const CHAT = /^(-?[0-9]{1,20}|@[A-Za-z0-9_]{5,32})$/;
const TOKEN = /^[0-9]{3,20}:[A-Za-z0-9_-]{20,100}$/;
const PRINTABLE = /^[^\x00-\x1f\x7f]{0,128}$/;
const LOCAL = new Set(["127.0.0.1", "::1", "localhost"]);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = (value: unknown, form: RegExp): value is string[] =>
  Array.isArray(value) && value.length <= MAX_RECIPIENTS && value.every((item) => typeof item === "string" && form.test(item));

type Change = Partial<Record<ChannelName, Record<string, unknown>>>;

export interface ChannelOptions {
  folder?: DataDir | null;
  mail?: MailOptions;
  telegram?: TelegramOptions;
}

export class NoticeChannels {
  private stored = SHIPPED();
  private memoryKey: Buffer | null = null;
  private readonly folder: DataDir | null;

  constructor(private readonly options: ChannelOptions = {}) {
    this.folder = options.folder ?? null;
  }

  private async key(): Promise<Buffer> {
    if (this.folder !== null) return this.folder.key();
    this.memoryKey ??= randomBytes(32);
    return this.memoryKey;
  }

  async restore(): Promise<void> {
    const saved = this.folder === null ? null : await this.folder.read(NOTICES_FILE);
    if (saved === null) return;
    const shipped = SHIPPED();
    if (!isObject(saved) || !isObject(saved.email) || !isObject(saved.telegram)) throw new Error(`${this.folder?.file(NOTICES_FILE)} does not hold the notice channels`);
    this.stored = { email: { ...shipped.email, ...saved.email }, telegram: { ...shipped.telegram, ...saved.telegram } } as Stored;
  }

  view(): NoticeView {
    const { password, ...email } = this.stored.email;
    const { token, ...telegram } = this.stored.telegram;
    return {
      kept: this.folder !== null,
      email: { ...email, to: [...email.to], password_set: password !== null },
      telegram: { ...telegram, chats: [...telegram.chats], token_set: token !== null },
    };
  }

  /**
   * Changes what is given of one or both channels, all or nothing: false when something is not accepted. A secret that is
   * not given stays, "" removes it; when the mail server or the account changes, the password has to be written again, so
   * that it is never sent to another place.
   */
  async change(body: unknown): Promise<boolean> {
    if (!isObject(body)) return false;
    const names = Object.keys(body);
    if (names.length === 0 || !names.every((name) => (CHANNEL_NAMES as readonly string[]).includes(name) && isObject(body[name]))) return false;
    const next: Stored = structuredClone(this.stored);
    const { email, telegram } = body as Change;
    if (email !== undefined && !(await this.changeEmail(next, email))) return false;
    if (telegram !== undefined && !(await this.changeTelegram(next, telegram))) return false;
    await this.folder?.write(NOTICES_FILE, next);
    this.stored = next;
    return true;
  }

  private async changeEmail(next: Stored, change: Record<string, unknown>): Promise<boolean> {
    const { enabled, host, port, security, user, from, to, password, ...rest } = { ...this.viewed("email"), ...change } as Record<string, unknown>;
    if (Object.keys(rest).length > 0) return false;
    if (typeof enabled !== "boolean" || typeof host !== "string" || !HOST.test(host)) return false;
    if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65_535) return false;
    if (security !== "tls" && security !== "starttls" && security !== "none") return false;
    if (typeof user !== "string" || !PRINTABLE.test(user)) return false;
    if (typeof from !== "string" || (from !== "" && !ADDRESS.test(from)) || !listOf(to, ADDRESS)) return false;
    if (password !== undefined && (typeof password !== "string" || !PRINTABLE.test(password))) return false;
    const before = this.stored.email;
    const moved = host !== before.host || port !== before.port || security !== before.security || user !== before.user;
    let sealed = moved ? null : before.password;
    if (password !== undefined) sealed = password === "" ? null : seal(await this.key(), password);
    // In clear, a password may only go to this machine.
    if (security === "none" && user !== "" && !LOCAL.has(host)) return false;
    if (enabled && (host === "" || from === "" || to.length === 0)) return false;
    next.email = { enabled, host, port: port as number, security, user, from, to, password: sealed };
    return true;
  }

  private async changeTelegram(next: Stored, change: Record<string, unknown>): Promise<boolean> {
    const { enabled, chats, token, ...rest } = { ...this.viewed("telegram"), ...change } as Record<string, unknown>;
    if (Object.keys(rest).length > 0 || typeof enabled !== "boolean" || !listOf(chats, CHAT)) return false;
    if (token !== undefined && (typeof token !== "string" || (token !== "" && !TOKEN.test(token)))) return false;
    let sealed = this.stored.telegram.token;
    if (token !== undefined) sealed = token === "" ? null : seal(await this.key(), token);
    if (enabled && (sealed === null || chats.length === 0)) return false;
    next.telegram = { enabled, chats, token: sealed };
    return true;
  }

  /** The settings of a channel without its secret. */
  private viewed(name: ChannelName): Record<string, unknown> {
    const { password: _password, token: _token, ...rest } = this.stored[name] as unknown as Record<string, unknown>;
    return rest;
  }

  private async send(name: ChannelName, notice: Notice): Promise<Delivery> {
    const { email, telegram } = this.stored;
    if (!this.stored[name].enabled) return "off";
    try {
      if (name === "email") {
        const password = email.password === null ? "" : unseal(await this.key(), email.password);
        await sendMail({ host: email.host, port: email.port, security: email.security, user: email.user, password }, { from: email.from, to: email.to }, notice, this.options.mail);
      } else {
        if (telegram.token === null) return "auth";
        await sendTelegram(unseal(await this.key(), telegram.token), telegram.chats, notice, this.options.telegram);
      }
      return "sent";
    } catch (error) {
      const code = error instanceof NoticeError ? error.code : "refused";
      console.error(`notice by ${name} not sent: ${code}`);
      return code;
    }
  }

  /** Sends by every channel that is on; one that fails does not stop the other. */
  async deliver(notice: Notice): Promise<Record<ChannelName, Delivery>> {
    const [email, telegram] = await Promise.all([this.send("email", notice), this.send("telegram", notice)]);
    return { email, telegram };
  }

  test(name: ChannelName): Promise<Delivery> {
    return this.send(name, { subject: "NEXUSWAVE", text: "Test notice of NEXUSWAVE-SERVER.", files: [] });
  }
}
