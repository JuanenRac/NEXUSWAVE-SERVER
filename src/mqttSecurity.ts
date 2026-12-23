// NEXUSWAVE-SERVER - user, password, authority and TLS of the MQTT broker.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
// A mistake here stops the start, so the server never talks in clear text while its owner believes the link is protected.
// No message of this file repeats the address, the password or the path of a file: any of them may be a secret.
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, type MqttClient } from "mqtt";

export interface MqttSecurity {
  username?: string;
  password?: string;
  /** PEM of the authority of the installation; when there is one, no other is trusted. */
  ca?: string;
}

const HERE = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** The password kept in a file of its own, without the line end that an editor adds. */
function passwordFrom(path: string): string {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error("NEXUSWAVE_MQTT_PASSWORD_FILE cannot be read");
  }
  const password = text.replace(/\r?\n$/, "");
  if (password === "" || /[\r\n]/.test(password)) throw new Error("NEXUSWAVE_MQTT_PASSWORD_FILE holds one line with the password");
  return password;
}

function authorityFrom(path: string): string {
  let pem: string;
  try {
    pem = readFileSync(path, "utf8");
  } catch {
    throw new Error("NEXUSWAVE_MQTT_CA_FILE cannot be read");
  }
  try {
    new X509Certificate(pem);
  } catch {
    throw new Error("NEXUSWAVE_MQTT_CA_FILE is not a certificate in PEM");
  }
  return pem;
}

export function mqttSecurityFrom(env: Record<string, string | undefined>): MqttSecurity {
  const address = env.NEXUSWAVE_MQTT_URL ?? "";
  const username = env.NEXUSWAVE_MQTT_USERNAME ?? "";
  let password = env.NEXUSWAVE_MQTT_PASSWORD ?? "";
  const passwordFile = env.NEXUSWAVE_MQTT_PASSWORD_FILE ?? "";
  const caFile = env.NEXUSWAVE_MQTT_CA_FILE ?? "";
  const allow = env.NEXUSWAVE_MQTT_ALLOW_PLAINTEXT ?? "";
  if (!["", "0", "1"].includes(allow)) throw new Error("NEXUSWAVE_MQTT_ALLOW_PLAINTEXT must be 0 or 1");
  if (address === "") {
    if (username !== "" || password !== "" || passwordFile !== "" || caFile !== "") throw new Error("the MQTT settings need NEXUSWAVE_MQTT_URL");
    return {};
  }
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error("NEXUSWAVE_MQTT_URL is not an address");
  }
  const encrypted = url.protocol === "mqtts:" || url.protocol === "wss:";
  if (!encrypted && url.protocol !== "mqtt:" && url.protocol !== "ws:") throw new Error("NEXUSWAVE_MQTT_URL must start with mqtt, mqtts, ws or wss");
  if (!encrypted && !HERE.has(url.hostname) && allow !== "1") {
    throw new Error("an unencrypted NEXUSWAVE_MQTT_URL outside this computer needs NEXUSWAVE_MQTT_ALLOW_PLAINTEXT=1; use mqtts");
  }
  if (passwordFile !== "") {
    if (password !== "") throw new Error("set NEXUSWAVE_MQTT_PASSWORD or NEXUSWAVE_MQTT_PASSWORD_FILE, not both");
    password = passwordFrom(passwordFile);
  }
  if (password !== "" && username === "") throw new Error("the MQTT password needs NEXUSWAVE_MQTT_USERNAME");
  if (caFile !== "" && !encrypted) throw new Error("NEXUSWAVE_MQTT_CA_FILE needs an mqtts or wss NEXUSWAVE_MQTT_URL");
  return {
    ...(username === "" ? {} : { username }),
    ...(password === "" ? {} : { password }),
    ...(caFile === "" ? {} : { ca: authorityFrom(caFile) }),
  };
}

/** The one way the server connects to its broker. */
export function connectBroker(url: string, security: MqttSecurity): MqttClient {
  // Said here so that nothing in the address can switch the check of the certificate off.
  return connect(url, { ...security, rejectUnauthorized: true });
}
