import { parseArgs } from "node:util";

import { colorEnabled, parseColorWhen } from "./check/color.ts";
import { defaultConfigFile, loadCheckConfig } from "./check/config.ts";
import { checkImportGraph } from "./check/findings.ts";
import { formatFindingsText } from "./check/text.ts";
import { buildImportGraph, GraphInputError, type InputErrorCode } from "./graph/build.ts";
import type { CommandIo } from "./graph-command.ts";

export const checkHelpText = `Usage: c4yourself check [options]

Builds the import graph of the TypeScript programs listed in a config file,
without running project code, and checks it once per condition set.

Fails on:
  - an import cycle made only of runtime edges
  - a gap: an import that cannot be resolved or has a computed specifier
  - an import that breaks a rule from the config file
Reports without failing an import cycle that needs a dynamic edge to close:
an import() in a file without top-level await, or a require() inside a
function. Ignores cycles that need a type-only import.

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

With --json, stdout gets one JSON document with the findings: passed,
runtimeCycles, gaps, ruleViolations and dynamicCycles, each finding with
the condition sets it was found in. A run that cannot complete prints
{ "error": { "code", "message" } } on stderr instead, with the code
not_found (the config or a tsconfig is missing), invalid_input (bad
arguments, config or tsconfig), unsupported_typescript (the installed
TypeScript lacks the compiler API c4yourself reads) or internal (anything
else).

Options:
  --config <file>  The config file. Default: ${defaultConfigFile} in the
                   working directory.
  --json           Print findings and errors as JSON.
  --color <when>   When to color the diagnostics: auto, always or never.
                   Default: auto, which colors a terminal and respects
                   NO_COLOR. --json output is never colored.
  -h, --help       Show this help.
`;

/** The version of the --json findings document. */
export const checkFormatVersion = 1;

const jsonFlag = "--json";

type CheckErrorCode = InputErrorCode | "internal";

function failWith(io: CommandIo, json: boolean, error: { code: CheckErrorCode; message: string }) {
  if (json) {
    io.stderr(
      `${JSON.stringify({ error: { code: error.code, message: error.message } }, null, 2)}\n`,
    );
    return 1;
  }

  return io.usageError(error.message);
}

function runCheckCommand(args: Array<string>, io: CommandIo): number {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        config: { type: "string" },
        json: { type: "boolean" },
        color: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new GraphInputError((error as Error).message);
  }

  if (parsed.values.help) {
    io.stdout(checkHelpText);
    return 0;
  }

  const colorWhen = parseColorWhen(parsed.values.color ?? "auto");
  if (colorWhen === undefined) {
    throw new GraphInputError("--color must be auto, always or never");
  }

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
  if (parsed.values.json) {
    io.stdout(`${JSON.stringify({ formatVersion: checkFormatVersion, ...findings }, null, 2)}\n`);
  } else {
    io.stdout(
      formatFindingsText(findings, {
        cwd: process.cwd(),
        color: colorEnabled(colorWhen, {
          isTTY: process.stdout.isTTY === true,
          env: process.env,
        }),
      }),
    );
  }
  return findings.passed ? 0 : 1;
}

export function runCheck(args: Array<string>, io: CommandIo): number {
  // Read before parsing, so a run whose arguments do not parse still reports in JSON
  const json = args.includes(jsonFlag);
  try {
    return runCheckCommand(args, io);
  } catch (error) {
    if (error instanceof GraphInputError) {
      return failWith(io, json, error);
    }

    if (json) {
      const message = error instanceof Error ? error.message : String(error);
      return failWith(io, json, { code: "internal", message });
    }

    throw error;
  }
}
