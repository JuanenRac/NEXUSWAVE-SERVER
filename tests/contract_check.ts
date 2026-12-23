// NEXUSWAVE-SERVER - check of a value against a schema of the contract copy, shared by the tests of the chain.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Schema = Record<string, unknown>;
const contract = JSON.parse(
  readFileSync(fileURLToPath(new URL("../docs/contract/nexuswave-server.openapi.json", import.meta.url)), "utf8"),
) as { components: { schemas: Record<string, Schema> } };

/** Problems of a value against a schema of the contract (type, range, pattern, required and closed objects). */
export function problems(value: unknown, schema: Schema, where: string): string[] {
  const ref = schema.$ref as string | undefined;
  if (ref !== undefined) return problems(value, contract.components.schemas[ref.split("/").pop() as string], where);
  if (schema.anyOf !== undefined) {
    const options = schema.anyOf as Schema[];
    return options.some((option) => problems(value, option, where).length === 0) ? [] : [`${where}: none of the shapes`];
  }
  const found: string[] = [];
  let type = schema.type as string | string[] | undefined;
  if (Array.isArray(type)) {
    const names = type;
    if (value === null && names.includes("null")) return [];
    const rest = names.filter((name) => name !== "null");
    if (rest.length > 1) return problems(value, { anyOf: rest.map((name) => ({ type: name })) }, where);
    type = rest[0];
  }
  if (schema.const !== undefined && value !== schema.const) found.push(`${where}: not the constant`);
  if (schema.enum !== undefined && !(schema.enum as unknown[]).includes(value)) found.push(`${where}: not one of the values`);
  if (type === undefined) return found;
  if (type === "null") {
    if (value !== null) found.push(`${where}: not null`);
  } else if (type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return [`${where}: not an object`];
    const record = value as Record<string, unknown>;
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required ?? []) as string[]) if (!(key in record)) found.push(`${where}.${key}: missing`);
    for (const key of Object.keys(record)) {
      const extra = schema.additionalProperties;
      if (key in properties) found.push(...problems(record[key], properties[key], `${where}.${key}`));
      else if (extra === false) found.push(`${where}.${key}: not in the contract`);
      else if (typeof extra === "object") found.push(...problems(record[key], extra as Schema, `${where}.${key}`));
    }
  } else if (type === "array") {
    if (!Array.isArray(value)) return [`${where}: not an array`];
    value.forEach((item, index) => found.push(...problems(item, schema.items as Schema, `${where}[${index}]`)));
  } else if (type === "boolean") {
    if (typeof value !== "boolean") found.push(`${where}: not a boolean`);
  } else if (type === "string") {
    if (typeof value !== "string") return [`${where}: not a string`];
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) found.push(`${where}: pattern`);
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) found.push(`${where}: too long`);
  } else {
    if (typeof value !== "number" || !Number.isFinite(value)) return [`${where}: not a number`];
    if (type === "integer" && !Number.isInteger(value)) found.push(`${where}: not an integer`);
    if (typeof schema.minimum === "number" && value < schema.minimum) found.push(`${where}: below the minimum`);
    if (typeof schema.maximum === "number" && value > schema.maximum) found.push(`${where}: above the maximum`);
  }
  return found;
}
