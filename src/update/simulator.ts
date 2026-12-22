// NEXUSWAVE-SERVER - a machine that does not exist, for trying the update screens: the real engine over a temporary folder,
// a key made at start and releases made up on the spot. Nothing is restarted and nothing outside that folder is touched.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { Engine, type EngineOptions } from "../maintenance/engine";
import { COMPONENTS, SCHEMA, signedMessage, type Component } from "../maintenance/package";

/** A tar of plain files, gzipped. */
export function tgz(files: Record<string, string>): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(name, 0, 100);
    header.write("0000644\0", 100);
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("0", 156);
    header.write("ustar\0", 257);
    header.fill(" ", 148, 156);
    header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0`, 148);
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

export const releaseFiles = (component: Component, version: string): Record<string, string> =>
  component === "server"
    ? { "dist/server.mjs": "// simulated\n", "package.json": JSON.stringify({ version }), "package-lock.json": JSON.stringify({ packages: {} }) }
    : { "dist/index.html": `<title>simulated ${version}</title>` };

export async function simulatedEngine(folder: string, extra: Partial<EngineOptions> = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const installed = "0.0.1";
  const offered = "0.0.2";
  for (const component of COMPONENTS) {
    const release = join(folder, component, "releases", installed);
    await mkdir(release, { recursive: true });
    await symlink(release, join(folder, component, "current"), "junction");
  }
  await mkdir(join(folder, "maintenance", "state"), { recursive: true });
  /** A signed release of the pretend repository: the package and the text of its .sig.json. */
  const release = (component: Component, version: string, files = releaseFiles(component, version)) => {
    const archive = tgz(files);
    const sha256 = createHash("sha256").update(archive).digest("hex");
    const signature = sign(null, signedMessage(component, version, sha256), privateKey).toString("hex");
    return { archive, signature: JSON.stringify({ schema: SCHEMA, component, version, sha256, signature }) };
  };
  const made = Object.fromEntries(COMPONENTS.map((component) => [component, release(component, offered)])) as Record<Component, ReturnType<typeof release>>;
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    const component: Component = url.includes("STUDIO") || url.includes("studio") ? "studio" : "server";
    const name = `nexuswave-${component}-${offered}.tgz`;
    const download = `https://github.com/simulated/${name}`;
    if (url.endsWith("/releases/latest")) {
      return Response.json({
        tag_name: `v${offered}`,
        assets: [{ name, browser_download_url: download }, { name: `${name}.sig.json`, browser_download_url: `${download}.sig.json` }],
      });
    }
    return new Response(url.endsWith(".sig.json") ? made[component].signature : new Uint8Array(made[component].archive));
  }) as typeof fetch;
  const engine = new Engine({
    root: folder,
    key: publicKey,
    sources: { github: true, package: true },
    simulated: true,
    fetcher,
    restart: async () => {},
    healthy: async () => true,
    installDependencies: async () => {},
    ...extra,
  });
  return { engine, release, privateKey, publicKey };
}
