// NEXUSWAVE-SERVER - entry point: HTTP, WebSocket and MQTT.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { ReadGuard, trustProxy } from "./access";
import { AuditLog } from "./accounts/audit";
import { signedIn, type Accounts } from "./accounts/guard";
import { Sessions } from "./accounts/sessions";
import { Users } from "./accounts/users";
import { automationBackup } from "./automation/backup";
import { simulatedAutomation } from "./automation/engine";
import { createApp } from "./app";
import { ChainFeed, connectChainFeed, noChain, simulatedChainFrom } from "./chain";
import { checkedHost, loadConfig, publicSettings } from "./config";
import { readEnvelope } from "./contracts";
import { attachEvents } from "./events";
import { EmissionLog } from "./emission/log";
import { PairingControl } from "./pairing/control";
import { DiscoveryResponder } from "./pairing/discovery";
import { PowerSchedules } from "./power/routes";
import packageInfo from "../package.json" with { type: "json" };
import { SilenceLog } from "./emission/silence";
import { RdsAlerts } from "./rds/alerts";
import { RdsLive } from "./rds/live";
import { HistoryControl } from "./history/settings";
import { History } from "./history/store";
import { FailureLimiter, RequestLimiter } from "./limiter";
import { AlarmStore, EMERGENCY_WARNING_CODE, parseAlarm } from "./monitoring/alarms";
import { CommandCenter, DEFAULT_TIMEOUT_MS, POWER_SET, RDS_APPLY } from "./monitoring/commands";
import { AlarmSettingsStore } from "./monitoring/settings";
import { SimulatedNodes } from "./monitoring/simulated";
import { NetworkPaths } from "./network/paths";
import { NoticeChannels } from "./notices/channels";
import { redundancyConfig } from "./redundancy/controller";
import { noRedundancy, simulatedRedundancy, TICK_MS } from "./redundancy/source";
import { NodeRegistry, parseNodes } from "./registry";
import { DataDir } from "./storage";
import { Logbook } from "./system/logbook";
import type { Health } from "./system/routes";
import type { UpdateBackend } from "./maintenance/engine";
import { HelperClient } from "./maintenance/service";
import { simulatedEngine } from "./update/simulator";
import { publicKeyFrom } from "./maintenance/package";
import { simulatedSystem, type SystemBackend } from "./maintenance/system";
import { sendThroughPanel } from "./nodeFirmware/panel";
import { NodeFirmware, simulatedFirmware } from "./nodeFirmware/service";
import { connectBroker } from "./mqttSecurity";

const config = loadConfig(process.env);
const logbook = new Logbook([config.ingestToken, config.readToken, config.adminToken]);
logbook.capture();
const registry = new NodeRegistry();
// Nodes, accounts and the audit log survive a restart when there is a data folder.
const folder = config.dataDir === null ? null : await DataDir.open(config.dataDir);
const accounts: Accounts = {
  users: folder === null ? null : await Users.open(folder),
  sessions: new Sessions(config.sessionIdleMs, config.sessionMaxMs, undefined, config.sessionsPerAccount),
  audit: new AuditLog(folder?.file("audit.jsonl") ?? null, config.auditMaxBytes),
};
if (folder !== null) registry.replace(parseNodes((await folder.read("nodes.json")) ?? []) ?? []);
// The readings of the nodes over time; in the data folder when there is one.
const history = new History({
  retentionHours: config.historyHours,
  stepS: config.historyStepS,
  maxPoints: config.historyMaxPoints,
  file: folder?.file("history.jsonl") ?? null,
});
// The hours chosen in Studio replace those of the settings; they are known before the file is read.
const historyControl = new HistoryControl(history, folder, config.historyHours);
await historyControl.restore();
await history.load(Date.now());
const alarms = new AlarmStore();
// Pairing by QR and being found on the network: both off until somebody turns them on.
const pairing = new PairingControl({
  folder,
  defaults: { pairing: config.pairing, discovery: config.discovery },
  certFile: config.certFile,
  discoveryPort: config.discoveryPort,
  publicPort: config.publicPort,
});
await pairing.restore();
const discovery = new DiscoveryResponder(config.discoveryPort, async () => ({
  name: hostname().slice(0, 63),
  port: config.publicPort,
  version: packageInfo.version,
  cert: (await pairing.fingerprint()) ?? "",
}));
pairing.watch((switches) => discovery.set(switches.discovery));
if (folder !== null) alarms.restore(await folder.read("alarms.json"));
const alarmSettings = new AlarmSettingsStore(folder);
await alarmSettings.restore();
const simulatedNodes = new SimulatedNodes();
const network = new NetworkPaths(alarms, folder);
await network.restore();
// E-mail and Telegram of the reports: both off until an administrator sets them up.
const notices = new NoticeChannels({ folder });
await notices.restore();
// The audio automation exists only in the simulation; its schedule, override and history are kept with a data folder.
const automation = config.simulateAutomation ? simulatedAutomation() : null;
if (folder !== null) automation?.restore(await folder.read("automation.json"));
// What was on air: the selections of the automation, one period after another.
const emission = new EmissionLog(folder);
await emission.load();
if (automation !== null) emission.follow(automation);
// The silence the nodes report, from their alarms and from the meters of the chain.
const silence = new SilenceLog(folder);
await silence.load();
let writtenAutomation = 0;
const saveAutomation = async (): Promise<void> => {
  if (folder === null || automation === null || automation.version === writtenAutomation) return;
  const version = automation.version;
  await folder.write("automation.json", automation.snapshot());
  writtenAutomation = version;
};
// Its rules run on their own, asked or not, so that the history has the time of each change.
if (automation !== null) setInterval(() => void automation.state(), TICK_MS).unref();
let written = JSON.stringify(registry.snapshot());
let writtenAlarms = JSON.stringify(alarms.list());
const save = async (): Promise<void> => {
  if (folder === null) return;
  await saveAutomation();
  const nodes = registry.snapshot();
  const text = JSON.stringify(nodes);
  if (text !== written) {
    await folder.write("nodes.json", nodes);
    written = text;
  }
  const state = alarms.list();
  const alarmText = JSON.stringify(state);
  if (alarmText !== writtenAlarms) {
    await folder.write("alarms.json", state);
    writtenAlarms = alarmText;
  }
  await history.flush(Date.now());
  await emission.save(Date.now());
};
/** Before the process ends: keeps what changed and waits for every write under way, the audit log included. */
const close = async (code: number): Promise<void> => {
  try {
    await save();
    await history.flush(Date.now(), true);
    await emission.save(Date.now(), true);
    await silence.save(Date.now(), true);
    await Promise.all([folder?.flush(), accounts.audit.flush()]);
  } catch (error) {
    console.error(error);
  }
  process.exit(code);
};
if (folder !== null) {
  setInterval(() => void save().catch((error: unknown) => console.error(error)), config.saveIntervalMs).unref();
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void close(0));
  }
}
const state = (): string => JSON.stringify({ type: "state", nodes: registry.list(Date.now()) });
let broadcast = (): void => {};
// The chain comes from the simulation when that is asked for; otherwise from what the nodes publish over MQTT, and with no broker, empty.
const chainFeed = new ChainFeed(config.chainStaleMs, config.chainMaxSkewMs);
const chainSource = config.simulateChain ? simulatedChainFrom(Date.now()) : config.mqttUrl !== null ? chainFeed.source : noChain;
// The main and backup chain exists only in the simulation: no node reports one yet. Its rules run on their own, asked or not.
const switching = redundancyConfig(config.redundancyFile === null ? {} : JSON.parse(readFileSync(config.redundancyFile, "utf8")));
const redundancy = config.simulateChain ? simulatedRedundancy(switching) : noRedundancy();
if (redundancy.simulated) setInterval(() => void redundancy.tick(), TICK_MS).unref();
// The chain status is not a message: the history looks at it each second and takes what is new.
const sampled = new Map<string, number>();
setInterval(() => {
  if (history.retentionHours === 0) return;
  const now = Date.now();
  const status = chainSource(now);
  for (const node of status.nodes) {
    if (sampled.get(node.node_id) === node.updated_ms) continue;
    if (sampled.size >= 1024) sampled.clear();
    sampled.set(node.node_id, node.updated_ms);
    history.addChain(node, config.simulateChain || node.simulated === true, now);
  }
}, 1000).unref();
const limiter = new FailureLimiter(config.authMaxFailures, config.authWindowMs);
// One guard for the routes and the event socket, so that both count the same failed reads.
const reads = new ReadGuard(
  config.readToken,
  new FailureLimiter(config.authMaxFailures, config.authWindowMs),
  (authorization, use) => signedIn(accounts, authorization, use) !== null,
  config.requireLogin,
);
let updater: UpdateBackend | null = null;
let systemPackages: SystemBackend | null = null;
if (config.update === "helper") {
  const helper = new HelperClient(config.maintSocket);
  updater = helper;
  systemPackages = helper;
}
if (config.update === "simulate") systemPackages = simulatedSystem();
let nodeFirmware: NodeFirmware | null = null;
if (config.nodeFirmware === "on") nodeFirmware = new NodeFirmware({ key: publicKeyFrom(config.nodeFirmwareKey ?? undefined), send: sendThroughPanel });
if (config.nodeFirmware === "simulate") nodeFirmware = simulatedFirmware();
if (config.update === "simulate") updater = (await simulatedEngine(await mkdtemp(join(tmpdir(), "nexuswave-update-")))).engine;
const updates = { adminToken: config.adminToken, backend: updater, system: systemPackages, nodeFirmware, limiter: new FailureLimiter(config.authMaxFailures, config.authWindowMs) };
// The service manager starts the server again when it ends with an error code, so a restart is only that.
const RESTART_EXIT = 75;
const restart = (): void => {
  console.log("restarting on request");
  void close(RESTART_EXIT);
};
let mqttUp = false;
let broker: ReturnType<typeof connectBroker> | null = null;
const commands = new CommandCenter((topic, payload) => {
  if (broker === null || !mqttUp) return false;
  broker.publish(topic, payload, { qos: 1 });
  return true;
}, config.commandAckMs);
// The live texts of the RDS nodes: off until somebody turns them on for a node.
let listened = new Set<string>();
const listen = (topics: string[]): void => {
  if (broker === null || !mqttUp) return;
  const wanted = new Set(topics);
  for (const topic of listened) if (!wanted.has(topic)) broker.unsubscribe(topic);
  for (const topic of wanted) if (!listened.has(topic)) broker.subscribe(topic);
  listened = wanted;
};
const rdsLive = new RdsLive({
  limits: { allowedHosts: config.rdsAllowedHosts, folder: config.rdsSourceDir },
  folder,
  topics: listen,
  // While a warning is on at a node its live texts wait: settings composed here would end it.
  send: (nodeId, settings, nowMs) =>
    !rdsAlerts.isOn(nodeId) &&
    typeof commands.send(nodeId, RDS_APPLY, { settings: rdsAlerts.forLive(settings) }, DEFAULT_TIMEOUT_MS, "rds-live", nowMs) !== "string",
});
await rdsLive.load();
// Traffic messages and emergency warnings: off until an administrator switches them on; a warning ends at its limit.
const rdsAlerts = new RdsAlerts(commands, folder);
await rdsAlerts.load();
setInterval(() => void rdsAlerts.tick(Date.now()).catch((error: unknown) => console.error(error)), 1000).unref();
setInterval(() => void rdsLive.tick(Date.now()).catch((error: unknown) => console.error(error)), 1000).unref();
// The power timetables: off until somebody turns one on, and an order goes to a node only with `send` on.
const power = new PowerSchedules(folder, {
  send: (nodeId, powerW, nowMs) => commands.send(nodeId, POWER_SET, { power_w: powerW }, DEFAULT_TIMEOUT_MS, "power-timetable", nowMs),
  command: (requestId, nowMs) => commands.list(nowMs).find((item) => item.request_id === requestId),
  online: (nodeId, nowMs) => registry.list(nowMs).some((node) => node.node_id === nodeId && node.online),
  critical: (nodeId) => alarms.criticalFault(nodeId),
});
await power.load();
setInterval(() => power.tick(Date.now()), 1000).unref();
setInterval(() => {
  silence.chain(chainSource(Date.now()).nodes, Date.now());
  void silence.save(Date.now()).catch((error: unknown) => console.error(error));
}, 1000).unref();
const system = {
  dataDir: config.dataDir,
  logbook,
  health: (): Health => ({
    storage: folder === null ? "off" : "on",
    mqtt: config.mqttUrl === null ? "off" : mqttUp ? "connected" : "disconnected",
    updates: config.update,
    restart: config.restart,
  }),
  settings: publicSettings(config),
  restart: config.restart ? restart : null,
};
const server = createServer(createApp(registry, config.ingestToken, () => broadcast(), chainSource, limiter, reads, updates, accounts, () =>
  void save().catch((error: unknown) => console.error(error)),
  system,
  { alarms, commands },
  new RequestLimiter(config.rateLimitPerMinute),
  redundancy,
  { headers: config.securityHeaders, ownHost: checkedHost(config) },
  {
    engine: automation,
    save: () => void saveAutomation().catch((error: unknown) => console.error(error)),
    backup: folder === null ? undefined : automationBackup(automation, folder),
  },
  history,
  historyControl,
  emission,
  rdsLive,
  power,
  silence,
  pairing,
  rdsAlerts,
  network,
  notices,
  alarmSettings,
  simulatedNodes,
));
broadcast = attachEvents(server, state, config.eventsMaxClients, reads, { recheck: config.eventsRecheck, ownHost: checkedHost(config) });
trustProxy(server, config.trustedProxy);

if (config.mqttUrl !== null) {
  broker = connectBroker(config.mqttUrl, config.mqttSecurity);
  broker.on("connect", () => {
    mqttUp = true;
    broker?.subscribe("nexuswave/+/#");
    listened = new Set();
    listen(rdsLive.topics());
  });
  broker.on("close", () => (mqttUp = false));
  broker.on("error", (error) => console.error("MQTT:", error.message));
  if (!config.simulateChain) connectChainFeed(broker, chainFeed);
  broker.on("message", (topic, data, packet) => {
    // The status of the chain is not an envelope: the feed takes it and the registry does not see it.
    if (chainFeed.accepts(topic)) return;
    // A topic of a text source is not a message of a node.
    if (rdsLive.message(topic, data, Date.now())) return;
    const message = readEnvelope(data);
    // An order is what this server sends; the broker hands it back.
    if (message === null || message.msg_type === "node.command") return;
    const alarm = message.msg_type === "node.alarm.event" ? parseAlarm(message) : null;
    if (message.msg_type === "node.alarm.event" && alarm === null) return;
    if (!registry.record(message, Date.now())) return;
    simulatedNodes.note(message);
    if (alarm !== null) {
      const marked = simulatedNodes.mark(alarm);
      const changed = alarms.apply(marked, Date.now());
      // The emergency warning of a node goes into the emission log, however it was started.
      if (changed && marked.code === EMERGENCY_WARNING_CODE) void rdsAlerts.heard(marked, Date.now());
      silence.alarm(marked, Date.now());
      network.refresh(alarm.node_id, Date.now());
    }
    commands.reply(message, Date.now());
    if (!packet.retain) power.addMessage(message, Date.now());
    // A retained message is the past: it is not a reading of now.
    if (!packet.retain) history.addMessage(message, Date.now());
    if (!packet.retain) network.addMessage(message, Date.now());
    broadcast();
  });
}

server.listen(config.port, config.host, () => console.log(`NEXUSWAVE-SERVER on ${config.host}:${config.port}`));
