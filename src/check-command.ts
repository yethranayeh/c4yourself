import { parseArgs } from "node:util";

import { defaultConfigFile, loadCheckConfig } from "./check/config.ts";
import { checkImportGraph } from "./check/findings.ts";
import { formatFindingsText } from "./check/text.ts";
import { buildImportGraph, GraphInputError } from "./graph/build.ts";
import type { CommandIo } from "./graph-command.ts";

export const checkHelpText = `Usage: c4yourself check [options]

Builds the import graph of the TypeScript programs listed in a config file,
without running project code, and checks it once per condition set.

Fails on:
  - an import cycle made only of runtime edges
  - a gap: an import that cannot be resolved or has a computed specifier
  - an import that breaks a rule from the config file
Reports without failing an import cycle that needs a dynamic import() to
close. Ignores cycles that need a type-only import.

Each cycle is listed once per group of files that import each other, with
every step's file, line, specifier and kind. A finding that appears in
several condition sets is listed once and names them all. 'default' is the
graph that uses each tsconfig's own conditions.

Config file:
  {
    "$schema": "./node_modules/c4yourself/c4yourself.schema.json",
    "tsconfigs": ["packages/core/tsconfig.json"],
    "conditionSets": [["bun"]],
    "rules": [
      {
        "name": "storage stays below operations",
        "from": ["packages/core/src/db/**"],
        "never": ["packages/core/src/operations/**"]
      }
    ]
  }
  tsconfigs      The tsconfig files whose programs are checked.
  conditionSets  Optional. Each set adds a graph that resolves package.json
                 imports and exports under those conditions.
  rules          Optional. Files matching a glob in 'from' never import
                 files matching a glob in 'never'. Every import counts,
                 type-only and dynamic ones too. A violation names the rule.
  Paths and globs are relative to the config file. Paths in the output are
  relative to the working directory.

Globs match a whole path with '/' between folders. '*' matches any
characters within one folder or file name, '?' matches one such character,
and a '**' segment matches any number of folders. Other characters match
themselves.

Exits 0 when the check passes and 1 when it fails or cannot run.

Options:
  --config <file>  The config file. Default: ${defaultConfigFile} in the
                   working directory.
  -h, --help       Show this help.
`;

export function runCheck(args: Array<string>, io: CommandIo): number {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        config: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    return io.usageError((error as Error).message);
  }

  if (parsed.values.help) {
    io.stdout(checkHelpText);
    return 0;
  }

  try {
    const config = loadCheckConfig(parsed.values.config ?? defaultConfigFile);
    const graph = buildImportGraph({
      tsconfigs: config.tsconfigs,
      conditionSets: [null, ...config.conditionSets],
      cwd: process.cwd(),
    });
    const findings = checkImportGraph(graph, {
      rules: config.rules,
      folder: config.folder,
      cwd: process.cwd(),
    });
    io.stdout(formatFindingsText(findings));
    return findings.passed ? 0 : 1;
  } catch (error) {
    if (error instanceof GraphInputError) {
      return io.usageError(error.message);
    }

    throw error;
  }
}
