// NEXUSWAVE-SERVER - sends a notice to Telegram chats with a bot. The token is part of the address: the address and what
// is answered are never logged or shown.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { NoticeError, type Notice } from "./smtp";

export const TELEGRAM_API = "https://api.telegram.org";

export interface TelegramOptions {
  timeoutMs?: number;
  /** Another address, for the tests. */
  api?: string;
  fetch?: typeof fetch;
}

export async function sendTelegram(token: string, chats: string[], notice: Notice, options: TelegramOptions = {}): Promise<void> {
  const { timeoutMs = 20_000, api = TELEGRAM_API, fetch: request = fetch } = options;
  const call = async (method: string, body: FormData): Promise<void> => {
    let status: number;
    try {
      const response = await request(`${api}/bot${token}/${method}`, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      status = response.status;
      await response.body?.cancel();
    } catch (error) {
      throw new NoticeError((error as Error).name === "TimeoutError" ? "timeout" : "unreachable");
    }
    if (status !== 200) throw new NoticeError(status === 401 || status === 404 ? "auth" : "refused");
  };
  for (const chat of chats) {
    const message = new FormData();
    message.set("chat_id", chat);
    message.set("text", `${notice.subject}\n\n${notice.text}`.slice(0, 4096));
    await call("sendMessage", message);
    for (const file of notice.files) {
      const document = new FormData();
      document.set("chat_id", chat);
      document.set("document", new Blob([new Uint8Array(file.data)]), file.name);
      await call("sendDocument", document);
    }
  }
}
