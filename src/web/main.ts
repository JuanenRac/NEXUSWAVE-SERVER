// NEXUSWAVE-SERVER - the HTTPS front of an installation (see deploy/): settings from the environment.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { webServer } from "./server";

const env = process.env;
// With systemd the certificate and its key arrive as credentials of the service: the key file stays readable by root only.
const credential = (name: string, setting: string): Buffer => {
  const path = env[setting] || (env.CREDENTIALS_DIRECTORY ? join(env.CREDENTIALS_DIRECTORY, name) : "");
  if (path === "") throw new Error(`${setting} is needed`);
  return readFileSync(path);
};
const host = env.NEXUSWAVE_WEB_HOST || "127.0.0.1";
const port = Number(env.NEXUSWAVE_WEB_PORT || "18543");
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("NEXUSWAVE_WEB_PORT is not a port (1 to 65535)");

const server = webServer({
  cert: credential("tls.crt", "NEXUSWAVE_WEB_CERT"),
  key: credential("tls.key", "NEXUSWAVE_WEB_KEY"),
  root: env.NEXUSWAVE_WEB_ROOT || "/opt/nexuswave/studio/current/dist",
  upstream: new URL(env.NEXUSWAVE_WEB_UPSTREAM || "http://127.0.0.1:18190"),
  sourceAddress: env.NEXUSWAVE_WEB_SOURCE || undefined,
});
server.listen(port, host, () => console.log(`NEXUSWAVE web on https://${host}:${port}`));
