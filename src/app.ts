// NEXUSWAVE-SERVER - HTTP routes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { API_HEADERS, clientAddress, hostAllowed, ReadGuard, sameText } from "./access";
import { AuditLog } from "./accounts/audit";
import type { AutomationBackup } from "./automation/backup";
import type { Automation } from "./automation/engine";
import { registerAutomationRoutes } from "./automation/routes";
import type { Accounts } from "./accounts/guard";
import { registerAccountRoutes } from "./accounts/routes";
import { Sessions } from "./accounts/sessions";
import { MESSAGE_MAX_BYTES, parseEnvelope } from "./contracts";
import { registerEmissionRoutes } from "./emission/routes";
import { PairingControl } from "./pairing/control";
import { registerPairingRoutes } from "./pairing/routes";
import { PowerSchedules, registerPowerRoutes } from "./power/routes";
import { SilenceLog } from "./emission/silence";
import { RdsAlerts } from "./rds/alerts";
import { registerAlertRoutes } from "./rds/alertRoutes";
import { RdsLive } from "./rds/live";
import { registerRdsRoutes } from "./rds/routes";
import { EmissionLog } from "./emission/log";
import { registerHistoryRoutes } from "./history/routes";
import { HistoryControl } from "./history/settings";
import { History } from "./history/store";
import { noChain, withoutMeters, type ChainSource } from "./chain";
import { FailureLimiter, RequestLimiter } from "./limiter";
import { AlarmStore, EMERGENCY_WARNING_CODE, HELD_FRESH_MS, parseAlarm } from "./monitoring/alarms";
import { CommandCenter } from "./monitoring/commands";
import { registerMonitoringRoutes } from "./monitoring/routes";
import { AlarmSettingsStore } from "./monitoring/settings";
import { SimulatedNodes } from "./monitoring/simulated";
import { NetworkPaths } from "./network/paths";
import { registerNetworkRoutes } from "./network/routes";
import { NoticeChannels } from "./notices/channels";
import { registerNoticeRoutes } from "./notices/routes";
import { registerRedundancyRoutes } from "./redundancy/routes";
import { noRedundancy, type Redundancy } from "./redundancy/source";
import type { NodeRegistry } from "./registry";
import { Logbook } from "./system/logbook";
import { registerSystemRoutes, type SystemOptions } from "./system/routes";
import { registerUpdateRoutes, type UpdateOptions } from "./update/routes";
import { registerNodeFirmwareRoutes } from "./nodeFirmware/routes";
import packageInfo from "../package.json" with { type: "json" };

/** Without the facts of a running server: nothing to report but the machine, and no restart. */
const noSystem = (): SystemOptions => ({
  dataDir: null,
  logbook: new Logbook(),
  health: () => ({ storage: "off", mqtt: "off", updates: "off", restart: false }),
  settings: {},
  restart: null,
});

export interface Protection {
  /** The security headers of every answer. */
  headers?: boolean;
  /** The configured host name: requests whose `Host` names another site are refused. Null: not checked. */
  ownHost?: string | null;
}

export function createApp(
  registry: NodeRegistry,
  ingestToken: string | null,
  onChange: () => void = () => {},
  chain: ChainSource = noChain,
  limiter: FailureLimiter = new FailureLimiter(),
  reads: ReadGuard = new ReadGuard(),
  updates?: UpdateOptions,
  accounts: Accounts = { users: null, sessions: new Sessions(), audit: new AuditLog() },
  onRestore: () => void = () => {},
  system: SystemOptions = noSystem(),
  // Without a broker there is nowhere to send an order: the route answers no_broker.
  monitoring: { alarms: AlarmStore; commands: CommandCenter } = { alarms: new AlarmStore(), commands: new CommandCenter(() => false) },
  requests: RequestLimiter = new RequestLimiter(),
  redundancy: Redundancy = noRedundancy(),
  { headers = true, ownHost = null }: Protection = {},
  // Null: automation is off. `save` keeps what a route changed.
  automation: { engine: Automation | null; save: () => void; backup?: AutomationBackup } = { engine: null, save: () => {} },
  // In memory when the entry point gives none.
  history: History = new History(),
  historyControl: HistoryControl = new HistoryControl(history),
  emission: EmissionLog = new EmissionLog(),
  // Nothing is sent without a way to send it.
  rdsLive: RdsLive = new RdsLive({ limits: { allowedHosts: [], folder: null }, send: () => false }),
  power: PowerSchedules = new PowerSchedules(),
  // What the nodes report as silence; in memory when the entry point gives none.
  silence: SilenceLog = new SilenceLog(),
  // Both switches off when the entry point gives none.
  pairing: PairingControl = new PairingControl(),
  // Traffic messages and emergency warnings: both switched off when the entry point gives none.
  rdsAlerts: RdsAlerts = new RdsAlerts(monitoring.commands),
  // The readings of the two network paths; in memory when the entry point gives none.
  network: NetworkPaths = new NetworkPaths(monitoring.alarms),
  // E-mail and Telegram: both off until an administrator sets them up.
  notices: NoticeChannels = new NoticeChannels(),
  // The language of the alarm messages (none from the factory) and which nodes report simulated readings.
  alarmSettings: AlarmSettingsStore = new AlarmSettingsStore(),
  simulatedNodes: SimulatedNodes = new SimulatedNodes(),
): Express {
  const app = express();
  app.disable("x-powered-by");
  if (headers) {
    app.use((_request, response, next) => {
      response.set(API_HEADERS);
      next();
    });
  }
  // The liveness route is the only read that never asks for the token.
  const readable = (request: Request, response: Response, next: NextFunction): void => {
    const verdict = reads.check(request.headers.authorization, clientAddress(request));
    if (verdict.status === 200) {
      next();
    } else if (verdict.status === 429) {
      response.set("retry-after", String(verdict.retryAfterS)).status(429).json({ error: "too_many_attempts" });
    } else {
      response.status(401).json({ error: "unauthorized" });
    }
  };
  app.get("/healthz", (_request, response) => {
    response.json({ status: "ok" });
  });
  // The request limit comes after the liveness probe, which it never counts, and before everything else.
  app.use((request, response, next) => {
    const waitMs = requests.take(clientAddress(request));
    if (waitMs === 0) return next();
    response.set("retry-after", String(Math.ceil(waitMs / 1000))).status(429).json({ error: "rate_limited" });
  });
  if (ownHost !== null) {
    app.use((request, response, next) => {
      if (hostAllowed(request.headers.host, ownHost)) return next();
      response.status(421).json({ error: "wrong_host" });
    });
  }
  app.get("/api/v1/info", readable, (_request, response) => {
    response.json({ name: packageInfo.name, version: packageInfo.version });
  });
  app.get("/api/v1/nodes", readable, (_request, response) => {
    response.json({ nodes: registry.list(Date.now()) });
  });
  // The meters and the simulated mark of each node only for who asks: a client of the earlier contract refuses unknown fields.
  app.get("/api/v1/chain", readable, (request, response) => {
    const status = chain(Date.now());
    response.json(request.query.detail === "meters" ? status : { ...status, nodes: status.nodes.map(withoutMeters) });
  });
  // The token is checked before the body is read: a client without it cannot make the server parse anything.
  const authorize = (request: Request, response: Response, next: NextFunction): void => {
    if (ingestToken === null) {
      response.status(503).json({ error: "ingest_disabled" });
      return;
    }
    const client = clientAddress(request);
    const waitMs = limiter.retryAfterMs(client);
    if (waitMs > 0) {
      response.set("retry-after", String(Math.ceil(waitMs / 1000))).status(429).json({ error: "too_many_attempts" });
      return;
    }
    if (!sameText(request.headers.authorization ?? "", `Bearer ${ingestToken}`)) {
      limiter.fail(client);
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
  app.post("/api/v1/messages", authorize, express.json({ limit: MESSAGE_MAX_BYTES }), (request, response) => {
    const message = parseEnvelope(request.body);
    const alarm = message?.msg_type === "node.alarm.event" ? parseAlarm(message) : null;
    if (message === null || (message.msg_type === "node.alarm.event" && alarm === null) || !registry.record(message, Date.now())) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    simulatedNodes.note(message);
    if (alarm !== null) {
      const marked = simulatedNodes.mark(alarm);
      const changed = monitoring.alarms.apply(marked, Date.now());
      // The emergency warning of a node goes into the emission log, however it was started.
      if (changed && marked.code === EMERGENCY_WARNING_CODE) void rdsAlerts.heard(marked, Date.now());
      silence.alarm(marked, Date.now());
      network.refresh(alarm.node_id, Date.now());
    }
    monitoring.commands.reply(message, Date.now());
    power.addMessage(message, Date.now());
    history.addMessage(message, Date.now());
    network.addMessage(message, Date.now());
    onChange();
    response.status(202).json({ accepted: message.msg_id });
  });
  const adminToken = updates?.adminToken ?? null;
  // One count of wrong administration credentials for all these routes, with the settings of the server.
  const admins = updates?.limiter ?? new FailureLimiter();
  rdsAlerts.simulated = (nodeId) =>
    simulatedNodes.has(nodeId) || chain(Date.now()).nodes.some((node) => node.node_id === nodeId && node.simulated === true);
  rdsAlerts.held = (nodeId, nowMs) =>
    monitoring.alarms.has(nodeId, EMERGENCY_WARNING_CODE) &&
    registry.list(nowMs).some((node) => node.node_id === nodeId && nowMs - node.last_seen_ms <= HELD_FRESH_MS);
  // The live texts waited while the warning was on: they are composed and sent again.
  rdsAlerts.onEnd = (nodeId) => rdsLive.resend(nodeId);
  rdsAlerts.onSwitch = () => rdsLive.resend();
  registerUpdateRoutes(app, { adminToken: null, backend: null, ...updates, accounts, limiter: admins });
  registerNodeFirmwareRoutes(app, { firmware: updates?.nodeFirmware ?? null, accounts, adminToken, limiter: admins });
  registerAccountRoutes(app, {
    accounts,
    adminToken,
    registry,
    automation: automation.backup,
    parts: [power.backup(), rdsLive.backup(), pairing.backup(), rdsAlerts.backup(), network.backup(), alarmSettings.backup()],
    onRestore: () => {
      onRestore();
      onChange();
    },
    limiter: admins,
  });
  registerNetworkRoutes(app, { network, accounts, adminToken, readable, limiter: admins });
  registerNoticeRoutes(app, { channels: notices, accounts, adminToken, ingest: authorize, limiter: admins });
  registerPairingRoutes(app, { pairing, accounts, adminToken, limiter: admins });
  registerSystemRoutes(app, system, accounts, adminToken, registry, admins);
  registerMonitoringRoutes(app, { ...monitoring, alerts: rdsAlerts, settings: alarmSettings, accounts, adminToken, readable, limiter: admins });
  registerHistoryRoutes(app, { history, control: historyControl, accounts, adminToken, readable, limiter: admins });
  registerEmissionRoutes(app, { log: emission, silence, alerts: rdsAlerts, automation: automation.engine, readable, accounts, adminToken, limiter: admins });
  registerRdsRoutes(app, { live: rdsLive, accounts, adminToken, limiter: admins });
  registerAlertRoutes(app, { alerts: rdsAlerts, accounts, adminToken, readable, limiter: admins });
  registerPowerRoutes(app, { power, commands: monitoring.commands, accounts, adminToken, readable, limiter: admins });
  registerRedundancyRoutes(app, { redundancy, accounts, adminToken, readable, limiter: admins });
  registerAutomationRoutes(app, { automation: automation.engine, save: automation.save, accounts, adminToken, readable, limiter: admins });
  // The errors of the body parser, with the typed codes of the contract; no error answers with a stack trace.
  app.use((error: { type?: string; status?: number }, _request: Request, response: Response, next: NextFunction) => {
    if (error.type === "entity.too.large") {
      response.status(413).json({ error: "payload_too_large" });
    } else if (error.type === "entity.parse.failed") {
      response.status(400).json({ error: "invalid_json" });
    } else if (response.headersSent) {
      next(error);
    } else if (error.status !== undefined && error.status >= 400 && error.status < 500) {
      response.status(400).json({ error: "rejected" });
    } else {
      console.error(error);
      response.status(500).end();
    }
  });
  return app;
}
