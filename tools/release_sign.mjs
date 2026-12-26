#!/usr/bin/env node
// NEXUSWAVE-SERVER - the signing step of a release, on the computer of the maintainer: takes the files of a "Package build"
// run, checks them and signs the package with tools/sign_package.mjs. It publishes nothing and never prints the key.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
//   node tools/release_sign.mjs --component server|studio|monitoring (--run RUN_ID | --folder DIR) --out DIR [--key FILE]
//
// --key defaults to the NEXUSWAVE_UPDATE_KEY variable. With --run the build is downloaded with gh and its attestation checked.
// --out receives what the release carries: the packages, SHA256SUMS, build-manifest.json and the .sig.json of the package.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const fail = (message) => {
  console.error(`SIGNING=FAIL ${message}`);
  process.exit(1);
};

const options = {};
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) {
  if (!["--component", "--run", "--folder", "--out", "--key"].includes(args[i]) || args[i + 1] === undefined) fail(`unknown or incomplete argument ${args[i]}`);
  options[args[i].slice(2)] = args[i + 1];
}
const { component, run, folder, out } = options;
const key = options.key ?? process.env.NEXUSWAVE_UPDATE_KEY;
// Written out: no expression is built from what came on the command line.
const PACKAGES = {
  server: /^nexuswave-server-[0-9]+\.[0-9]+\.[0-9]+\.tgz$/,
  studio: /^nexuswave-studio-[0-9]+\.[0-9]+\.[0-9]+\.tgz$/,
  monitoring: /^nexuswave-monitoring-[0-9]+\.[0-9]+\.[0-9]+\.tgz$/,
};
if (component === undefined || !Object.hasOwn(PACKAGES, component)) fail("--component is server, studio or monitoring");
if ((run === undefined) === (folder === undefined)) fail("give one of --run and --folder");
if (out === undefined) fail("--out is needed");
if (!key || !existsSync(key)) fail("no key file: --key or NEXUSWAVE_UPDATE_KEY");
for (let at = dirname(resolve(key)); at !== dirname(at); at = dirname(at)) {
  if (existsSync(join(at, ".git"))) fail("the key is inside a git repository: keep it outside every repository");
}

const repository = `JuanenRac/NEXUSWAVE-${component.toUpperCase()}`;
let source = folder;
let temporary = null;
if (run !== undefined) {
  if (!/^[0-9]+$/.test(run)) fail("--run takes the number of the run");
  temporary = mkdtempSync(join(tmpdir(), "nexuswave-sign-"));
  source = temporary;
  execFileSync("gh", ["run", "download", run, "--repo", repository, "--dir", source, "--pattern", `package-${component}-*`], { stdio: "inherit" });
  // gh puts the files of an artifact in a folder of its name when it takes it by pattern.
  const nested = readdirSync(source, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  if (nested.length === 1) source = join(source, nested[0].name);
}

let problem = null;
try {
  const sums = readFileSync(join(source, "SHA256SUMS"), "utf8").split(/\r?\n/).filter((line) => line !== "");
  const names = [];
  for (const line of sums) {
    const match = /^([0-9a-f]{64}) {2}([A-Za-z0-9._-]+)$/.exec(line);
    if (match === null) throw new Error("SHA256SUMS has a line that is not a hash and a file name");
    if (createHash("sha256").update(readFileSync(join(source, match[2]))).digest("hex") !== match[1]) throw new Error(`${match[2]} does not match SHA256SUMS`);
    names.push(match[2]);
  }
  const packages = names.filter((name) => PACKAGES[component].test(name));
  if (packages.length !== 1) throw new Error(`expected one nexuswave-${component} package, found ${packages.length}`);
  const files = [...names, "SHA256SUMS", ...(existsSync(join(source, "build-manifest.json")) ? ["build-manifest.json"] : [])];
  if (run !== undefined) {
    for (const name of files) {
      execFileSync("gh", ["attestation", "verify", join(source, name), "--repo", repository, "--signer-workflow", `${repository}/.github/workflows/package-build.yml`], { stdio: "inherit" });
    }
  }
  const taken = files.filter((name) => existsSync(join(out, name)));
  if (taken.length > 0) throw new Error(`already in ${out}: ${taken.join(", ")}; released files are not overwritten`);
  mkdirSync(out, { recursive: true });
  for (const name of files) copyFileSync(join(source, name), join(out, name));
  const signer = join(dirname(fileURLToPath(import.meta.url)), "sign_package.mjs");
  // The archive of the installer is signed too: deploy/update.py runs it as root and checks it first.
  const signed = [...packages, ...names.filter((name) => /^nexuswave-deploy-[0-9]+\.[0-9]+\.[0-9]+\.tgz$/.test(name))];
  for (const name of signed) execFileSync(process.execPath, [signer, "--key", key, join(out, name)], { stdio: "inherit" });
  console.log(`SIGNING=PASS ${[...files, ...signed.map((name) => `${name}.sig.json`)].map((name) => join(out, name)).join(" ")}`);
} catch (error) {
  problem = error.message;
} finally {
  if (temporary !== null) rmSync(temporary, { recursive: true, force: true });
}
if (problem !== null) fail(problem);
