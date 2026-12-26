#!/usr/bin/env node
// NEXUSWAVE-SERVER - signs an update package on the computer of the maintainer. The private key stays outside every repository.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
//   node tools/sign_package.mjs --new-key FILE                  makes a key and prints the public half for the machine
//   node tools/sign_package.mjs --key FILE --public             prints the public half of a key
//   node tools/sign_package.mjs --key FILE PACKAGE.tgz          writes PACKAGE.tgz.sig.json (PACKAGE: nexuswave-<server|studio|monitoring>-X.Y.Z.tgz)

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const publicHex = (key) => Buffer.from(createPublicKey(key).export({ format: "jwk" }).x, "base64url").toString("hex");
const args = process.argv.slice(2);

if (args[0] === "--new-key" && args.length === 2) {
  const pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
  // Never over a key that is already there.
  writeFileSync(args[1], pem, { flag: "wx", mode: 0o600 });
  console.log(`NEXUSWAVE_UPDATE_PUBLIC_KEY=${publicHex(createPrivateKey(pem))}`);
} else if (args[0] === "--key" && args.length === 3) {
  const key = createPrivateKey(readFileSync(args[1]));
  if (args[2] === "--public") {
    console.log(`NEXUSWAVE_UPDATE_PUBLIC_KEY=${publicHex(key)}`);
  } else {
    const match = /^nexuswave-(server|studio|monitoring|deploy)-([0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6})\.tgz$/.exec(basename(args[2]));
    if (match === null) fail("the package is named nexuswave-server-X.Y.Z.tgz, nexuswave-studio-X.Y.Z.tgz or nexuswave-monitoring-X.Y.Z.tgz");
    const [, component, version] = match;
    const sha256 = createHash("sha256").update(readFileSync(args[2])).digest("hex");
    const signature = sign(null, Buffer.from(`nexuswave-pkg/1|${component}|${version}|${sha256}`), key).toString("hex");
    writeFileSync(`${args[2]}.sig.json`, `${JSON.stringify({ schema: "nexuswave-update/1", component, version, sha256, signature }, null, 2)}\n`);
    console.log(`${args[2]}.sig.json written`);
  }
} else {
  fail("usage: sign_package.mjs --new-key FILE | --key FILE --public | --key FILE PACKAGE.tgz");
}
