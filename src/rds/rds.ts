// NEXUSWAVE-SERVER - the shape of the RDS settings that are passed on to an RDS node.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// Only the form is checked here. The rules of each value are those of NEXUSWAVE-NODE-RDS, which answers nack with their codes.

export const RDS_MAX_BYTES = 8192;
const HEADER = "nexuswave-rds=1";
// Any control character but the line ends.
const CONTROL = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/;

export function isRdsText(value: unknown): value is string {
  if (typeof value !== "string" || CONTROL.test(value) || Buffer.byteLength(value, "utf8") > RDS_MAX_BYTES) return false;
  const first = value.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line)).find((line) => line !== "");
  return first === HEADER;
}
