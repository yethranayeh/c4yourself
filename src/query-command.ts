import { parseArgs } from "node:util";

import { GraphInputError } from "./graph/build.ts";
import type { CommandIo } from "./graph-command.ts";
import { queryNeighbours, QueryInputError, type QueryLevel } from "./query.ts";

export const queryHelpText = `Usage: c4yourself query [options] <node> <tsconfig>...

Prints one node's neighbours from the import graph as JSON, without running
project code. The node is matched by its id in the graph at the chosen level,
with one leading './' ignored.

Emits one neighbour graph per condition set: the first uses each tsconfig's
own options, and each '--conditions' flag adds a graph resolving package.json
imports and exports under those conditions instead.

Options:
  --conditions <names>  A comma-separated condition set, such as bun or
                        browser,worker. Repeat for more sets.
  --level <level>       Select the graph level: 'files' (default), 'packages',
                        'folders' or 'functions'.
  -h, --help            Show this help.
`;

function parseConditionSet(value: string): Array<string> {
  return value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

function isQueryLevel(value: string): value is QueryLevel {
  return value === "files" || value === "packages" || value === "folders" || value === "functions";
}

type ParsedQuery = {
  values: { conditions?: Array<string>; level?: string; help?: boolean };
  positionals: Array<string>;
};

type QueryArguments = {
  node: string;
  tsconfigs: Array<string>;
  level: QueryLevel;
  conditionSets: Array<Array<string> | null>;
};

type Validation = { arguments: QueryArguments } | { error: string };

function validateArguments(parsed: ParsedQuery): Validation {
  const level = parsed.values.level ?? "files";
  if (!isQueryLevel(level)) {
    return { error: `unknown level '${level}'` };
  }

  const [node, ...tsconfigs] = parsed.positionals;
  if (node === undefined) {
    return { error: "query needs a node id" };
  }
  if (tsconfigs.length === 0) {
    return { error: "query needs at least one tsconfig file" };
  }

  const explicitSets = (parsed.values.conditions ?? []).map(parseConditionSet);
  if (explicitSets.some((set) => set.length === 0)) {
    return { error: "--conditions needs at least one condition name" };
  }

  return {
    arguments: { node, tsconfigs, level, conditionSets: [null, ...explicitSets] },
  };
}

export function runQuery(args: Array<string>, io: CommandIo): number {
  let parsed: ParsedQuery;
  try {
    parsed = parseArgs({
      args,
      options: {
        conditions: { type: "string", multiple: true },
        level: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
  } catch (error) {
    return io.usageError((error as Error).message);
  }

  if (parsed.values.help) {
    io.stdout(queryHelpText);
    return 0;
  }

  const validation = validateArguments(parsed);
  if ("error" in validation) {
    return io.usageError(validation.error);
  }

  try {
    const result = queryNeighbours({
      ...validation.arguments,
      cwd: process.cwd(),
    });
    io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof QueryInputError || error instanceof GraphInputError) {
      return io.usageError(error.message);
    }

    throw error;
  }
}
