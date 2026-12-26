// NEXUSWAVE-SERVER - the language of the alarm messages for screens that do not ask for one.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { DataDir } from "../storage";
import type { AlarmState, HistoryEntry } from "./alarms";
import { codeText, isLanguage, translateMessage, type Language } from "./texts";

export const ALARM_SETTINGS_FILE = "alarm-settings.json";

export interface AlarmSettings {
  /** Null, as from the factory: the messages are answered as the nodes wrote them. */
  message_language: Language | null;
}

export function parseAlarmSettings(value: unknown): AlarmSettings | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { message_language: language, ...rest } = value as Record<string, unknown>;
  return (language === null || isLanguage(language)) && Object.keys(rest).length === 0 ? { message_language: language } : null;
}

export class AlarmSettingsStore {
  private settings: AlarmSettings = { message_language: null };

  constructor(private readonly folder: DataDir | null = null) {}

  async restore(): Promise<void> {
    const saved = this.folder === null ? null : await this.folder.read(ALARM_SETTINGS_FILE);
    if (saved === null) return;
    const settings = parseAlarmSettings(saved);
    if (settings === null) throw new Error(`${this.folder?.file(ALARM_SETTINGS_FILE)} does not hold the alarm settings`);
    this.settings = settings;
  }

  get state(): AlarmSettings {
    return { ...this.settings };
  }

  async change(settings: AlarmSettings): Promise<void> {
    await this.folder?.write(ALARM_SETTINGS_FILE, settings);
    this.settings = { ...settings };
  }

  /**
   * An active alarm as a reader gets it. With a language in the request it carries the title and action known here and its
   * message in that language; without one, the message is in the language set for the station, if there is one.
   */
  shown(alarm: AlarmState, asked: unknown): AlarmState & { title?: string; action?: string } {
    const language = isLanguage(asked) ? asked : this.settings.message_language;
    if (language === null) return alarm;
    return {
      ...alarm,
      ...(alarm.message === undefined ? {} : { message: translateMessage(alarm.message, language) }),
      ...(isLanguage(asked) ? codeText(alarm.code, language) ?? {} : {}),
    };
  }

  /** An entry of the history, with the title of a code known here when a language is asked for. */
  past(entry: HistoryEntry, asked: unknown): HistoryEntry & { title?: string } {
    const title = isLanguage(asked) ? codeText(entry.code, asked)?.title : undefined;
    return title === undefined ? entry : { ...entry, title };
  }

  /** The setting goes in the backup of the API with the other settings. */
  backup() {
    return {
      key: "alarms",
      read: (): unknown => (this.settings.message_language === null ? null : this.state),
      parse: (value: unknown): unknown => parseAlarmSettings(value),
      write: (parsed: unknown): Promise<void> => this.change(parsed as AlarmSettings),
    };
  }
}
