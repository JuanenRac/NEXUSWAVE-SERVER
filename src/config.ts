// NEXUSWAVE-SERVER - settings from the environment.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
import { join } from "node:path";
import { mqttSecurityFrom, type MqttSecurity } from "./mqttSecurity";

export interface Config {
  host: string;
  port: number;
  /** The loopback address of a proxy of this machine whose word about the address of the client is taken; null: none. */
  trustedProxy: string | null;
  ingestToken: string | null;
  readToken: string | null;
  adminToken: string | null;
  /** How updates are done: not at all, by the maintenance helper, or by the simulator. */
  update: "off" | "helper" | "simulate";
  /** New firmware for the nodes: not at all, sent to their web panels, or to nodes that do not exist. */
  nodeFirmware: "off" | "on" | "simulate";
  /** The key node images are signed with, 64 hexadecimal digits. */
  nodeFirmwareKey: string | null;
  maintSocket: string;
  mqttUrl: string | null;
  /** User, password and authority of the broker. */
  mqttSecurity: MqttSecurity;
  simulateChain: boolean;
  /** The audio automation on simulated levels; off: there is none. */
  simulateAutomation: boolean;
  /** A JSON file with the switch settings of the main and backup chain; null: the defaults. */
  redundancyFile: string | null;
  /** How long a node has to answer an order with ACK or NACK. */
  commandAckMs: number;
  chainStaleMs: number;
  chainMaxSkewMs: number;
  authMaxFailures: number;
  authWindowMs: number;
  /** Requests of one address in a minute (300 unless set); 0: no limit. */
  rateLimitPerMinute: number;
  eventsMaxClients: number;
  /** Where nodes, accounts and the audit log are kept; null: nothing is kept and there are no accounts. */
  dataDir: string | null;
  /** True: a read needs an account or the read token. */
  requireLogin: boolean;
  saveIntervalMs: number;
  sessionIdleMs: number;
  sessionMaxMs: number;
  auditMaxBytes: number;
  /** True: an administrator may restart the server, which the service manager has to start again. */
  restart: boolean;
  /** Sessions one account may hold at once; 0: no limit of its own. */
  sessionsPerAccount: number;
  /** Hours a reading of a node is kept; 0: no history. */
  historyHours: number;
  /** Folder text sources of the RDS may read files from; null: none. */
  rdsSourceDir: string | null;
  /** Hosts a text source may reach although they are inside the network, or without TLS. */
  rdsAllowedHosts: string[];
  /** Seconds one stored point of the history covers. */
  historyStepS: number;
  /** Most points of the history, all series together. */
  historyMaxPoints: number;
  /** Security headers on the answers of the API. */
  securityHeaders: boolean;
  /** `Host` is checked while anyone on this machine reads without a login (see `checkedHost`). */
  hostCheck: boolean;
  /** An open event socket is closed when its login stops being valid. */
  eventsRecheck: boolean;
  /** What the pairing switches are until an administrator chooses; off unless set to 1. */
  pairing: boolean;
  discovery: boolean;
  discoveryPort: number;
  /** The HTTPS port the apps connect to, told to those that look for the server. */
  publicPort: number;
  /** The public certificate of that port, for the fingerprint in a QR; null: none is known. */
  certFile: string | null;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/** Plain decimal digits only: Number() alone turns a blank into 0 and reads hex and exponent forms (" " is port 0, "0x50" is 80). */
const wholeNumber = (text: string): number => (/^[0-9]{1,15}$/.test(text) ? Number(text) : Number.NaN);

/** A function that is off unless it is set to 1. */
function optIn(env: Record<string, string | undefined>, name: string): boolean {
  const value = env[name] || "0";
  if (value !== "0" && value !== "1") throw new Error(`${name} is 1 (on) or 0 (off)`);
  return value === "1";
}

/** A secret of a header, or null when the setting is empty. */
function token(env: Record<string, string | undefined>, name: string): string | null {
  const value = env[name] || null;
  // A token with blanks or characters outside ASCII cannot be sent as it is in a header; a blank one is no secret.
  if (value !== null && !/^[!-~]+$/.test(value)) throw new Error(`${name} takes printable ASCII without blanks`);
  if (value !== null && value.length < 24) throw new Error(`${name} needs 24 characters or more`);
  return value;
}

/** A numeric setting with its default and bounds. */
function bounded(env: Record<string, string | undefined>, name: string, fallback: number, min: number, max: number): number {
  const value = wholeNumber(env[name] || String(fallback));
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} is a whole number from ${min} to ${max}`);
  return value;
}

/** A protection that is on unless it is set to 0. */
function protection(env: Record<string, string | undefined>, name: string): boolean {
  const value = env[name] || "1";
  if (value !== "0" && value !== "1") throw new Error(`${name} is 1 (on) or 0 (off)`);
  return value === "1";
}

/**
 * The host name to check `Host` against, or null. Only when reading is open on loopback: with a login a foreign page has
 * nothing to send, and behind a proxy or beyond this machine the names that reach the server are not known here.
 */
export function checkedHost(config: Config): string | null {
  const open = config.readToken === null && !config.requireLogin && config.trustedProxy === null;
  return config.hostCheck && open && LOOPBACK.has(config.host) ? config.host : null;
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const host = env.NEXUSWAVE_HOST || "127.0.0.1";
  const port = wholeNumber(env.NEXUSWAVE_PORT || "18190");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("NEXUSWAVE_PORT is not a port (1 to 65535)");
  const trustedProxy = env.NEXUSWAVE_TRUSTED_PROXY || null;
  if (trustedProxy !== null && trustedProxy !== "::1" && !/^127(\.(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}$/.test(trustedProxy)) {
    throw new Error("NEXUSWAVE_TRUSTED_PROXY is a loopback address, such as 127.0.0.2");
  }
  const ingestToken = token(env, "NEXUSWAVE_INGEST_TOKEN");
  const readToken = token(env, "NEXUSWAVE_READ_TOKEN");
  // A reader must not be able to send messages with what it was given to read.
  if (readToken !== null && readToken === ingestToken) throw new Error("NEXUSWAVE_READ_TOKEN must differ from NEXUSWAVE_INGEST_TOKEN");
  const adminToken = token(env, "NEXUSWAVE_ADMIN_TOKEN");
  // Whoever reads or sends messages must not be able to install software with the same secret.
  if (adminToken !== null && (adminToken === ingestToken || adminToken === readToken)) {
    throw new Error("NEXUSWAVE_ADMIN_TOKEN must differ from the other tokens");
  }
  // STATE_DIRECTORY is what systemd sets for a unit with StateDirectory=.
  const dataDir = env.NEXUSWAVE_DATA_DIR || env.STATE_DIRECTORY?.split(":")[0] || null;
  const requireLogin = env.NEXUSWAVE_REQUIRE_LOGIN === "1";
  if (requireLogin && dataDir === null) throw new Error("NEXUSWAVE_REQUIRE_LOGIN needs NEXUSWAVE_DATA_DIR, where the accounts are kept");
  // Without a read token anyone who reaches the server reads, so listening beyond this machine is asked for on purpose.
  if (!LOOPBACK.has(host) && readToken === null && !requireLogin && env.NEXUSWAVE_ALLOW_OPEN_READ !== "1") {
    throw new Error("NEXUSWAVE_HOST is not loopback: set NEXUSWAVE_READ_TOKEN or NEXUSWAVE_REQUIRE_LOGIN=1, or NEXUSWAVE_ALLOW_OPEN_READ=1 to accept open reading");
  }
  const chainStaleMs = wholeNumber(env.NEXUSWAVE_CHAIN_STALE_MS || "10000");
  if (!Number.isInteger(chainStaleMs) || chainStaleMs < 1000 || chainStaleMs > 3_600_000) {
    throw new Error("NEXUSWAVE_CHAIN_STALE_MS is a whole number of milliseconds from 1000 to 3600000");
  }
  return {
    host,
    port,
    trustedProxy,
    ingestToken,
    readToken,
    adminToken,
    update: env.NEXUSWAVE_UPDATE_SIMULATE === "1" ? "simulate" : env.NEXUSWAVE_UPDATE === "1" ? "helper" : "off",
    maintSocket: env.NEXUSWAVE_MAINT_SOCKET || "/run/nexuswave-maintenance/helper.sock",
    nodeFirmware: env.NEXUSWAVE_NODE_FIRMWARE_SIMULATE === "1" ? "simulate" : optIn(env, "NEXUSWAVE_NODE_FIRMWARE") ? "on" : "off",
    nodeFirmwareKey: env.NEXUSWAVE_NODE_FIRMWARE_PUBLIC_KEY || null,
    mqttUrl: env.NEXUSWAVE_MQTT_URL || null,
    mqttSecurity: mqttSecurityFrom(env),
    simulateChain: env.NEXUSWAVE_SIMULATE_CHAIN === "1",
    simulateAutomation: env.NEXUSWAVE_SIMULATE_AUTOMATION === "1",
    redundancyFile: env.NEXUSWAVE_REDUNDANCY_CONFIG || null,
    chainStaleMs,
    chainMaxSkewMs: bounded(env, "NEXUSWAVE_CHAIN_MAX_SKEW_MS", 5000, 0, 3_600_000),
    commandAckMs: bounded(env, "NEXUSWAVE_COMMAND_ACK_MS", 5000, 500, 60_000),
    authMaxFailures: bounded(env, "NEXUSWAVE_AUTH_MAX_FAILURES", 10, 0, 1000),
    authWindowMs: bounded(env, "NEXUSWAVE_AUTH_WINDOW_MS", 60_000, 1000, 3_600_000),
    rateLimitPerMinute: bounded(env, "NEXUSWAVE_RATE_LIMIT_PER_MINUTE", 300, 0, 100_000),
    eventsMaxClients: bounded(env, "NEXUSWAVE_EVENTS_MAX_CLIENTS", 64, 1, 1024),
    dataDir,
    requireLogin,
    saveIntervalMs: bounded(env, "NEXUSWAVE_SAVE_INTERVAL_MS", 30_000, 1000, 3_600_000),
    sessionIdleMs: bounded(env, "NEXUSWAVE_SESSION_IDLE_MINUTES", 30, 1, 1440) * 60_000,
    sessionMaxMs: bounded(env, "NEXUSWAVE_SESSION_MAX_MINUTES", 720, 1, 10_080) * 60_000,
    auditMaxBytes: bounded(env, "NEXUSWAVE_AUDIT_MAX_BYTES", 5_000_000, 10_000, 100_000_000),
    restart: env.NEXUSWAVE_RESTART === "1",
    sessionsPerAccount: bounded(env, "NEXUSWAVE_SESSIONS_PER_ACCOUNT", 16, 0, 256),
    historyHours: bounded(env, "NEXUSWAVE_HISTORY_HOURS", 24, 0, 720),
    rdsSourceDir: env.NEXUSWAVE_RDS_SOURCE_DIR || null,
    rdsAllowedHosts: (env.NEXUSWAVE_RDS_ALLOWED_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter((host) => host !== ""),
    historyStepS: bounded(env, "NEXUSWAVE_HISTORY_STEP_S", 10, 1, 3600),
    historyMaxPoints: bounded(env, "NEXUSWAVE_HISTORY_MAX_POINTS", 1_000_000, 1000, 5_000_000),
    securityHeaders: protection(env, "NEXUSWAVE_SECURITY_HEADERS"),
    hostCheck: protection(env, "NEXUSWAVE_HOST_CHECK"),
    eventsRecheck: protection(env, "NEXUSWAVE_EVENTS_RECHECK"),
    pairing: optIn(env, "NEXUSWAVE_PAIRING"),
    discovery: optIn(env, "NEXUSWAVE_DISCOVERY"),
    discoveryPort: bounded(env, "NEXUSWAVE_DISCOVERY_PORT", 18545, 1, 65535),
    publicPort: bounded(env, "NEXUSWAVE_PUBLIC_PORT", 18543, 1, 65535),
    // systemd hands the unit a copy of the certificate of the HTTPS front.
    certFile: env.NEXUSWAVE_CERT_FILE || (env.CREDENTIALS_DIRECTORY ? join(env.CREDENTIALS_DIRECTORY, "tls.crt") : null),
  };
}

/** The settings without any secret, address of another machine or path: what a diagnostics file may say. */
export function publicSettings(config: Config): Record<string, string | number | boolean | null> {
  return {
    port: config.port,
    loopback_only: LOOPBACK.has(config.host),
    trusted_proxy: config.trustedProxy !== null,
    ingest_token_set: config.ingestToken !== null,
    read_token_set: config.readToken !== null,
    admin_token_set: config.adminToken !== null,
    require_login: config.requireLogin,
    data_folder: config.dataDir !== null,
    mqtt: config.mqttUrl !== null,
    simulate_chain: config.simulateChain,
    simulate_automation: config.simulateAutomation,
    updates: config.update,
    node_firmware: config.nodeFirmware,
    restart: config.restart,
    events_max_clients: config.eventsMaxClients,
    chain_stale_ms: config.chainStaleMs,
    command_ack_ms: config.commandAckMs,
    auth_max_failures: config.authMaxFailures,
    auth_window_ms: config.authWindowMs,
    rate_limit_per_minute: config.rateLimitPerMinute,
    sessions_per_account: config.sessionsPerAccount,
    history_hours: config.historyHours,
    history_step_s: config.historyStepS,
    history_max_points: config.historyMaxPoints,
    security_headers: config.securityHeaders,
    host_check: config.hostCheck,
    events_recheck: config.eventsRecheck,
    discovery_port: config.discoveryPort,
    public_port: config.publicPort,
    certificate_file: config.certFile !== null,
  };
}
