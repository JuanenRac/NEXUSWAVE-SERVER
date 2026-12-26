// NEXUSWAVE-SERVER - new firmware for a node: an image is staged and verified, then sent to one node after its name is typed.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// Nothing is kept: the staged image lives in memory for an hour, and the address, certificate and panel password of a node
// come with each send and are forgotten with it.

import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject, X509Certificate } from "node:crypto";
import { isIPv4 } from "node:net";
import type { Reply } from "../maintenance/engine";
import { Rejected } from "../maintenance/package";
import { localAddress } from "../pairing/discovery";
import { IMAGE_SCHEMA, imageMessage, parseImageSignature, verifyImage, type ImageSignature } from "./image";
import type { SendImage, Target } from "./panel";

/** A certificate of a node is well under this. */
const MAX_CERTIFICATE_TEXT = 4096;

export const IMAGE_PLAN_MS = 60 * 60_000;
const HISTORY = 20;

export interface FirmwareJob {
  node_id: string;
  component: string;
  version: string;
  state: "running" | "done" | "failed";
  error: string | null;
  /** When it ended, in milliseconds; null while it runs. */
  at_ms: number | null;
}

interface Staged {
  id: string;
  signature: ImageSignature;
  image: Buffer;
  expires: number;
}

export interface NodeFirmwareOptions {
  key: KeyObject | null;
  send: SendImage;
  simulated?: boolean;
  now?: () => number;
}

const refused = (error: unknown): Reply => {
  if (error instanceof Rejected) return { status: error.status, body: { error: error.code } };
  console.error(error);
  return { status: 500, body: { error: "failed" } };
};

export class NodeFirmware {
  private staged: Staged | null = null;
  private job: FirmwareJob | null = null;
  private readonly history: FirmwareJob[] = [];
  /** Settles when the last send is over. */
  finished: Promise<void> = Promise.resolve();

  constructor(private readonly options: NodeFirmwareOptions) {}

  private get now(): number {
    return (this.options.now ?? Date.now)();
  }

  private plan(): Staged | null {
    if (this.staged !== null && this.staged.expires <= this.now) this.staged = null;
    return this.staged;
  }

  private view(staged: Staged) {
    const { component, board, version, size, sha256 } = staged.signature;
    return { id: staged.id, component, board, version, size, sha256 };
  }

  /** The .sig.json of the staged image; null when there is none. */
  stagedSignature(): string | null {
    const staged = this.plan();
    return staged === null ? null : JSON.stringify(staged.signature);
  }

  status(): Reply {
    const staged = this.plan();
    return {
      status: 200,
      body: {
        enabled: true,
        simulated: this.options.simulated === true,
        keyConfigured: this.options.key !== null,
        plan: staged === null ? null : this.view(staged),
        job: this.job,
        history: [...this.history].reverse(),
      },
    };
  }

  upload(signatureText: string, image: Buffer): Reply {
    try {
      const signature = parseImageSignature(signatureText);
      verifyImage(image, signature, this.options.key);
      this.staged = { id: randomBytes(12).toString("hex"), signature, image, expires: this.now + IMAGE_PLAN_MS };
      return { status: 200, body: { plan: this.view(this.staged) } };
    } catch (error) {
      return refused(error);
    }
  }

  private target(input: Record<string, unknown>): Target {
    const host = typeof input.host === "string" ? input.host : "";
    // An address of the local network and nothing else: the server is not to be pointed at the rest of the world.
    if (!isIPv4(host) || !localAddress(host)) throw new Rejected("bad_address", 400);
    const port = input.port ?? 443;
    if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535) throw new Rejected("bad_address", 400);
    const fingerprint = typeof input.fingerprint === "string" ? input.fingerprint.replaceAll(":", "").trim().toLowerCase() : "";
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) throw new Rejected("bad_fingerprint", 400);
    const certificate = typeof input.certificate === "string" ? input.certificate.trim() : "";
    if (!isCertificateOf(certificate, fingerprint)) throw new Rejected("bad_certificate", 400);
    const password = input.password;
    if (typeof password !== "string" || password.length < 1 || password.length > 128) throw new Rejected("bad_password", 400);
    return { host, port: port as number, fingerprint, certificate, password };
  }

  send(input: Record<string, unknown>): Reply {
    try {
      if (this.job?.state === "running") throw new Rejected("busy", 409);
      const staged = this.plan();
      if (staged === null || staged.id !== input.plan) throw new Rejected("no_plan", 409);
      const nodeId = typeof input.node_id === "string" ? input.node_id : "";
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(nodeId)) throw new Rejected("bad_node", 400);
      if (input.confirm !== nodeId) throw new Rejected("not_confirmed", 400);
      const target = this.target(input);
      const { component, version } = staged.signature;
      const job: FirmwareJob = { node_id: nodeId, component, version, state: "running", error: null, at_ms: null };
      this.job = job;
      this.finished = this.options
        .send(target, staged.image, JSON.stringify(staged.signature))
        .then(
          () => {
            job.state = "done";
          },
          (error: unknown) => {
            job.state = "failed";
            job.error = error instanceof Rejected ? error.code : "failed";
            if (!(error instanceof Rejected)) console.error(error);
          },
        )
        .then(() => {
          job.at_ms = this.now;
          this.history.push(job);
          if (this.history.length > HISTORY) this.history.shift();
        });
      return { status: 202, body: { job } };
    } catch (error) {
      return refused(error);
    }
  }
}

/** One certificate in PEM, and the one with that SHA-256. */
function isCertificateOf(pem: string, fingerprint: string): boolean {
  if (pem.length > MAX_CERTIFICATE_TEXT || !pem.startsWith("-----BEGIN CERTIFICATE-----")) return false;
  try {
    return createHash("sha256").update(new X509Certificate(pem).raw).digest("hex") === fingerprint;
  } catch {
    return false;
  }
}

/** A made-up image, staged, and nodes that do not exist: for trying the screens. Nothing leaves the server. */
export function simulatedFirmware(): NodeFirmware {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const image = Buffer.from("simulated node image");
  const facts = {
    component: "nexuswave-node-rds", board: "simulated", version: "0.0.2", size: image.length,
    sha256: createHash("sha256").update(image).digest("hex"),
  };
  const signature = sign(null, imageMessage(facts), privateKey).toString("hex");
  const firmware = new NodeFirmware({ key: publicKey, send: async () => {}, simulated: true });
  firmware.upload(JSON.stringify({ schema: IMAGE_SCHEMA, ...facts, signature }), image);
  return firmware;
}
