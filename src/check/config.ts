import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { GraphInputError } from "../graph/build.ts";

export const defaultConfigFile = "c4yourself.json";

/** Files matching a glob in `from` never import files matching a glob in `never`. */
export type FolderRule = { name: string; from: Array<string>; never: Array<string> };

/** A loaded check config. Tsconfig paths are absolute, rule globs stay relative to `folder`. */
export type CheckConfig = {
  folder: string;
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string>>;
  rules: Array<FolderRule>;
};

// Keep in step with c4yourself.schema.json at the package root
const configKeys = new Set(["$schema", "tsconfigs", "conditionSets", "rules"]);
const ruleKeys = new Set(["name", "from", "never"]);
const ruleGlobKeys = ["from", "never"];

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
    throw new GraphInputError(`config not found: ${path}`, "not_found");
  }

  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new GraphInputError(`cannot read config ${path}: ${(error as Error).message}`);
  }
}

function unknownKeyProblem(value: Record<string, unknown>, keys: Set<string>): string | undefined {
  const unknownKey = Object.keys(value).find((key) => !keys.has(key));
  return unknownKey === undefined ? undefined : `unknown key "${unknownKey}"`;
}

function ruleProblem(rule: unknown): string | undefined {
  if (!isObject(rule)) {
    return "must be an object";
  }

  const unknownKey = unknownKeyProblem(rule, ruleKeys);
  if (unknownKey !== undefined) {
    return unknownKey;
  }

  if (typeof rule.name !== "string" || rule.name === "") {
    return '"name" must be a non-empty string';
  }

  const invalidGlobs = ruleGlobKeys.find((key) => !isNameList(rule[key]));
  return invalidGlobs === undefined
    ? undefined
    : `"${invalidGlobs}" must be a non-empty array of globs`;
}

function rulesProblem(rules: unknown): string | undefined {
  if (!Array.isArray(rules)) {
    return '"rules" must be an array of rules';
  }

  for (const [index, rule] of rules.entries()) {
    const problem = ruleProblem(rule);
    if (problem !== undefined) {
      return `rules[${index}] ${problem}`;
    }
  }
  return undefined;
}

// Returns what is wrong with the config, or undefined when it has the documented shape
function configProblem(config: unknown): string | undefined {
  if (!isObject(config)) {
    return "must be a JSON object";
  }

  const unknownKey = unknownKeyProblem(config, configKeys);
  if (unknownKey !== undefined) {
    return unknownKey;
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
  return rulesProblem(config.rules ?? []);
}

/** Reads and validates a check config. Paths in it are relative to the config file. */
export function loadCheckConfig(path: string): CheckConfig {
  const config = readJson(path);
  const problem = configProblem(config);
  if (problem !== undefined) {
    throw new GraphInputError(`invalid config ${path}: ${problem}`);
  }

  const { tsconfigs, conditionSets, rules } = config as {
    tsconfigs: Array<string>;
    conditionSets?: Array<Array<string>>;
    rules?: Array<FolderRule>;
  };
  const folder = dirname(resolve(path));
  return {
    folder,
    tsconfigs: tsconfigs.map((tsconfig) => resolve(folder, tsconfig)),
    conditionSets: conditionSets ?? [],
    rules: rules ?? [],
  };
}
