import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { GraphInputError } from "../graph/build.ts";

export const defaultConfigFile = "c4yourself.json";

/** A loaded check config. Tsconfig paths are absolute. */
export type CheckConfig = { tsconfigs: Array<string>; conditionSets: Array<Array<string>> };

// Keep in step with c4yourself.schema.json at the package root
const configKeys = new Set(["$schema", "tsconfigs", "conditionSets"]);

function isNameList(value: unknown): value is Array<string> {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === "string" && item !== "")
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): unknown {
  if (!existsSync(path)) {
    throw new GraphInputError(`config not found: ${path}`);
  }

  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new GraphInputError(`cannot read config ${path}: ${(error as Error).message}`);
  }
}

// Returns what is wrong with the config, or undefined when it has the documented shape
function configProblem(config: unknown): string | undefined {
  if (!isObject(config)) {
    return "must be a JSON object";
  }

  const unknownKey = Object.keys(config).find((key) => !configKeys.has(key));
  if (unknownKey !== undefined) {
    return `unknown key "${unknownKey}"`;
  }

  if (config.$schema !== undefined && typeof config.$schema !== "string") {
    return '"$schema" must be a string';
  }

  if (!isNameList(config.tsconfigs)) {
    return '"tsconfigs" must be a non-empty array of tsconfig paths';
  }

  const conditionSets = config.conditionSets ?? [];
  if (!Array.isArray(conditionSets) || !conditionSets.every(isNameList)) {
    return '"conditionSets" must be an array of non-empty arrays of condition names';
  }
  return undefined;
}

/** Reads and validates a check config. Paths in it are relative to the config file. */
export function loadCheckConfig(path: string): CheckConfig {
  const config = readJson(path);
  const problem = configProblem(config);
  if (problem !== undefined) {
    throw new GraphInputError(`invalid config ${path}: ${problem}`);
  }

  const { tsconfigs, conditionSets } = config as {
    tsconfigs: Array<string>;
    conditionSets?: Array<Array<string>>;
  };
  const folder = dirname(resolve(path));
  return {
    tsconfigs: tsconfigs.map((tsconfig) => resolve(folder, tsconfig)),
    conditionSets: conditionSets ?? [],
  };
}
